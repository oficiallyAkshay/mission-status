// The plugin's SessionStart command hook (fixed rule 7): it starts the service when none of ours answers, marks the
// session as live for the pane once it answers, and hands it the session's start. It prints nothing (a SessionStart hook's
// output reaches the agent), never fails the session, and returns at once in a writer's own run (fixed rule 5).
// With `post`, it is the hook of every other event (postHook).
// usage: node live/service/start.mjs [post] < hook JSON

import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWriterRun } from '../writer/guard.mjs'
import { ensureDir, readText, stateDir } from './state.mjs'
import { copyVersion, isNewer } from '../port/update.mjs'

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url))
const WAIT_MS = 2000
// A post hook has 2 s (hooks.json); node's own start takes part of it on a busy machine.
const POST_BUDGET_MS = 1600

// One request to the service with node:http, which a fresh process has loaded already: the first fetch of a process
// loads fetch itself, which took up to 1 s on a busy machine. Resolves { status, text }, or null on an error or timeout.
function call(port, path, { method = 'GET', headers = {}, body, timeoutMs }) {
  return new Promise(resolve => {
    const req = request({ host: '127.0.0.1', port, path, method, headers, timeout: Math.max(1, timeoutMs) }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', c => (text += c)).on('end', () => resolve({ status: res.statusCode, text })).on('error', () => resolve(null))
    })
    req.on('timeout', () => req.destroy()).on('error', () => resolve(null))
    req.end(body)
  })
}

// The signature of our own service: its name, and the port and pid it wrote to its files; null when none answers.
// Only this check's GET goes to the port before it passes, and it carries no token and no payload.
export async function signature(dir, timeoutMs = 1000) {
  const port = Number(readText(join(dir, 'port')))
  const pid = Number(readText(join(dir, 'pid')))
  if (!Number.isInteger(port) || port <= 0) return null
  try {
    const sig = JSON.parse((await call(port, '/.well-known/mission-status', { timeoutMs }))?.text)
    return sig?.name === 'mission-status-live' && sig.port === port && sig.pid === pid ? sig : null
  } catch { return null }
}

export const ourPort = async (dir, timeoutMs) => (await signature(dir, timeoutMs))?.port ?? null

// A service older than this copy is stopped when no page is open, so the new version runs; while a page is open,
// this copy's version goes to the `installed` file and the update line says it waits (live/port/update.mjs).
async function replaceOlder(dir, sig, version) {
  if (!sig || !isNewer(version, sig.version)) return sig?.port ?? null
  const r = await call(sig.port, '/v1/shutdown?idle=1', { method: 'POST', headers: { 'x-ms-token': readText(join(dir, 'token')) ?? '' }, timeoutMs: 1000 })
  if (r?.status !== 200) {
    writeFileSync(join(dir, 'installed'), version, { mode: 0o600 })
    return sig.port
  }
  for (const end = Date.now() + WAIT_MS; Date.now() < end && await ourPort(dir);) await new Promise(res => setTimeout(res, 50))
  return null
}

// The port of our own service, started when none answers; null when it does not answer within `waitMs`.
// A second service started beside a slow one finds its lock and exits. The other apps' shim (live/adapters/shim.mjs) uses it too.
export async function ensureService(dir, env = process.env, spawnServer = defaultSpawn, version = copyVersion(import.meta.url), waitMs = WAIT_MS) {
  const end = Date.now() + waitMs
  let port = await replaceOlder(dir, await signature(dir, end - Date.now()), version)
  if (!port) {
    spawnServer(env)
    while (!port && Date.now() < end) {
      await new Promise(r => setTimeout(r, 50))
      port = await ourPort(dir, end - Date.now())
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
  await call(port, '/v1/hook/claude', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ms-token': token ?? '' }, body: input, timeoutMs: 1000 })
  return 'sent'
}

// The plugin's hook for every other event: the hook JSON goes, with the token, only to our own service once its
// signature answers. When none answers (the service stopped, or another program holds the port), it starts the service,
// all within the hook's budget; when ours still does not answer, nothing is sent.
export async function postHook(input, { env = process.env, spawnServer = defaultSpawn, version = copyVersion(import.meta.url) } = {}) {
  if (isWriterRun(env)) return 'writer'
  const end = Date.now() + POST_BUDGET_MS
  const dir = stateDir(env)
  ensureDir(dir)
  const port = (await ourPort(dir, end - Date.now() - 300)) ?? await ensureService(dir, env, spawnServer, version, end - Date.now() - 300)
  const token = readText(join(dir, 'token'))
  if (!port || !token) return 'no service'
  await call(port, '/v1/hook/claude', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ms-token': token }, body: input, timeoutMs: Math.max(300, end - Date.now()) })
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
