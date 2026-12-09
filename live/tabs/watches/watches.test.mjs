// The Watches tab: background work that waits, from the session's tool calls, the jobs' files and the transcript.
// usage: node --test live/tabs/watches/watches.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EMPTY_NOTE, ENDED_KEEP, foldWatches, jobName, PANE_UPDATE_TOOL, readWatches } from './watches.mjs'
import { emptyView, fold } from '../../service/view.mjs'
import { openSurface } from '../../page/glue.mjs'
import { createRuntime, toHtml } from '../../page/render.mjs'
import { createRegistry } from '../../page/registry.mjs'
import { registerCatalog } from '../../catalog/index.mjs'
import { readFrom } from '../../service/server.mjs'

let at = 1_000_000
const ev = (kind, fields) => ({ v: 1, app: 'claude', session: 's', kind, at: (at += 1000), cwd: null, transcript: null, source: kind, ...fields })
const pre = (tool, ref, input) => ev('tool.pre', { tool, ref, input })
const post = (tool, ref, input, output) => ev('tool.post', { tool, ref, input, output })
const run = (view, events) => events.reduce(fold, view)
const names = v => Object.values(v.watches).map(w => w.name)


test('watches: a Monitor, a waiting shell and a helper are watches; a plain shell is not', () => {
  const v = run(emptyView('claude', 0), [
    pre('Monitor', 'm1', { description: 'Watch CI', command: 'gh run watch 1' }),
    pre('Bash', 'b1', { command: 'until gh pr checks 5; do sleep 30; done', run_in_background: true }),
    pre('Bash', 'b2', { command: 'npm run build', run_in_background: true }),
    pre('Bash', 'b3', { command: 'sleep 5' }),
    pre('Agent', 'a1', { description: 'Review the diff', prompt: 'x' }),
  ])
  assert.deepEqual(names(v), ['Watch CI', 'until gh pr checks 5', 'Review the diff'])
  assert.deepEqual(Object.values(v.watches).map(w => [w.shape, w.mark, w.status]), [['stream', 'running', 'running'], ['until', 'running', 'running'], ['until', 'running', 'running']])
  assert.equal(v.notes.watches, '3 running')
  // The helper's own call ends it; a background helper ends at its stop.
  const after = run(v, [post('Agent', 'a1', {}, 'done')])
  assert.deepEqual(names(after), ['Watch CI', 'until gh pr checks 5'])
  const bg = run(emptyView('claude', 0), [pre('Agent', 'a2', { description: 'Scan', run_in_background: true }), post('Agent', 'a2', { run_in_background: true }, 'started'), ev('subagent.start', { ref: 'ag9' })])
  assert.deepEqual(names(bg), ['Scan'])
  assert.deepEqual(names(run(bg, [ev('subagent.stop', { ref: 'ag9' })])), [])
  assert.equal(jobName('cd /x && FOO=1 npm test -- --watch | tee log'), 'npm test')
})

test('watches: the output-line protocol, read from the job\'s file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-watch-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'job.output')
  writeFileSync(out, 'building\nWATCH: trend Queue depth\nVALUE: 10\n[12:00] VALUE: 40\nPROGRESS: 2 of 6 checks\nVALUE: 5')
  let v = run(emptyView('claude', 0), [
    pre('Bash', 'b1', { command: 'node poll.mjs', run_in_background: true }),
    post('Bash', 'b1', {}, { stdout: `Command running in background with ID: job7. Output is being written to: ${out}` }),
  ])
  assert.deepEqual(names(v), [])
  const offsets = new Map()
  v = readWatches(v, { now: at, readFrom, offsets })
  const w = Object.values(v.watches)[0]
  assert.equal(w.name, 'Queue depth')
  assert.equal(w.shape, 'trend')
  assert.deepEqual(w.series, [10, 40])
  assert.match(w.line, /^▁█ up 30 · last 40 · 2 of 6 checks$/)
  // The half line waits for its end; DONE ends the watch as a hit.
  appendFileSync(out, '\nDONE: queue empty\n')
  v = readWatches(v, { now: at + 5, readFrom, offsets })
  const ended = Object.values(v.watches)[0]
  assert.deepEqual(ended.series, [10, 40, 5])
  assert.equal(ended.status, 'hit')
  assert.equal(ended.mark, 'done')
  assert.match(ended.line, /^Hit at \d\d:\d\d: queue empty$/)
  assert.equal(readWatches(v, { now: at + 9, readFrom, offsets }), v)
  // A job that only prints panels is not a watch.
  const panel = join(dir, 'panel.output')
  writeFileSync(panel, 'PANEL: {"id":"x"}\n')
  const p = readWatches(run(emptyView('claude', 0), [pre('Bash', 'p1', { command: 'while true; do node feed.mjs; sleep 60; done', run_in_background: true }), post('Bash', 'p1', {}, `Output is being written to: ${panel}`)]), { now: at, readFrom, offsets: new Map() })
  assert.deepEqual(names(p), [])
})

