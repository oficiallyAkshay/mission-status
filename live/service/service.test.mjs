// The live service: a session's hook events reach the page's stream within 1 second, redacted, behind the token,
// the Host check and the page key; one instance per machine; 7 days kept; a writer's run fires nothing.
// usage: node --test live/service/service.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createServer, request } from 'node:http'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PORT_FIRST } from '../protocol/api.ts'
import { cut, EVENT_LIMIT, fromClaude, INPUT_LIMIT, redact } from './ingest.mjs'
import { startService } from './server.mjs'
import { postHook, startHook } from './start.mjs'
import { KEEP_MS, prune } from './state.mjs'
import { failures, LIMIT_MS, measure, STEPS } from './latency.mjs'
import { PARTS, TARGET } from './vendor.mjs'
import { CLOSED_KEEP } from '../tabs/current/current.mjs'
import { TIMELINE_KEEP } from '../tabs/timeline/timeline.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
// Values made while the test runs; none is stored in the file.
const SECRET = ['ghp', randomBytes(18).toString('hex')].join('_')
const AWS_ID = ['AK', 'IA'].join('') + randomBytes(8).toString('hex').toUpperCase()

async function service(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  const s = await startService({ dir, ports: [0, 0] })
  t.after(async () => { await s?.stop(); rmSync(dir, { recursive: true, force: true }) })
  return s
}

