// The timing check: each event of a scripted session goes through the plugin's real hook command
// (`start.mjs`, run as Claude Code runs it: a new node process with the hook JSON on standard input) to the service,
// and the check measures the time from the hook's start to the first stream message that draws that event on the
// page. It fails when an event takes more than the limit (1 s). `--delay-ms N` puts a proxy between the service and
// the page that holds each stream chunk N ms, so the check can be seen to fail.
// usage: node live/service/latency.mjs [--delay-ms 2000] [--limit-ms 1000]   (exit 0: all within the limit)

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { PANE_UPDATE_TOOL } from '../tabs/current/current.mjs'
import { startService } from './server.mjs'

export const LIMIT_MS = 1000
const HOOK = fileURLToPath(new URL('./start.mjs', import.meta.url))
const SESSION = 'latency-check'
const base = { session_id: SESSION, cwd: '/w', transcript_path: `/t/${SESSION}.jsonl` }
const tool = (name, id, input, extra = {}) => ({ ...base, hook_event_name: 'PreToolUse', tool_name: name, tool_use_id: id, tool_input: input, ...extra })
const done = (pre, response = 'ok') => ({ ...pre, hook_event_name: 'PostToolUse', tool_response: response })
const UPDATE = {
  project: 'Checkout', goalLine: 'The checkout page loads in under one second.', phases: ['Plan', 'Build', 'Ship'], phase: 1,
  items: [
    { id: 'read', phase: 0, name: 'Read the code', status: 'done' },
    { id: 'edit', phase: 1, name: 'Edit the page', status: 'now' },
    { id: 'test', phase: 1, name: 'Run the tests', status: 'next' },
  ],
}
const bash = tool('Bash', 'tu-bash', { command: 'npm test', description: 'Run the tests' })
const read = tool('Read', 'tu-read', { file_path: '/w/page.js' })

// The scripted session: each event, and the text its drawing on the page holds.
export const STEPS = [
  { name: 'UserPromptSubmit', hook: { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'Make the checkout page fast' }, shows: 'Make the checkout page fast' },
  { name: 'PreToolUse Bash', hook: bash, shows: 'Bash: Run the tests' },
  { name: 'PostToolUse Bash', hook: done(bash), shows: '"id":"tu-bash"' },
  { name: 'PreToolUse Read', hook: read, shows: 'page.js' },
  { name: 'PostToolUse Read', hook: done(read), shows: '"id":"tu-read"' },
  { name: 'Pane update with stages', hook: tool(PANE_UPDATE_TOOL, 'tu-update', UPDATE), shows: 'Edit the page' },
  { name: 'Stage moves on', hook: tool(PANE_UPDATE_TOOL, 'tu-update-2', { patch: [{ op: 'change', id: 'test', status: 'now' }] }), shows: '"Run the tests"' },
]

// Runs the hook command as Claude Code does; resolves when it exits.
function runHook(args, payload, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [HOOK, ...args], { env, stdio: ['pipe', 'ignore', 'ignore'] })
    child.on('exit', resolve)
    child.stdin.end(JSON.stringify(payload))
  })
}

function call(port, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let text = ''
      res.on('data', c => (text += c)).on('end', () => resolve({ headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end()
  })
}

// A proxy that holds each chunk of the stream `delayMs` before it reaches the page.
async function slowProxy(port, delayMs) {
  const server = createServer((req, res) => {
    const up = request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, r => {
      res.writeHead(r.statusCode, r.headers)
      r.on('data', c => setTimeout(() => res.write(c), delayMs))
    })
    req.pipe(up)
    res.on('close', () => up.destroy())
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close() } }
}

// The page's stream as the page reads it: each message with the time it arrived.
function openStream(port, cookie) {
  const messages = []
  let wake = () => {}
  const req = request({ host: '127.0.0.1', port, path: `/v1/stream/${SESSION}`, headers: { host: `127.0.0.1:${port}`, cookie } }, res => {
    let buf = ''
    res.on('data', c => {
      buf += c
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const block = buf.slice(0, i)
        buf = buf.slice(i + 2)
        if (block.startsWith('data: ')) messages.push({ at: performance.now(), text: block.slice(6) })
      }
      wake()
    })
  })
  req.on('error', () => {})
  req.end()
  // The first message at or after `from` that holds `text`; null after `waitMs`.
  const find = (from, text) => messages.find(m => m.at >= from && m.text.includes(text)) ?? null
  const until = (from, text, waitMs) => new Promise(resolve => {
    const end = setTimeout(() => resolve(find(from, text)), waitMs)
    const check = () => { const m = find(from, text); if (m) { clearTimeout(end); resolve(m) } }
    wake = check
    check()
  })
  return { until, count: () => messages.length, close: () => req.destroy() }
}

// Returns one row per step: { name, ms } (ms null when the page never drew it within 3 × the limit).
export async function measure({ delayMs = 0, limitMs = LIMIT_MS, steps = STEPS } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ms-latency-'))
  // The Timeline writer's CLI is a stand-in that answers nothing, so no model runs.
  const service = await startService({ dir, ports: [0, 0], writer: { command: [process.execPath, '-e', ''] } })
  const env = { ...process.env, MS_LIVE_HOME: dir, MS_LIVE_WRITER: '' }
  const proxy = delayMs > 0 ? await slowProxy(service.port, delayMs) : null
  let page
  try {
    await runHook([], { ...base, hook_event_name: 'SessionStart', source: 'startup' }, env)
    const opened = JSON.parse((await call(service.port, `/v1/open/${SESSION}`, { method: 'POST', headers: { 'x-ms-token': service.token } })).text)
    const url = new URL(opened.url)
    const shell = await call(service.port, url.pathname + url.search)
    const cookie = String(shell.headers['set-cookie']).split(';')[0]
    page = openStream(proxy?.port ?? service.port, cookie)
    await page.until(0, 'createSurface', 3 * limitMs + delayMs)
    const rows = []
    for (const step of steps) {
      const from = performance.now()
      await runHook(['post'], step.hook, env)
      const seen = await page.until(from, step.shows, 3 * limitMs)
      rows.push({ name: step.name, ms: seen ? Math.round(seen.at - from) : null })
    }
    return rows
  } finally {
    page?.close()
    proxy?.close()
    await service.stop()
    rmSync(dir, { recursive: true, force: true })
  }
}

export const failures = (rows, limitMs = LIMIT_MS) => rows.filter(r => r.ms === null || r.ms > limitMs)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { 'delay-ms': { type: 'string', default: '0' }, 'limit-ms': { type: 'string', default: String(LIMIT_MS) } } })
  const limitMs = Number(values['limit-ms'])
  const rows = await measure({ delayMs: Number(values['delay-ms']), limitMs })
  for (const r of rows) process.stdout.write(`${r.ms === null ? 'never' : `${r.ms} ms`}\t${r.name}\n`)
  const bad = failures(rows, limitMs)
  process.stdout.write(bad.length ? `FAIL: ${bad.length} of ${rows.length} events drawn later than ${limitMs} ms after the hook\n` : `ok: all ${rows.length} events drawn within ${limitMs} ms of the hook\n`)
  process.exit(bad.length ? 1 : 0)
}
