// The plugin's SessionStart command hook (fixed rule 7): it starts the service when none of ours answers, marks the
// session as live for the pane once it answers, and hands it the session's start. It prints nothing (a SessionStart hook's
// output reaches the agent), never fails the session, and returns at once in a writer's own run (fixed rule 5).
// With `post`, it is the hook of every other event (postHook).
// usage: node live/service/start.mjs [post] < hook JSON

import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWriterRun } from '../writer/guard.mjs'
import { ensureDir, readText, stateDir } from './state.mjs'
import { copyVersion, isNewer } from '../port/update.mjs'

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url))
const WAIT_MS = 2000

// The signature of our own service: its name, and the port and pid it wrote to its files; null when none answers.
// Only this check's GET goes to the port before it passes, and it carries no token and no payload.
export async function signature(dir) {
  const port = Number(readText(join(dir, 'port')))
  const pid = Number(readText(join(dir, 'pid')))
  if (!Number.isInteger(port) || port <= 0) return null
  try {
    const r = await fetch(`http://127.0.0.1:${port}/.well-known/mission-status`, { signal: AbortSignal.timeout(300) })
    const sig = await r.json()
    return sig?.name === 'mission-status-live' && sig.port === port && sig.pid === pid ? sig : null
  } catch { return null }
}

export const ourPort = async dir => (await signature(dir))?.port ?? null

// A service older than this copy is stopped when no page is open, so the new version runs; while a page is open,
// this copy's version goes to the `installed` file and the update line says it waits (live/port/update.mjs).
async function replaceOlder(dir, sig, version) {
  if (!sig || !isNewer(version, sig.version)) return sig?.port ?? null
  const r = await fetch(`http://127.0.0.1:${sig.port}/v1/shutdown?idle=1`, { method: 'POST', headers: { 'x-ms-token': readText(join(dir, 'token')) ?? '' }, signal: AbortSignal.timeout(1000) }).catch(() => null)
  if (r?.status !== 200) {
    writeFileSync(join(dir, 'installed'), version, { mode: 0o600 })
    return sig.port
  }
  for (const end = Date.now() + WAIT_MS; Date.now() < end && await ourPort(dir);) await new Promise(res => setTimeout(res, 50))
  return null
}

// The port of our own service, started when none answers; null when it does not answer within 2 seconds.
// The other apps' shim (live/adapters/shim.mjs) uses it too.
export async function ensureService(dir, env = process.env, spawnServer = defaultSpawn, version = copyVersion(import.meta.url)) {
  let port = await replaceOlder(dir, await signature(dir), version)
  if (!port) {
    spawnServer(env)
    for (const end = Date.now() + WAIT_MS; !port && Date.now() < end;) {
      await new Promise(r => setTimeout(r, 50))
      port = await ourPort(dir)
    }
  }
  return port
}

export async function startHook(input, { env = process.env, spawnServer = defaultSpawn, version = copyVersion(import.meta.url) } = {}) {
  if (isWriterRun(env)) return 'writer'
  let hook = null
  try { hook = JSON.parse(input) } catch {}
  const dir = stateDir(env)
  ensureDir(dir)
  const session = typeof hook?.session_id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(hook.session_id) ? hook.session_id : null
  const port = await ensureService(dir, env, spawnServer, version)
  // The pane's auto-open guard reads this flag (plugins/mission-status/hooks/surface.ts): it is set only while our
  // service answers, so a service that did not start leaves the pane to open by itself.
  if (session) port ? writeFileSync(join(dir, 'flags', session), String(Date.now()), { mode: 0o600 }) : rmSync(join(dir, 'flags', session), { force: true })
  if (!port || !hook) return port ? 'started' : 'no service'
  const token = readText(join(dir, 'token'))
  await fetch(`http://127.0.0.1:${port}/v1/hook/claude`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ms-token': token ?? '' }, body: input, signal: AbortSignal.timeout(1000) }).catch(() => undefined)
  return 'sent'
}

// The plugin's hook for every other event: the hook JSON goes, with the token, only to our own service once its
// signature answers. When it does not (no service, or another program on the port), nothing is sent.
export async function postHook(input, { env = process.env } = {}) {
  if (isWriterRun(env)) return 'writer'
  const dir = stateDir(env)
  const token = readText(join(dir, 'token'))
  const sig = token ? await signature(dir) : null
  if (!sig) return 'no service'
  await fetch(`http://127.0.0.1:${sig.port}/v1/hook/claude`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ms-token': token }, body: input, signal: AbortSignal.timeout(500) }).catch(() => undefined)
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
    await (process.argv[2] === 'post' ? postHook(input) : startHook(input)).catch(() => undefined)
  }
  process.exit(0)
}
