// The live service (live/protocol/api.ts): one per machine, on 127.0.0.1, from port 47800. It takes the apps' hook
// events, redacts and stores them, folds them into each session's view and streams A2UI messages to the page.
// usage: node live/service/server.mjs   (the plugin's SessionStart hook starts it through start.mjs)

import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PORT_FIRST, PORT_LAST } from '../protocol/api.ts'
import { TABS } from '../protocol/view.ts'
import { dataUpdates, openSurface } from '../page/glue.mjs'
import { checkEvent, fromClaude } from './ingest.mjs'
import { emptyView, fold } from './view.mjs'
import { ensureDir, loadToken, prune, readText, stateDir, takeLock } from './state.mjs'

export const NAME = 'mission-status-live'
export const VERSION = '0.1.2'
const PAGE = fileURLToPath(new URL('../page/', import.meta.url))
const PAGE_FILES = { 'shell.html': 'text/html', 'shell.css': 'text/css', 'shell.mjs': 'text/javascript', 'render.mjs': 'text/javascript', 'registry.mjs': 'text/javascript' }
const BODY_LIMIT = 1024 * 1024
const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const cookieOf = req => /(?:^|;\s*)ms=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1] ?? null

// Starts the service. Returns null when another live instance holds the lock. Options are for tests.
export async function startService({ dir = stateDir(), ports = [PORT_FIRST, PORT_LAST], now = Date.now, log = () => {} } = {}) {
  ensureDir(dir)
  const lock = takeLock(dir)
  if (!lock) return null
  const token = loadToken(dir)
  prune(dir, now())
  const sessions = new Map() // session id → { app, view, cwd, title, clients:Set, keys:Set, cookies:Set }
  const write = line => { try { appendFileSync(join(dir, 'logs', `${new Date(now()).toISOString().slice(0, 10)}.log`), `${new Date(now()).toISOString()} ${line}\n`) } catch {} }

  function sessionFor(id, app = 'claude', at = now()) {
    let s = sessions.get(id)
    if (!s) {
      s = { app, view: emptyView(app, at), cwd: null, clients: new Set(), keys: new Set(), cookies: new Set() }
      sessions.set(id, s)
    }
    return s
  }

  // The logs on disk come back into views at start, so a restarted service shows what it had.
  for (const name of readdirSync(join(dir, 'sessions'))) {
    const m = /^([a-z]+)-(.+)$/.exec(name)
    if (!m) continue
    const text = readText(join(dir, 'sessions', name, 'events.jsonl')) ?? ''
    for (const line of text.split('\n')) {
      let e
      try { e = JSON.parse(line) } catch { continue }
      const s = sessionFor(m[2], m[1], e.at)
      s.view = fold(s.view, e)
      s.cwd = e.cwd ?? s.cwd
    }
  }

  function ingest(e) {
    const s = sessionFor(e.session, e.app, e.at)
    const folder = join(dir, 'sessions', `${e.app}-${e.session}`)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    appendFileSync(join(folder, 'events.jsonl'), `${JSON.stringify(e)}\n`, { mode: 0o600 })
    const before = s.view
    s.view = fold(before, e)
    s.cwd = e.cwd ?? s.cwd
    for (const tab of TABS) for (const m of dataUpdates(e.session, tab, before, s.view)) send(s, m)
  }

  const send = (s, message) => { for (const res of s.clients) res.write(`data: ${JSON.stringify(message)}\n\n`) }

  let port = 0
  const reply = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const parts = []
      let size = 0
      req.on('data', c => { size += c.length; if (size > BODY_LIMIT) { reject(new Error('too large')); req.destroy() } else parts.push(c) })
      req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
      req.on('error', reject)
    })
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1')
    const path = url.pathname
    // Host against 127.0.0.1 or localhost on our own port (DNS rebinding); an Origin only when it is our own.
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
    if (!hosts.includes(req.headers.host ?? '')) return reply(res, 421, { error: 'wrong host' })
    if (req.headers.origin && !hosts.map(h => `http://${h}`).includes(req.headers.origin)) return reply(res, 403, { error: 'wrong origin' })
    if (req.method === 'GET' && path === '/.well-known/mission-status') return reply(res, 200, { name: NAME, version: VERSION, pid: process.pid, port })

    const hasToken = same(req.headers['x-ms-token'], token)
    const cookie = cookieOf(req)

    // The page shell: a one-time key from /v1/open, traded for a cookie bound to this session.
    let m = /^\/s\/([^/]+)$/.exec(path)
    if (req.method === 'GET' && m && PAGE_FILES[m[1]]) {
      if (!cookie || ![...sessions.values()].some(s => s.cookies.has(cookie))) return reply(res, 401, { error: 'no page cookie' })
      return reply(res, 200, readFileSync(join(PAGE, m[1]), 'utf8'), { 'content-type': PAGE_FILES[m[1]] })
    }
    if (req.method === 'GET' && m) {
      const id = decodeURIComponent(m[1])
      const s = sessions.get(id)
      const key = url.searchParams.get('k')
      const keyOk = s && key && [...s.keys].some(k => same(k, key))
      if (!keyOk && !(s && cookie && s.cookies.has(cookie))) return reply(res, 401, { error: 'no page key' })
      const headers = { 'content-type': 'text/html' }
      if (keyOk) {
        s.keys.delete(key)
        const fresh = randomBytes(32).toString('hex')
        s.cookies.add(fresh)
        headers['set-cookie'] = `ms=${fresh}; HttpOnly; SameSite=Strict; Path=/`
      }
      return reply(res, 200, readFileSync(join(PAGE, 'shell.html'), 'utf8'), headers)
    }

    m = /^\/v1\/stream\/([^/]+)$/.exec(path)
    if (req.method === 'GET' && m) {
      const id = decodeURIComponent(m[1])
      const s = sessions.get(id)
      if (!s || !(hasToken || (cookie && s.cookies.has(cookie)))) return reply(res, 401, { error: 'no access' })
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      s.clients.add(res)
      for (const tab of TABS) for (const message of openSurface(id, tab, s.view)) res.write(`data: ${JSON.stringify(message)}\n\n`)
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000)
      req.on('close', () => { clearInterval(ping); s.clients.delete(res) })
      return
    }

    if (!hasToken) return reply(res, 401, { error: 'no token' })

    m = /^\/v1\/hook\/([a-z]+)$/.exec(path)
    if (req.method === 'POST' && m) {
      const body = await readBody(req).catch(() => null)
      // Answer at once; a hook never waits on the work below. A writer's own run is dropped (fixed rule 5).
      reply(res, 200, {})
      if (body === null || req.headers['x-ms-writer'] === '1' || m[1] !== 'claude') return
      let hook
      try { hook = JSON.parse(body) } catch { return write('hook: not JSON') }
      const e = fromClaude(hook, now())
      if (e) ingest(e)
      return
    }
    if (req.method === 'POST' && path === '/v1/event') {
      const body = await readBody(req).catch(() => null)
      reply(res, 200, {})
      if (body === null || req.headers['x-ms-writer'] === '1') return
      let raw
      try { raw = JSON.parse(body) } catch { return write('event: not JSON') }
      const e = checkEvent(raw, now())
      if (e) ingest(e)
      return
    }
    if (req.method === 'GET' && path === '/v1/sessions') {
      return reply(res, 200, [...sessions].map(([session, s]) => ({ app: s.app, session, title: s.view.session.title, cwd: s.cwd, startedAt: s.view.session.startedAt, lastEventAt: s.view.session.lastEventAt })))
    }
    m = /^\/v1\/open\/([^/]+)$/.exec(path)
    if (req.method === 'POST' && m) {
      const id = decodeURIComponent(m[1])
      if (!SESSION_ID.test(id)) return reply(res, 400, { error: 'bad session id' })
      const s = sessionFor(id)
      const key = randomBytes(24).toString('hex')
      s.keys.add(key)
      return reply(res, 200, { url: `http://127.0.0.1:${port}/s/${encodeURIComponent(id)}?k=${key}` })
    }
    if (req.method === 'POST' && path === '/v1/shutdown') {
      reply(res, 200, {})
      setImmediate(() => service.stop())
      return
    }
    return reply(res, 404, { error: 'not found' })
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(err => { write(`error: ${err.message}`); if (!res.headersSent) reply(res, 500, { error: 'failed' }) })
  })

  // The first free port of the range; a port another program holds is skipped.
  for (let p = ports[0]; p <= ports[1] && !port; p++) {
    const ok = await new Promise(resolve => {
      server.once('error', () => resolve(false))
      server.listen(p, '127.0.0.1', () => resolve(true))
    })
    if (ok) port = server.address().port
  }
  if (!port) { lock.release(); throw new Error(`no free port from ${ports[0]} to ${ports[1]}`) }
  writeFileSync(join(dir, 'port'), String(port), { mode: 0o600 })
  writeFileSync(join(dir, 'pid'), String(process.pid), { mode: 0o600 })
  const pruner = setInterval(() => prune(dir, now()), 3600_000)
  pruner.unref()
  write(`started on ${port}`)
  log(`mission-status-live on http://127.0.0.1:${port}`)

  const service = {
    port, token, dir, sessions,
    // Stops this service only: its own server, and the files it wrote while they still name its pid.
    stop: () => new Promise(resolve => {
      clearInterval(pruner)
      for (const s of sessions.values()) for (const res of s.clients) res.end()
      server.close(() => resolve())
      if (readText(join(dir, 'pid')) === String(process.pid)) for (const f of ['pid', 'port']) rmSync(join(dir, f), { force: true })
      lock.release()
    }),
  }
  return service
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const service = await startService({ log: line => process.stdout.write(`${line}\n`) })
  if (!service) process.exit(0)
  const end = () => service.stop().then(() => process.exit(0))
  process.on('SIGTERM', end)
  process.on('SIGINT', end)
  process.title = NAME
}