// A raw request, so a test can send any Host and Origin.
function call(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let text = ''
      res.on('data', c => (text += c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

const hook = (s, payload) => call(s.port, '/v1/hook/claude', { method: 'POST', headers: { 'x-ms-token': s.token, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
const pre = (id, input) => ({ hook_event_name: 'PreToolUse', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl', tool_name: 'Bash', tool_use_id: id, tool_input: input })

// Opens the page as the adapter does: /v1/open for a key, the shell for a cookie, then the stream.
async function openPage(s, session) {
  const opened = JSON.parse((await call(s.port, `/v1/open/${session}`, { method: 'POST', headers: { 'x-ms-token': s.token } })).text)
  const url = new URL(opened.url)
  const shell = await call(s.port, url.pathname + url.search)
  assert.equal(shell.status, 200)
  const cookie = String(shell.headers['set-cookie']).split(';')[0]
  return { url, cookie }
}

function stream(s, session, cookie) {
  const messages = []
  const waiters = []
  const req = request({ host: '127.0.0.1', port: s.port, path: `/v1/stream/${session}`, headers: { host: `127.0.0.1:${s.port}`, cookie } }, res => {
    let buf = ''
    res.on('data', c => {
      buf += c
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2)
        if (block.startsWith('data: ')) messages.push(JSON.parse(block.slice(6)))
        for (const w of [...waiters]) if (w.test(messages)) { waiters.splice(waiters.indexOf(w), 1); w.resolve() }
      }
    })
  })
  req.end()
  return {
    messages,
    until: (test, ms = 1000) => new Promise((resolve, reject) => {
      if (test(messages)) return resolve()
      const timer = setTimeout(() => reject(new Error(`not seen in ${ms} ms`)), ms)
      waiters.push({ test, resolve: () => { clearTimeout(timer); resolve() } })
    }),
    close: () => req.destroy(),
  }
}

test('a hook event reaches the page stream within 1 second, and the hook gets its answer at once', async t => {
  const s = await service(t)
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl', source: 'startup' })
  const { cookie } = await openPage(s, 'sess-1')
  const page = stream(s, 'sess-1', cookie)
  t.after(() => page.close())
  await page.until(m => m.filter(x => x.createSurface).length === 5)
  const sent = Date.now()
  const r = await hook(s, pre('tu-1', { command: 'npm test', description: 'Run the tests' }))
  const answered = Date.now() - sent
  assert.equal(r.status, 200)
  assert.ok(answered < 1000, `hook answered in ${answered} ms`)
  const shows = m => m.some(x => x.updateDataModel?.path === '/outcomes' && x.updateDataModel.value.activity?.rows.some(row => row.label === 'Bash: Run the tests' && row.status === 'running'))
  await page.until(shows, 1000)
  assert.ok(Date.now() - sent < 1000)
  await hook(s, { ...pre('tu-1', {}), hook_event_name: 'PostToolUse', tool_response: 'ok' })
  await page.until(m => m.some(x => x.updateDataModel?.value?.activity?.rows.some(row => row.id === 'tu-1' && row.status === 'done')), 1000)
})

test('an unwatched session causes no gh or transcript reads; a page that opens on it starts them', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  const transcript = join(dir, 'w1.jsonl')
  writeFileSync(transcript, '')
  let ghCalls = 0
  const s = await startService({ dir, ports: [0, 0], tickMs: 60_000, gh: async () => { ghCalls++; return '{}' } })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  const base = { session_id: 'w1', cwd: '/w', transcript_path: transcript }
  const send = payload => hook(s, { ...base, ...payload })
  await send({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'gh run watch 4', run_in_background: true } })
  await send({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'gh run watch 4', run_in_background: true }, tool_response: { backgroundTaskId: 'sh2' } })
  await send({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'p1', tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: 'https://github.com/o/r/pull/7' } })
  for (let i = 0; i < 100 && !s.sessions.get('w1')?.view.prs['o/r#7']; i++) await new Promise(r => setTimeout(r, 10))
  writeFileSync(transcript, `${JSON.stringify({ content: '<task-notification><task-id>sh2</task-id><status>failed</status></task-notification>' })}\n`)
  for (let i = 0; i < 3; i++) s.tick()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(ghCalls, 0, 'no gh read')
  assert.equal(s.sessions.get('w1').view.watches['job-b1'].status, 'running', 'the transcript was not read')
  const { cookie } = await openPage(s, 'w1')
  assert.equal(ghCalls, 0, 'opening the page shell reads nothing')
  const page = stream(s, 'w1', cookie)
  t.after(() => page.close())
  await page.until(m => m.length > 0 && s.sessions.get('w1').view.watches['job-b1'].mark === 'failed' && ghCalls === 1)
})

test('secrets are redacted at ingest, before they are stored or streamed', async t => {
  const s = await service(t)
  await hook(s, pre('tu-2', { command: `curl -H "Authorization: x" https://x -d ${SECRET}`, api_key: 'plain', file_path: '/work/projects/a-very-long-folder-name/and-a-long-file-name.ts' }))
  await new Promise(r => setTimeout(r, 50))
  const log = readFileSync(join(s.dir, 'sessions', 'claude-sess-1', 'events.jsonl'), 'utf8')
  assert.doesNotMatch(log, new RegExp(SECRET))
  assert.match(log, /"api_key":"\[redacted\]"/)
  assert.match(log, /and-a-long-file-name\.ts/, 'a long path is not taken for a key')
  assert.equal(redact({ password: 'p', nested: { cookie: 'c', ok: AWS_ID } }).nested.ok, '[redacted]')
  assert.ok(Buffer.byteLength(JSON.stringify(cut('x'.repeat(INPUT_LIMIT * 2), INPUT_LIMIT))) <= INPUT_LIMIT)
})

test('only the signature answers without the token; a foreign Host or Origin is refused; the page needs its one-time key', async t => {
  const s = await service(t)
  const sig = JSON.parse((await call(s.port, '/.well-known/mission-status')).text)
  assert.deepEqual([sig.name, sig.port, sig.pid], ['mission-status-live', s.port, process.pid])
  assert.equal((await call(s.port, '/v1/sessions')).status, 401)
  assert.equal((await call(s.port, '/v1/hook/claude', { method: 'POST', body: '{}' })).status, 401)
  assert.equal((await call(s.port, '/v1/sessions', { headers: { 'x-ms-token': s.token, host: `evil.example:${s.port}` } })).status, 421)
  assert.equal((await call(s.port, '/v1/sessions', { headers: { 'x-ms-token': s.token, origin: 'https://evil.example' } })).status, 403)
  const ok = await call(s.port, '/v1/sessions', { headers: { 'x-ms-token': s.token } })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['access-control-allow-origin'], undefined)
  const { url, cookie } = await openPage(s, 'sess-9')
  assert.match(cookie, /^ms=[0-9a-f]{64}$/)
  assert.equal((await call(s.port, url.pathname + url.search)).status, 401, 'a key works once')
  assert.equal((await call(s.port, '/v1/stream/sess-9')).status, 401)
  assert.equal((await call(s.port, '/s/shell.mjs')).status, 401)
  assert.equal((await call(s.port, '/s/shell.mjs', { headers: { cookie } })).status, 200)
  assert.equal(statSync(s.dir).mode & 0o777, 0o700)
  assert.equal(statSync(join(s.dir, 'token')).mode & 0o777, 0o600)
})

test('the page loads the component catalog: its look, and every module it reaches served as plain JavaScript', async t => {
  const s = await service(t)
  const { url, cookie } = await openPage(s, 'sess-cat')
  const get = path => call(s.port, path, { headers: { cookie } })
  assert.match((await get(url.pathname)).text, /href="\.\/catalog\/catalog\.css"/)
  const css = await get('/s/catalog/catalog.css')
  assert.deepEqual([css.status, css.headers['content-type']], [200, 'text/css'])
  assert.equal((await call(s.port, '/s/catalog/index.mjs')).status, 401, 'the catalog needs the page cookie')
  assert.equal((await get('/s/catalog/catalog.test.mjs')).status, 404)

  // Follow every import from the shell, as the browser does, and keep each file under its page path.
  const dir = mkdtempSync(join(tmpdir(), 'ms-page-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const seen = new Set()
  const queue = ['/s/shell.mjs']
  while (queue.length) {
    const path = queue.shift()
    if (seen.has(path)) continue
    seen.add(path)
    const r = await get(path)
    assert.deepEqual([r.status, r.headers['content-type']], [200, 'text/javascript'], path)
    const file = join(dir, path)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, r.text)
    const plain = join(dir, `check-${seen.size}.mjs`)
    writeFileSync(plain, r.text)
    assert.equal(spawnSync(process.execPath, ['--check', plain]).status, 0, `${path} parses as JavaScript`)
    for (const [, spec] of r.text.matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)) queue.push(new URL(spec, `http://x${path}`).pathname)
  }
  assert.ok(seen.has('/s/catalog/index.mjs'), 'the shell imports the catalog')

  // The served catalog draws Chart, Sparkline and a Timeline entry's time, which the fallbacks leave out.
  const { registerCatalog } = await import(join(dir, 's/catalog/index.mjs'))
  const { createRegistry } = await import(join(dir, 's/registry.mjs'))
  const registry = createRegistry()
  registerCatalog(registry.register)
  const flat = node => (node && typeof node === 'object' ? [node.tag, ...node.children.flatMap(flat)] : [String(node)])
  assert.ok(flat(registry.draws.Chart({ columns: [{ id: 'mins', label: 'minutes' }], rows: [{ id: 'a', label: 'a', cells: { mins: 3 } }, { id: 'b', label: 'b', cells: { mins: 5 } }] })).length > 3, 'Chart draws bars')
  assert.ok(flat(registry.draws.Sparkline({ series: [1, 4, 2] })).length > 1, 'Sparkline draws a line')
  assert.ok(flat(registry.draws.TimelineEntry({ verb: 'ran', title: 'tests', at: Date.UTC(2026, 0, 1, 9, 30) })).includes('time'), 'a Timeline entry shows its time')
})

test('one instance per machine: a second start finds the lock and exits; a stop removes only its own files', async t => {
  const s = await service(t)
  assert.equal(await startService({ dir: s.dir, ports: [0, 0] }), null)
  assert.equal(readFileSync(join(s.dir, 'pid'), 'utf8'), String(process.pid))
  await s.stop()
  assert.equal(existsSync(join(s.dir, 'port')), false)
  assert.equal(existsSync(join(s.dir, 'lock')), false)
  const again = await startService({ dir: s.dir, ports: [0, 0] })
  assert.ok(again)
  assert.equal(again.token, s.token, 'the token survives a restart, so running hooks keep working')
  await again.stop()
})

test('a writer run fires nothing: the start hook returns at once', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let spawned = 0
  const r = await startHook(JSON.stringify({ session_id: 'w1' }), { env: { MS_LIVE_HOME: dir, MS_LIVE_WRITER: '1' }, spawnServer: () => spawned++ })
  assert.equal(r, 'writer')
  assert.equal(spawned, 0)
  assert.deepEqual(readdirSync(dir), [])
})