test('watches: non-ASCII output gives 1 hit for 1 match, as the offset moves by bytes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-watch-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'job.output')
  const text = `${'é'.repeat(17)} — démarrage ✓\nHIT: déployé ✓\n`
  writeFileSync(out, text)
  let v = run(emptyView('claude', 0), [
    pre('Bash', 'b1', { command: 'node poll.mjs', run_in_background: true }),
    post('Bash', 'b1', {}, { stdout: `Command running in background with ID: job8. Output is being written to: ${out}` }),
  ])
  const offsets = new Map()
  for (let i = 0; i < 3; i++) v = readWatches(v, { now: at + i, readFrom, offsets })
  assert.equal(v.watches['job-b1'].hits, 1)
  assert.equal(offsets.get(out), Buffer.byteLength(text))
})

test('watches: task notifications end a job or count a hit', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-watch-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const transcript = join(dir, 't.jsonl')
  writeFileSync(transcript, '')
  let v = run(emptyView('claude', 0), [
    pre('Monitor', 'm1', { description: 'Errors in the log' }),
    post('Monitor', 'm1', {}, { taskId: 'mon1' }),
    pre('Bash', 'b1', { command: 'gh run watch 4', run_in_background: true }),
    post('Bash', 'b1', {}, { backgroundTaskId: 'sh2' }),
  ])
  v = run(v, [ev('prompt', { input: '<task-notification><task-id>mon1</task-id><status>running</status><summary>500 on /api</summary></task-notification>' })])
  assert.equal(v.watches['job-m1'].hits, 1)
  assert.match(v.watches['job-m1'].line, /500 on \/api · 1 hit/)
  appendFileSync(transcript, `${JSON.stringify({ content: '<task-notification><task-id>sh2</task-id><status>failed</status></task-notification>' }).replace(/\\u003c/g, '<')}\n`)
  v = readWatches(v, { now: at, readFrom, offsets: new Map(), transcript })
  assert.equal(v.watches['job-b1'].mark, 'failed')
  v = run(v, [pre('TaskStop', 's1', { task_id: 'mon1' })])
  assert.deepEqual(Object.values(v.watches).map(w => w.status), ['ended', 'ended'])
  assert.equal(v.notes.watches, '0 running, 2 ended')
})

test('watches: a wakeup ends when it is due', () => {
  let v = run(emptyView('claude', 0), [pre('ScheduleWakeup', 'w1', { delaySeconds: 60, reason: 'check the deploy', prompt: 'x' })])
  const w = v.watches['wake-w1']
  assert.equal(w.shape, 'until')
  assert.match(w.line, /^Wakes at \d\d:\d\d$/)
  assert.equal(readWatches(v, { now: at + 1000, readFrom, offsets: new Map() }), v)
  v = readWatches(v, { now: at + 61_000, readFrom, offsets: new Map() })
  assert.equal(v.watches['wake-w1'].status, 'ended')
})

test('watches: the pane\'s update call is read as a hint', () => {
  const v = run(emptyView('claude', 0), [pre(PANE_UPDATE_TOOL, 'u1', { watches: [{ id: 'w', name: 'Error rate', shape: 'trend', value: 3, values: [1, 2] }, { id: 'x', name: 'Deploy', status: 'hit', last: 'live' }] })])
  assert.deepEqual(Object.values(v.watches).map(w => [w.name, w.status]), [['Error rate', 'running'], ['Deploy', 'hit']])
  assert.match(v.watches['agent-w'].line, /^▁▅█ up 2 · last 3$/)
})

test('watches: running first, then the newest 8 ended', () => {
  const events = []
  for (let i = 0; i < 12; i++) events.push(pre('Monitor', `m${i}`, { description: `w${i}` }))
  for (let i = 0; i < 10; i++) events.push(ev('tool.fail', { tool: 'Monitor', ref: `m${i}`, output: 'x' }))
  const v = run(emptyView('claude', 0), events)
  const rows = Object.values(v.watches)
  assert.deepEqual(rows.map(w => w.name), ['w10', 'w11', 'w9', 'w8', 'w7', 'w6', 'w5', 'w4', 'w3', 'w2'])
  assert.equal(rows.filter(w => w.status !== 'running').length, ENDED_KEEP)
  assert.match(rows[2].line, /^Failed at \d\d:\d\d$/)
})

test('watches: the Watches tab draws each watch', () => {
  const v = run(emptyView('claude', 0), [pre('Monitor', 'm1', { description: 'Watch CI' })])
  for (const withCatalog of [false, true]) {
    const reg = createRegistry()
    if (withCatalog) registerCatalog(reg.register)
    const rt = createRuntime(reg.draws)
    for (const m of openSurface('s', 'watches', v)) rt.apply(m)
    const html = toHtml(rt.draw('s:watches'))
    for (const want of ['Watch CI', '1 running', 'ms-status-running', 'data-since']) assert.ok(html.includes(want), `${withCatalog ? 'catalog' : 'page'} drawing lacks ${want}`)
  }
  const rt = createRuntime(createRegistry().draws)
  for (const m of openSurface('s', 'watches', emptyView('claude', 0))) rt.apply(m)
  assert.ok(toHtml(rt.draw('s:watches')).includes(EMPTY_NOTE))
  assert.equal(foldWatches(emptyView('claude', 0), ev('tool.pre', { tool: 'Read', ref: 'r', input: {} })).watches.constructor, Object)
})
