// The live service (live/protocol/api.ts): one per machine, on 127.0.0.1, from port 47800. It takes the apps' hook
// events, redacts and stores them, folds them into each session's view and streams A2UI messages to the page.
// usage: node live/service/server.mjs   (the plugin's SessionStart hook starts it through start.mjs)

import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PORT_FIRST, PORT_LAST } from '../protocol/api.ts'
import { TABS } from '../protocol/view.ts'
import { applyResult, dataUpdates, openSurface } from '../page/glue.mjs'
import { closeFinished, STAGE_ID } from '../tabs/current/current.mjs'
import { capEvent, checkEvent, fromClaude, redact } from './ingest.mjs'
import { ACTIVITY, emptyView, fold } from './view.mjs'
import { ensureDir, KEEP_MS, loadToken, prune, readText, stateDir, takeLock } from './state.mjs'
import { addPrs, listPrs, prsNote, READ_MS, readPrs } from '../tabs/prs/prs.mjs'
import { CHUNK, readWatches } from '../tabs/watches/watches.mjs'
import { copyVersion, updateLine } from '../port/update.mjs'
import { CLI, runWriter } from '../writer/runner.mjs'

export const NAME = 'mission-status-live'
// The plugin copy's own version; 0.0.0 when it runs from the repository.
export const VERSION = copyVersion(import.meta.url) ?? '0.0.0'
// How often the service reads the jobs' output files and gh for each watched session (one with a page open); a pull
// request itself is read at most once a minute.
export const TICK_MS = 2000
const PAGE = fileURLToPath(new URL('../page/', import.meta.url))
const PAGE_FILES = { 'shell.html': 'text/html', 'shell.css': 'text/css', 'shell.mjs': 'text/javascript', 'render.mjs': 'text/javascript', 'registry.mjs': 'text/javascript' }
// The component catalog the shell loads, and what it imports: the page registry and the protocol's constants, served
// with their types stripped so the browser runs them.
const LIVE = fileURLToPath(new URL('../', import.meta.url))
const PAGE_PARTS = {
  catalog: name => /^[a-z]+\.(mjs|css)$/.test(name) && !['gallery.mjs', 'fixtures.mjs'].includes(name),
  page: name => name === 'registry.mjs',
  protocol: name => /^[a-z]+\.ts$/.test(name),
}
// The writers the service runs (live/protocol/writer.ts): each at every turn end, and at most once in this time while
// events arrive (Timeline) or while a turn is open (Current).
export const WRITERS = ['timeline', 'current']
export const WRITE_EVERY_MS = 120_000
const TAIL_BYTES = 6000
const KEEP_PENDING = 200
const TYPES = { '.mjs': 'text/javascript', '.ts': 'text/javascript', '.css': 'text/css' }
const BODY_LIMIT = 1024 * 1024
// The most one session's events.jsonl or timeline.jsonl holds; past it the file is cut to its newest half, at a
// line start.
export const FILE_LIMIT = 4 * 1024 * 1024
const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
// gh's answer for some arguments, in a folder when given: a reader, so it runs with no prompt and a time limit.
const ghRun = (args, { cwd } = {}) => new Promise((resolve, reject) => execFile('gh', args, { cwd, timeout: 20_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }, (err, out) => (err ? reject(err) : resolve(out))))
// A folder's current git branch, or '' when it has none.
const branchRun = cwd => new Promise(resolve => execFile('git', ['branch', '--show-current'], { cwd, timeout: 5_000 }, (err, out) => resolve(err ? '' : String(out).trim())))

// The text of a file from a byte offset, at most CHUNK bytes; null when it cannot be read.
export function readFrom(path, offset) {
  let fd
  try {
    fd = openSync(path, 'r')
    const buf = Buffer.alloc(CHUNK)
    const size = readSync(fd, buf, 0, CHUNK, offset)
    return buf.subarray(0, size).toString('utf8')
  } catch { return null } finally { if (fd !== undefined) closeSync(fd) }
}

// The whole lines of a file's last `bytes` bytes; '' when it cannot be read.
function tailLines(path, bytes) {
  let fd
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const buf = Buffer.alloc(Math.min(size, bytes))
    readSync(fd, buf, 0, buf.length, size - buf.length)
    const text = buf.toString('utf8')
    return buf.length === size ? text : text.slice(text.indexOf('\n') + 1)
  } catch { return '' } finally { if (fd !== undefined) closeSync(fd) }
}

// The last bytes of a transcript, redacted; null when it cannot be read.
function tailOf(path) {
  if (!path) return null
  let fd
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES))
    readSync(fd, buf, 0, buf.length, size - buf.length)
    return redact(buf.toString('utf8'))
  } catch { return null } finally { if (fd !== undefined) closeSync(fd) }
}