const STUB_CLI = join(ROOT, 'live/service/fixtures/writer-cli.mjs')
const until = async (ok, ms = 5000) => { for (const end = Date.now() + ms; !ok() && Date.now() < end;) await new Promise(r => setTimeout(r, 20)); assert.ok(ok(), `not seen in ${ms} ms`) }

// A service whose writers run the stub CLI; `runs(kind)` counts the runs of one writer kind.
async function writerService(t, stubEnv = {}, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  const runLog = join(dir, 'runs.log')
  const env = { ...process.env, MS_LIVE_HOME: dir, STUB_RUN_LOG: runLog, ...stubEnv }
  delete env.MS_LIVE_WRITER
  const s = await startService({ dir, ports: [0, 0], tickMs: 60_000, writer: { command: [process.execPath, STUB_CLI], env }, ...options })
  t.after(async () => { await s?.stop(); rmSync(dir, { recursive: true, force: true }) })
  const runs = (kind = 'timeline') => (existsSync(runLog) ? readFileSync(runLog, 'utf8').split('\n').filter(k => k === kind).length : 0)
  return { s, runs }
}

test("the service runs the Timeline writer on a watched session's events and appends its entries, each with a verb, in order", async t => {
  const { s, runs } = await writerService(t)
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  const { cookie } = await openPage(s, 'sess-1')
  const page = stream(s, 'sess-1', cookie)
  t.after(() => page.close())
  await page.until(m => m.filter(x => x.createSurface).length === 5)
  await hook(s, { hook_event_name: 'UserPromptSubmit', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl', prompt: 'Run the tests' })
  await hook(s, pre('tu-1', { command: 'npm test' }))
  await hook(s, { ...pre('tu-1', {}), hook_event_name: 'PostToolUse', tool_response: 'ok' })
  await hook(s, { hook_event_name: 'Stop', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  const timeline = () => s.sessions.get('sess-1').view.timeline
  await until(() => timeline().some(e => e.verb === 'Wrap up'))
  assert.deepEqual(timeline().map(e => [e.id.replace(/-\d{10,}$/, ''), e.verb]), [['session.start', 'Monitor'], ['prompt', 'Brief'], ['tool.pre-tu-1', 'Build'], ['tool.post-tu-1', 'Result'], ['turn.end', 'Wrap up']])
  assert.ok(timeline().every((e, i, all) => i === 0 || all[i - 1].at <= e.at), 'entries keep the order of their events')
  assert.ok(runs() >= 1)
  await page.until(m => m.some(x => x.updateDataModel?.path === '/timeline' && x.updateDataModel.value.length === 5))
  // The entries are kept: a restarted service shows them once the page opens again.
  await s.stop()
  const again = await startService({ dir: s.dir, ports: [0, 0], tickMs: 60_000 })
  t.after(() => again.stop())
  assert.equal(again.sessions.has('sess-1'), false, 'a session log is read only when it is needed')
  await openPage(again, 'sess-1')
  assert.deepEqual(again.sessions.get('sess-1').view.timeline, timeline())
})

test("a turn end with a page open runs the Current writer once, and its new card reaches the page stream as data", async t => {
  const { s, runs } = await writerService(t)
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  const { cookie } = await openPage(s, 'sess-1')
  const page = stream(s, 'sess-1', cookie)
  t.after(() => page.close())
  await page.until(m => m.filter(x => x.createSurface).length === 5)
  const opened = page.messages.length
  await hook(s, { hook_event_name: 'Stop', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  const card = m => m.some(x => x.updateDataModel?.surfaceId === 'sess-1:current' && x.updateDataModel.path === '/outcomes' && x.updateDataModel.value['tests-pass']?.title === 'The test suite passes')
  await page.until(card, 5000)
  assert.equal(s.sessions.get('sess-1').view.outcomes['tests-pass'].shape, 'Checklist')
  // The column the writer added to its Checklist card is in the data the page stream got.
  const sent = page.messages.findLast(x => x.updateDataModel?.path === '/outcomes').updateDataModel.value['tests-pass']
  assert.deepEqual(sent.columns, [{ id: 'reviewer', label: 'Reviewer' }])
  assert.deepEqual(sent.rows.map(r => r.cells), [{ reviewer: 'reviewer-1' }])
  await new Promise(r => setTimeout(r, 300))
  assert.equal(runs('current'), 1)
  assert.deepEqual(page.messages.slice(opened).filter(x => !x.updateDataModel), [], 'the page got more than data')
  // The card is kept: a restarted service shows it once the page opens again.
  await s.stop()
  const again = await startService({ dir: s.dir, ports: [0, 0], tickMs: 60_000 })
  t.after(() => again.stop())
  await openPage(again, 'sess-1')
  assert.equal(again.sessions.get('sess-1').view.outcomes['tests-pass']?.title, 'The test suite passes')
})

const timelineEntry = i => ({ id: `e-${i}`, verb: 'Build', title: `Step ${i}`, at: i, tally: null, items: [] })

test('a restart loads the kept Current state as it was, closed times too, and keeps only the newest Timeline entries and closed cards', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  let s = await startService({ dir, ports: [0, 0] })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'sess-9', cwd: '/w', transcript_path: '/t/sess-9.jsonl' })
  await s.stop()
  const folder = join(dir, 'sessions', 'claude-sess-9')
  const card = { id: 'docs', title: 'Docs state only true lines', status: 'open', shape: 'Checklist', rows: [], source: null, gate: null, openedAt: 1, updatedAt: 1 }
  const closed = Array.from({ length: CLOSED_KEEP + 50 }, (_, i) => ({ id: `c-${i}`, title: `Closed ${i}`, closedAt: 1000 + i }))
  writeFileSync(join(folder, 'current.json'), JSON.stringify({ outcomes: { docs: card }, closed }))
  writeFileSync(join(folder, 'timeline.jsonl'), Array.from({ length: TIMELINE_KEEP + 100 }, (_, i) => `${JSON.stringify(timelineEntry(i))}\n`).join(''))
  s = await startService({ dir, ports: [0, 0] })
  await openPage(s, 'sess-9')
  const view = s.sessions.get('sess-9').view
  assert.equal(view.outcomes.docs?.title, card.title)
  assert.equal(view.closed.length, CLOSED_KEEP, 'closed keeps its newest cards')
  assert.deepEqual(view.closed.at(-1), closed.at(-1), 'a closed card keeps its first closed time')
  assert.equal(view.timeline.length, TIMELINE_KEEP, 'the timeline keeps its newest entries')
  assert.equal(view.timeline.at(-1).id, `e-${TIMELINE_KEEP + 99}`)
})

test("a writer run rewrites the session's one Current file and keeps its Timeline file under the cap", async t => {
  const fileLimit = 20_000
  const { s } = await writerService(t, {}, { fileLimit })
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  const folder = join(s.dir, 'sessions', 'claude-sess-1')
  writeFileSync(join(folder, 'timeline.jsonl'), Array.from({ length: 300 }, (_, i) => `${JSON.stringify(timelineEntry(i))}\n`).join(''))
  assert.ok(statSync(join(folder, 'timeline.jsonl')).size > fileLimit)
  const { cookie } = await openPage(s, 'sess-1')
  const page = stream(s, 'sess-1', cookie)
  t.after(() => page.close())
  await page.until(m => m.filter(x => x.createSurface).length === 5)
  for (let i = 0; i < 2; i++) {
    await hook(s, { hook_event_name: 'Stop', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
    await until(() => !Object.values(s.sessions.get('sess-1').writers).some(w => w.writing) && existsSync(join(folder, 'current.json')))
  }
  assert.ok(statSync(join(folder, 'timeline.jsonl')).size <= fileLimit, 'the timeline file is cut to its newest half')
  const kept = JSON.parse(readFileSync(join(folder, 'current.json'), 'utf8'))
  assert.equal(kept.outcomes['tests-pass']?.title, 'The test suite passes')
  assert.ok(Array.isArray(kept.closed))
  assert.equal(existsSync(join(folder, 'current.jsonl')), false, 'no appended Current log')
})

test('an app with no writer command runs no writer and logs no error at its turn ends', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  const s = await startService({ dir, ports: [0, 0], tickMs: 60_000 })
  t.after(async () => { await s?.stop(); rmSync(dir, { recursive: true, force: true }) })
  const event = kind => call(s.port, '/v1/event', { method: 'POST', headers: { 'x-ms-token': s.token, 'content-type': 'application/json' }, body: JSON.stringify({ v: 1, app: 'cursor', session: 'cur-1', kind }) })
  await event('session.start')
  const { cookie } = await openPage(s, 'cur-1')
  const page = stream(s, 'cur-1', cookie)
  t.after(() => page.close())
  await page.until(m => m.filter(x => x.createSurface).length === 5)
  for (const kind of ['prompt', 'turn.end', 'prompt', 'turn.end']) await event(kind)
  await new Promise(r => setTimeout(r, 300))
  const logs = readdirSync(join(dir, 'logs')).map(f => readFileSync(join(dir, 'logs', f), 'utf8')).join('')
  assert.doesNotMatch(logs, /writer/)
})

test("a writer's own run starts no writer and no view: its CLI's hooks post nothing", async t => {
  const { s, runs } = await writerService(t, { STUB_HOOKS: 'sess-1' })
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  const { cookie } = await openPage(s, 'sess-1')
  const page = stream(s, 'sess-1', cookie)
  t.after(() => page.close())
  await page.until(m => m.filter(x => x.createSurface).length === 5)
  await hook(s, { hook_event_name: 'Stop', session_id: 'sess-1', cwd: '/w', transcript_path: '/t/sess-1.jsonl' })
  await until(() => s.sessions.get('sess-1').view.timeline.length > 0)
  await new Promise(r => setTimeout(r, 300))
  assert.equal(runs(), 1, 'the writer run started another writer')
  assert.equal(s.sessions.has('writer-own'), false, 'the writer run started a view')
  assert.equal(existsSync(join(s.dir, 'flags', 'writer-own')), false)
  assert.equal(readFileSync(join(s.dir, 'sessions', 'claude-sess-1', 'events.jsonl'), 'utf8').trim().split('\n').length, 2)
})

test('the start hook writes no pane flag, so a session the page never opens on (a terminal) still gets the pane by itself', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  let s = null
  t.after(async () => { await s?.stop(); rmSync(dir, { recursive: true, force: true }) })
  const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'sess-5', cwd: '/w', transcript_path: '/t/sess-5.jsonl' })
  const r = await startHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: () => { startService({ dir, ports: [0, 0] }).then(x => (s = x)) } })
  assert.equal(r, 'sent')
  assert.equal(existsSync(join(dir, 'flags', 'sess-5')), false, 'only the adapter mod writes the flag, once the page opens on the desktop')
  await new Promise(r => setTimeout(r, 50))
  assert.match(readFileSync(join(dir, 'sessions', 'claude-sess-5', 'events.jsonl'), 'utf8'), /"kind":"session.start"/)
})

