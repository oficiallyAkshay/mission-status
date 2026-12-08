// The plugin's SessionStart command hook (fixed rule 7): it marks the session as live for the pane, starts the
// service when none of ours answers, and hands it the session's start. It prints nothing (a SessionStart hook's
// output reaches the agent), never fails the session, and returns at once in a writer's own run (fixed rule 5).
// usage: node live/service/start.mjs < hook JSON

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWriterRun } from '../writer/guard.mjs'
import { ensureDir, readText, stateDir } from './state.mjs'

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url))
const WAIT_MS = 2000

// The port of our own service, read from its file and confirmed by its signature; null when none answers.
export async function ourPort(dir) {
  const port = Number(readText(join(dir, 'port')))
  if (!Number.isInteger(port) || port <= 0) return null
  try {
    const r = await fetch(`http://127.0.0.1:${port}/.well-known/mission-status`, { signal: AbortSignal.timeout(300) })
    const sig = await r.json()
    return sig?.name === 'mission-status-live' && sig.port === port ? port : null
  } catch { return null }
}

// The port of our own service, started when none answers; null when it does not answer within 2 seconds.
// The other apps' shim (live/adapters/shim.mjs) uses it too.
export async function ensureService(dir, env = process.env, spawnServer = defaultSpawn) {
  let port = await ourPort(dir)
  if (!port) {
    spawnServer(env)
    for (const end = Date.now() + WAIT_MS; !port && Date.now() < end;) {
      await new Promise(r => setTimeout(r, 50))
      port = await ourPort(dir)
    }
  }
  return port
}

export async function startHook(input, { env = process.env, spawnServer = defaultSpawn } = {}) {
  if (isWriterRun(env)) return 'writer'
  let hook = null
  try { hook = JSON.parse(input) } catch {}
  const dir = stateDir(env)
  ensureDir(dir)
  const session = typeof hook?.session_id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(hook.session_id) ? hook.session_id : null
  // The pane's auto-open guard reads this flag (plugins/mission-status/hooks/surface.ts).
  if (session) writeFileSync(join(dir, 'flags', session), String(Date.now()), { mode: 0o600 })
  const port = await ensureService(dir, env, spawnServer)
  if (!port || !hook) return port ? 'started' : 'no service'
  const token = readText(join(dir, 'token'))
  await fetch(`http://127.0.0.1:${port}/v1/hook/claude`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ms-token': token ?? '' }, body: input, signal: AbortSignal.timeout(1000) }).catch(() => undefined)
  return 'sent'
}

function defaultSpawn(env) {
  spawn(process.execPath, [SERVER], { detached: true, stdio: 'ignore', env: { ...env, MS_LIVE_WRITER: '' } }).unref()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  // The service runs the protocol's TypeScript files directly: Node 22.18 or later.
  if (major > 22 || (major === 22 && minor >= 18)) {
    let input = ''
    process.stdin.setEncoding('utf8')
    for await (const c of process.stdin) input += c
    await startHook(input).catch(() => undefined)
  }
  process.exit(0)
}