const cookieOf = req => /(?:^|;\s*)ms=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1] ?? null

// Starts the service. Returns null when another live instance holds the lock. Options are for tests; `writer` is the
// CLI options of the writer runs (live/writer/runner.mjs), a stub CLI in tests.
export async function startService({ dir = stateDir(), ports = [PORT_FIRST, PORT_LAST], now = Date.now, log = () => {}, gh = ghRun, branch = branchRun, version = VERSION, tickMs = TICK_MS, writer = {}, fileLimit = FILE_LIMIT } = {}) {
  ensureDir(dir)
  const lock = takeLock(dir)
  if (!lock) return null
  const token = loadToken(dir)
  prune(dir, now())
  // The version the service ran before this start, for the update line; then this one.
  const startedAt = now()
  const lastVersion = readText(join(dir, 'version'))
  writeFileSync(join(dir, 'version'), version, { mode: 0o600 })
  const sessions = new Map() // session id → { app, view, cwd, title, clients:Set, keys:Set, cookies:Set }
  const write = line => { try { appendFileSync(join(dir, 'logs', `${new Date(now()).toISOString().slice(0, 10)}.log`), `${new Date(now()).toISOString()} ${line}\n`) } catch {} }

  // The session folders on disk, by session id. A folder's log is read only when its page first opens or its next
  // event arrives, so a large store never holds up the start.
  const onDisk = new Map()
  for (const name of readdirSync(join(dir, 'sessions'))) {
    const m = /^([a-z]+)-(.+)$/.exec(name)
    if (m) onDisk.set(m[2], { app: m[1], name })
  }

  function sessionFor(id, app = 'claude', at = now()) {
    let s = sessions.get(id)
    if (!s) {
      const disk = onDisk.get(id)
      const writers = Object.fromEntries(WRITERS.map(kind => [kind, { pending: [], writing: false, held: false, wroteAt: 0 }]))
      s = { app: disk?.app ?? app, view: emptyView(disk?.app ?? app, at), cwd: null, transcript: null, bytes: 0, offsets: new Map(), waits: new Map(), listAt: null, listFailed: false, reading: false, writers, clients: new Set(), keys: new Set(), cookies: new Set() }
      sessions.set(id, s)
      if (disk) load(s, disk.name)
    }
    return s
  }

  // A session's log on disk comes back into its view (its newest part when the file is past the cap), so a
  // restarted service shows what it had; then the Timeline entries and the Current state writers gave before the
  // restart, as they were kept.
  function load(s, name) {
    const folder = join(dir, 'sessions', name)
    try { s.bytes = statSync(join(folder, 'events.jsonl')).size } catch {}
    let first = true
    for (const line of tailLines(join(folder, 'events.jsonl'), fileLimit).split('\n')) {
      let e
      try { e = JSON.parse(line) } catch { continue }
      if (first) { s.view = emptyView(s.app, e.at); first = false }
      s.view = fold(s.view, e)
      s.cwd = e.cwd ?? s.cwd
      s.transcript = e.transcript ?? s.transcript
    }
    const entries = []
    for (const line of tailLines(join(folder, 'timeline.jsonl'), fileLimit).split('\n')) {
      try { entries.push(JSON.parse(line)) } catch {}
    }
    s.view = applyResult(s.view, { kind: 'timeline', append: entries })
    let kept = null
    try { kept = JSON.parse(readText(join(folder, 'current.json'))) } catch {}
    if (kept?.outcomes && Array.isArray(kept.closed)) {
      // The events' own cards (activity, the pane's stages) come from the log above; the kept state adds the writer's.
      const outcomes = Object.fromEntries(Object.entries(kept.outcomes).filter(([id]) => id !== ACTIVITY && !id.startsWith(STAGE_ID)))
      const closed = [...kept.closed.filter(c => !s.view.closed.some(x => x.id === c.id)), ...s.view.closed].sort((a, b) => a.closedAt - b.closedAt)
      s.view = closeFinished({ ...s.view, outcomes: { ...outcomes, ...s.view.outcomes }, closed }, s.view.session.lastEventAt)
    }
  }

  // Appends lines to a log of `size` bytes; a log past the cap keeps its newest half. Returns the new size.
  function append(path, text, size) {
    const bytes = Buffer.byteLength(text)
    if (size + bytes <= fileLimit) {
      appendFileSync(path, text, { mode: 0o600 })
      return size + bytes
    }
    const kept = tailLines(path, Math.floor(fileLimit / 2)) + text
    writeFileSync(path, kept, { mode: 0o600 })
    return Buffer.byteLength(kept)
  }

  // Appends one event to its session's log.
  function store(s, folder, e) {
    s.bytes = append(join(folder, 'events.jsonl'), `${JSON.stringify(e)}\n`, s.bytes)
  }

  // The hourly keep: folders untouched for 7 days go from disk, and a session with no page open and no event for
  // 7 days goes from memory.
  function pruneAll() {
    prune(dir, now())
    for (const [id, disk] of onDisk) if (!existsSync(join(dir, 'sessions', disk.name))) onDisk.delete(id)
    for (const [id, s] of sessions) {
      if (s.clients.size === 0 && !Object.values(s.writers).some(w => w.writing) && !s.reading && now() - s.view.session.lastEventAt > KEEP_MS) sessions.delete(id)
    }
  }

  function ingest(raw) {
    const e = capEvent(raw)
    const s = sessionFor(e.session, e.app, e.at)
    const folder = join(dir, 'sessions', `${e.app}-${e.session}`)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    onDisk.set(e.session, { app: e.app, name: `${e.app}-${e.session}` })
    store(s, folder, e)
    const before = s.view
    s.view = fold(before, e)
    s.cwd = e.cwd ?? s.cwd
    s.transcript = e.transcript ?? s.transcript
    publish(e.session, s, before)
    if (s.clients.size > 0 && (Object.keys(s.view.prs).length > Object.keys(before.prs).length || s.view.prBranches !== before.prBranches)) {
      if (s.view.prBranches !== before.prBranches) s.listAt = null
      void readGh(e.session, s)
    }
    for (const kind of WRITERS) {
      const w = s.writers[kind]
      w.pending = [...w.pending, e].slice(-KEEP_PENDING)
      const due = now() - w.wroteAt >= WRITE_EVERY_MS && (kind === 'timeline' || s.view.session.turnOpen)
      if (e.kind === 'turn.end' || due) void runKind(kind, e.session, s)
    }
  }

  // One writer run of a kind for a watched session's new events: its answer is checked, then applied to the view
  // and kept on disk (Timeline's new entries appended to a capped log; Current's folded state, outcomes and closed,
  // in one file each run rewrites). One run of each kind per session at a time; a trigger while one runs
  // is held for the next. An app with no writer command runs none. The run's CLI has MS_LIVE_WRITER=1, so its own
  // hooks start no view and no writer (fixed rule 5).
  async function runKind(kind, id, s) {
    const w = s.writers[kind]
    if (s.clients.size === 0 || w.pending.length === 0 || !(writer.command ?? CLI[s.app])) return
    if (w.writing) { w.held = true; return }
    w.writing = true
    w.held = false
    w.wroteAt = now()
    const events = w.pending
    w.pending = []
    try {
      const request = { kind, session: id, app: s.app, events, view: s.view, transcriptTail: tailOf(s.transcript) }
      const r = await runWriter(request, { cli: { cwd: s.cwd && existsSync(s.cwd) ? s.cwd : undefined, ...writer } })
      if (!r.ok) { write(`${kind} writer: ${r.error}`); return }
      const next = applyResult(s.view, r.result, now())
      const folder = join(dir, 'sessions', `${s.app}-${id}`)
      if (kind === 'current') writeFileSync(join(folder, 'current.json'), JSON.stringify({ outcomes: next.outcomes, closed: next.closed }), { mode: 0o600 })
      else {
        const had = new Set(s.view.timeline.map(x => x.id))
        const fresh = next.timeline.filter(x => !had.has(x.id))
        const path = join(folder, 'timeline.jsonl')
        let size = 0
        try { size = statSync(path).size } catch {}
        if (fresh.length) append(path, fresh.map(x => `${JSON.stringify(x)}\n`).join(''), size)
      }
      change(id, s, next)
    } catch (err) { write(`${kind} writer: ${err.message}`) } finally {
      w.writing = false
      if (w.held) void runKind(kind, id, s)
    }
  }

  function publish(id, s, before) {
    for (const tab of TABS) for (const m of dataUpdates(id, tab, before, s.view)) send(s, m)
  }

  // A view change made outside an event: the update line, the watches' files, gh.
  function change(id, s, next) {
    if (next === s.view) return
    const before = s.view
    s.view = next
    publish(id, s, before)
  }

  // The pull requests found on the session's branches (the pane's gh pr list --head rule), listed at most once a
  // minute in the session's folder; a failed list keeps what the view has and marks it stale.
  async function listGh(id, s) {
    const at = now()
    if (!s.cwd || !existsSync(s.cwd) || (s.listAt !== null && at - s.listAt < READ_MS)) return s.listFailed
    s.listAt = at
    try {
      const current = await branch(s.cwd)
      const branches = [...new Set([...(s.view.prBranches ?? []), ...(current ? [current] : [])])]
      change(id, s, addPrs(s.view, await listPrs(branches, { run: args => gh(args, { cwd: s.cwd }) }), at))
      s.listFailed = false
    } catch (err) { write(`gh pr list: ${err.message}`); s.listFailed = true }
    return s.listFailed
  }

  // One gh pass for a session's pull requests; a pass already running is not doubled.
  async function readGh(id, s) {
    if (s.reading) return
    s.reading = true
    try {
      const listFailed = await listGh(id, s)
      if (Object.keys(s.view.prs).length === 0) return
      const { read, failed } = await readPrs(s.view.prs, { run: gh, now: now(), waits: s.waits })
      const prs = { ...s.view.prs }
      for (const [ref, row] of Object.entries(read)) if (prs[ref]) prs[ref] = row
      change(id, s, { ...s.view, prs, notes: { ...s.view.notes, prs: prsNote(prs, failed || listFailed) } })
    } catch (err) { write(`gh: ${err.message}`) } finally { s.reading = false }
  }

  // One session's pass: the update line, its watches' files and gh.
  function refresh(id, s, line) {
    let v = readWatches(s.view, { now: now(), readFrom, offsets: s.offsets, transcript: s.transcript })
    if ((v.session.updateLine ?? null) !== line) v = { ...v, session: { ...v.session, updateLine: line } }
    change(id, s, v)
    void readGh(id, s)
  }
  const lineNow = () => updateLine({ running: version, last: lastVersion, installed: readText(join(dir, 'installed')), startedAt, now: now() })

  // Only a watched session (one with a page open) is read; the others wait until a page opens.
  function tick() {
    const line = lineNow()
    for (const [id, s] of sessions) if (s.clients.size > 0) refresh(id, s, line)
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
    if (req.method === 'GET' && path === '/.well-known/mission-status') return reply(res, 200, { name: NAME, version, pid: process.pid, port })

    const hasToken = same(req.headers['x-ms-token'], token)
    const cookie = cookieOf(req)

    // The page shell: a one-time key from /v1/open, traded for a cookie bound to this session.
    let m = /^\/s\/([^/]+)$/.exec(path)
    if (req.method === 'GET' && m && PAGE_FILES[m[1]]) {
      if (!cookie || ![...sessions.values()].some(s => s.cookies.has(cookie))) return reply(res, 401, { error: 'no page cookie' })
      return reply(res, 200, readFileSync(join(PAGE, m[1]), 'utf8'), { 'content-type': PAGE_FILES[m[1]] })
    }
    const part = /^\/s\/([a-z]+)\/([^/]+)$/.exec(path)
    if (req.method === 'GET' && part && Object.hasOwn(PAGE_PARTS, part[1])) {
      if (!cookie || ![...sessions.values()].some(s => s.cookies.has(cookie))) return reply(res, 401, { error: 'no page cookie' })
      const file = join(LIVE, part[1], part[2])
      if (!PAGE_PARTS[part[1]](part[2]) || !existsSync(file)) return reply(res, 404, { error: 'not found' })
      const source = readFileSync(file, 'utf8')
      return reply(res, 200, extname(file) === '.ts' ? stripTypeScriptTypes(source) : source, { 'content-type': TYPES[extname(file)] })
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
      if (s.clients.size === 0) refresh(id, s, lineNow())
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
      // Answer at once; a hook never waits on the work below.
      reply(res, 200, {})
      if (body === null || m[1] !== 'claude') return
      let hook
      try { hook = JSON.parse(body) } catch { return write('hook: not JSON') }
      const e = fromClaude(hook, now())
      if (e) ingest(e)
      return
    }
    if (req.method === 'POST' && path === '/v1/event') {
      const body = await readBody(req).catch(() => null)
      reply(res, 200, {})
      if (body === null) return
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
      // idle=1: a newer copy's restart, refused while a page is open so no open view loses its stream.
      if (url.searchParams.get('idle') === '1' && [...sessions.values()].some(s => s.clients.size > 0)) return reply(res, 409, { error: 'a page is open' })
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
  const pruner = setInterval(pruneAll, 3600_000)
  pruner.unref()
  const ticker = setInterval(tick, tickMs)
  ticker.unref()
  tick()
  write(`started on ${port}`)
  log(`mission-status-live on http://127.0.0.1:${port}`)

  const service = {
    port, token, dir, sessions, tick,
    // Stops this service only: its own server, and the files it wrote while they still name its pid.
    stop: () => new Promise(resolve => {
      clearInterval(pruner)
      clearInterval(ticker)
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