test('a start hook whose service does not answer leaves no pane flag, so the pane still opens by itself', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'sess-6', cwd: '/w', transcript_path: '/t/sess-6.jsonl' })
  mkdirSync(join(dir, 'flags'), { recursive: true })
  writeFileSync(join(dir, 'flags', 'sess-6'), '1')
  assert.equal(await startHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: () => {} }), 'no service')
  assert.equal(existsSync(join(dir, 'flags', 'sess-6')), false, 'the pane would skip its open with no live view to show the session')
})

test('session logs, service logs and flags are kept 7 days after their last change', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  try {
    for (const [sub, name] of [['sessions', 'claude-old'], ['sessions', 'claude-new'], ['flags', 'old']]) {
      const path = join(dir, sub, name)
      if (sub === 'sessions') { mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'events.jsonl'), '') } else { mkdirSync(join(dir, sub), { recursive: true }); writeFileSync(path, '') }
    }
    const old = (Date.now() - KEEP_MS - 60_000) / 1000
    for (const p of [join(dir, 'sessions', 'claude-old', 'events.jsonl'), join(dir, 'sessions', 'claude-old'), join(dir, 'flags', 'old')]) utimesSync(p, old, old)
    assert.equal(prune(dir), 2)
    assert.deepEqual(readdirSync(join(dir, 'sessions')), ['claude-new'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a session with no page open and no event for 7 days leaves the service memory at the hourly prune', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  let clock = Date.now()
  t.mock.timers.enable({ apis: ['setInterval'] })
  const s = await startService({ dir, ports: [0, 0], now: () => clock, tickMs: 100 * 3600_000 })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'idle-1', cwd: '/w', transcript_path: '/t/idle-1.jsonl' })
  await hook(s, { hook_event_name: 'SessionStart', session_id: 'kept-1', cwd: '/w', transcript_path: '/t/kept-1.jsonl' })
  await new Promise(r => setImmediate(r))
  assert.ok(s.sessions.has('idle-1') && s.sessions.has('kept-1'))
  clock += KEEP_MS - 3600_000
  await hook(s, { hook_event_name: 'Stop', session_id: 'kept-1', cwd: '/w', transcript_path: '/t/kept-1.jsonl' })
  clock += 2 * 3600_000
  t.mock.timers.tick(3600_000)
  assert.equal(s.sessions.has('idle-1'), false, 'a session idle past the keep stays in memory')
  assert.ok(s.sessions.has('kept-1'), 'a session with a recent event is kept')
})

test('a session file past the cap is cut to its newest part, an event past its own cap is cut, and the view still draws the newest events', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  const fileLimit = 20_000
  let s = await startService({ dir, ports: [0, 0], fileLimit })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  for (let i = 0; i < 60; i++) await hook(s, pre(`tu-${i}`, { command: 'x'.repeat(900), description: `Step ${i}` }))
  const file = join(dir, 'sessions', 'claude-sess-1', 'events.jsonl')
  await new Promise(r => setTimeout(r, 20))
  const size = statSync(file).size
  assert.ok(size <= fileLimit, `file is ${size} bytes`)
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.equal(lines.at(-1).ref, 'tu-59', 'the newest event is kept')
  assert.ok(lines[0].ref !== 'tu-0', 'the oldest events are cut')
  await call(s.port, '/v1/event', { method: 'POST', headers: { 'x-ms-token': s.token }, body: JSON.stringify({ v: 1, app: 'claude', session: 'big-1', kind: 'notify', source: 'y'.repeat(200_000) }) })
  await new Promise(r => setTimeout(r, 20))
  assert.ok(statSync(join(dir, 'sessions', 'claude-big-1', 'events.jsonl')).size <= EVENT_LIMIT, 'one event is cut to its cap')
  await s.stop()
  s = await startService({ dir, ports: [0, 0], fileLimit })
  const { cookie } = await openPage(s, 'sess-1')
  const page = stream(s, 'sess-1', cookie)
  t.after(() => page.close())
  await page.until(m => JSON.stringify(m).includes('Bash: Step 59'))
})

test('a service on a store with large session files answers its signature within 2 seconds', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const line = i => JSON.stringify({ v: 1, app: 'claude', session: 'huge', kind: 'tool.pre', at: i, cwd: '/w', transcript: null, source: 'PreToolUse', tool: 'Bash', ref: `r-${i}`, input: { command: 'z'.repeat(400), description: `Step ${i}` } })
  const text = `${Array.from({ length: 100_000 }, (_, i) => line(i)).join('\n')}\n`
  for (let n = 0; n < 10; n++) {
    mkdirSync(join(dir, 'sessions', `claude-huge-${n}`), { recursive: true })
    writeFileSync(join(dir, 'sessions', `claude-huge-${n}`, 'events.jsonl'), text)
  }
  const started = Date.now()
  const s = await startService({ dir, ports: [0, 0] })
  t.after(() => s.stop())
  const sig = JSON.parse((await call(s.port, '/.well-known/mission-status')).text)
  const ms = Date.now() - started
  assert.equal(sig.name, 'mission-status-live')
  assert.ok(ms < 2000, `signature answered after ${ms} ms`)
})

test('Claude hook payloads map to the shared event kinds', () => {
  const e = fromClaude({ hook_event_name: 'Stop', session_id: 'a1', cwd: '/w', transcript_path: '/t/a1.jsonl' }, 5)
  assert.deepEqual(e, { v: 1, app: 'claude', session: 'a1', kind: 'turn.end', at: 5, cwd: '/w', transcript: '/t/a1.jsonl', source: 'Stop' })
  assert.equal(fromClaude({ hook_event_name: 'Stop', session_id: '../etc' }), null)
  assert.equal(fromClaude({ hook_event_name: 'Unknown', session_id: 'a1' }), null)
})

test('no hook of the live plugin posts to a fixed port: every event goes through the start script, which checks the service first', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'plugins/mission-status-live/hooks/hooks.json'), 'utf8'))
  assert.deepEqual(config.modules, ['./register.tsx'])
  const all = Object.entries(config.hooks).flatMap(([event, groups]) => groups.flatMap(g => g.hooks.map(h => ({ event, ...h }))))
  assert.ok(all.length >= 11)
  for (const h of all) {
    assert.equal(h.type, 'command', h.event)
    assert.ok(h.timeout <= 5, h.event)
    const mode = h.event === 'SessionStart' ? '' : ' post'
    assert.equal(h.command, `node "\${CLAUDE_PLUGIN_ROOT}/live/service/start.mjs"${mode} || true`, h.event)
  }
  assert.doesNotMatch(JSON.stringify(config), new RegExp(String(PORT_FIRST)))
})

// A program that is not the service: it answers every request and records it.
async function foreign(t) {
  const seen = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', c => (body += c)).on('end', () => { seen.push({ method: req.method, url: req.url, token: req.headers['x-ms-token'] ?? null, body }); res.end('{}') })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  return { port: server.address().port, seen }
}

// Starts our own service in this process, as the spawned server would; `box.s` holds it once it listens.
const inProcess = (dir, box, t) => {
  t.after(async () => { await box.s?.stop() })
  return () => { startService({ dir, ports: [0, 0] }).then(x => (box.s = x)) }
}

test('with another program on the port, the plugin sends it nothing: no token and no payload', async t => {
  const other = await foreign(t)
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  // A stale port file: our service is gone and another program now holds its port.
  writeFileSync(join(dir, 'port'), String(other.port))
  writeFileSync(join(dir, 'pid'), '1')
  writeFileSync(join(dir, 'token'), 'made-up-token')
  const input = JSON.stringify(pre('tu-9', { command: 'x' }))
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: () => {} }), 'no service')
  assert.deepEqual(other.seen.filter(r => r.method !== 'GET' || r.token || r.body), [])
  // One that copies the signature's name is still not ours: its pid and port are not the ones the service wrote.
  const fake = createServer((req, res) => res.end(JSON.stringify({ name: 'mission-status-live', version: '9', pid: 1, port: 1 })))
  await new Promise(r => fake.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => fake.close(r)))
  writeFileSync(join(dir, 'port'), String(fake.address().port))
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: () => {} }), 'no service')
  // With our service started beside it, the event goes to ours, and the other program still gets no token and no payload.
  writeFileSync(join(dir, 'port'), String(other.port))
  const box = {}
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: inProcess(dir, box, t) }), 'sent')
  await new Promise(r => setTimeout(r, 50))
  assert.match(readFileSync(join(dir, 'sessions', 'claude-sess-1', 'events.jsonl'), 'utf8'), /tu-9/)
  assert.deepEqual(other.seen.filter(r => r.method !== 'GET' || r.token || r.body), [])
})

test('on a busy machine, a post hook whose signature answer is held 800 ms still delivers the event', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const posts = []
  const slow = createServer((req, res) => {
    let body = ''
    req.on('data', c => (body += c)).on('end', () => {
      if (req.method === 'POST') { posts.push({ token: req.headers['x-ms-token'], body }); return res.end('{}') }
      setTimeout(() => res.end(JSON.stringify({ name: 'mission-status-live', version: '9', pid: 4242, port: slow.address().port })), 800)
    })
  })
  await new Promise(r => slow.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => { slow.closeAllConnections(); slow.close(r) }))
  writeFileSync(join(dir, 'port'), String(slow.address().port))
  writeFileSync(join(dir, 'pid'), '4242')
  writeFileSync(join(dir, 'token'), 'made-up-token')
  const input = JSON.stringify(pre('tu-11', { command: 'x' }))
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: () => assert.fail('the service answered: none is started') }), 'sent')
  assert.deepEqual(posts, [{ token: 'made-up-token', body: input }])
})

test('a service that stopped mid-session is started again by the next post hook, and the event is stored', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const first = await startService({ dir, ports: [0, 0] })
  await first.stop()
  const box = {}
  const input = JSON.stringify(pre('tu-12', { command: 'x' }))
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: dir }, spawnServer: inProcess(dir, box, t) }), 'sent')
  assert.ok(box.s, 'the post hook started the service')
  await new Promise(r => setTimeout(r, 50))
  assert.match(readFileSync(join(dir, 'sessions', 'claude-sess-1', 'events.jsonl'), 'utf8'), /tu-12/)
})

test('a hook event reaches our own service on whatever port it won, and never the program on the first port', async t => {
  const other = await foreign(t)
  const s = await service(t)
  const input = JSON.stringify(pre('tu-10', { command: 'x' }))
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: s.dir } }), 'sent')
  assert.equal(await postHook(input, { env: { MS_LIVE_HOME: s.dir, MS_LIVE_WRITER: '1' } }), 'writer')
  await new Promise(r => setTimeout(r, 50))
  assert.match(readFileSync(join(s.dir, 'sessions', 'claude-sess-1', 'events.jsonl'), 'utf8'), /tu-10/)
  assert.deepEqual(other.seen, [])
})

test('the live plugin carries a current copy of the service, the protocol and the page', () => {
  for (const [part, keep] of Object.entries(PARTS)) {
    const want = readdirSync(join(ROOT, 'live', part)).filter(keep).sort()
    assert.deepEqual(readdirSync(join(TARGET, part)).sort(), want, part)
    for (const name of want) assert.equal(readFileSync(join(TARGET, part, name), 'utf8'), readFileSync(join(ROOT, 'live', part, name), 'utf8'), `${part}/${name}`)
  }
})

test("the timing check: each event of a session, posted by the plugin's real hook command, is drawn on the page within 1 s; a 2 s delay fails it", async () => {
  const rows = await measure()
  assert.equal(rows.length, STEPS.length)
  assert.deepEqual(failures(rows), [], JSON.stringify(rows))
  const slow = await measure({ delayMs: 2000, steps: STEPS.slice(0, 2) })
  assert.equal(failures(slow).length, 2, JSON.stringify(slow))
  for (const r of slow) assert.ok(r.ms === null || r.ms > LIMIT_MS, JSON.stringify(r))
})
