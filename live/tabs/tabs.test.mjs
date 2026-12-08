// Current shows only open outcomes and carries the pane's Progress (goal, stages, items, gates, timers); Timeline
// appends entries with one verb each; Runbook draws runbooks. usage: node --test live/tabs/tabs.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyUpdate, TEMPLATES, UPDATE_TOOL } from '../../plugins/mission-status/hooks/model.ts'
import { applyResult, dataUpdates, openSurface, surfaceId } from '../page/glue.mjs'
import { createRegistry } from '../page/registry.mjs'
import { createRuntime, toHtml } from '../page/render.mjs'
import { fromClaude } from '../service/ingest.mjs'
import { emptyView, fold } from '../service/view.mjs'
import { mergePane, PANE_KEY, PANE_UPDATE_TOOL, STAGE_TEMPLATES } from './current/current.mjs'
import { appendEntries } from './timeline/timeline.mjs'

const draw = (v, tab) => {
  const runtime = createRuntime(createRegistry().draws)
  for (const m of openSurface('s1', tab, v)) runtime.apply(m)
  return toHtml(runtime.draw(surfaceId('s1', tab)))
}

// The hook payloads Claude Code posts, through the service's own ingest and fold.
let clock = 1000
const post = (v, payload) => fold(v, fromClaude({ session_id: 's1', cwd: '/w', ...payload }, (clock += 1000)))
const update = (v, input, id = `u${clock}`) => post(v, { hook_event_name: 'PreToolUse', tool_name: UPDATE_TOOL, tool_use_id: id, tool_input: input })

const FIRST = {
  project: 'Checkout', goalLine: 'The checkout page loads in under one second.', phases: ['Plan', 'Build', 'Ship'], phase: 1,
  items: [
    { id: 'read', phase: 0, name: 'Read the code', status: 'done' },
    { id: 'edit', phase: 1, name: 'Edit the page', status: 'now', note: 'two files' },
    { id: 'css', phase: 1, name: 'Trim the styles', status: 'now', parent: 'edit' },
    { id: 'test', phase: 1, name: 'Run the tests', status: 'next' },
    { id: 'ask', phase: 2, name: 'Owner look', status: 'needs' },
  ],
  counts: [{ phase: 1, label: 'Tests', when: 'Tests pass', n: 1, m: 3 }],
}

test('Current carries the pane Progress rows: goal, stages, items, gates and timers', () => {
  let v = post(emptyView('claude', clock), { hook_event_name: 'UserPromptSubmit', prompt: 'make checkout fast' })
  v = update(v, FIRST)
  const at = clock
  const html = draw(v, 'current')
  // Goal: the update's goal line replaces the first prompt.
  assert.match(html, /ms-text-goal"[^>]*>The checkout page loads in under one second\.</)
  // Stages: one card per open stage, in order; the finished stage left for /closed.
  assert.match(html, /<h3 class="ms-title">Build<\/h3>[^]*<h3 class="ms-title">Ship<\/h3>/)
  assert.doesNotMatch(html, /<h3 class="ms-title">Plan<\/h3>/)
  assert.deepEqual(v.closed.map(c => c.title), ['Plan'])
  // Items: rows of their stage, a child under its parent, the pane's own states.
  const build = v.outcomes['pane-stage-1']
  assert.equal(build.status, 'running')
  assert.deepEqual(build.rows.map(r => [r.label, r.status]), [['Edit the page', 'running'], ['Run the tests', 'next']])
  assert.deepEqual(build.rows[0].children.map(r => [r.label, r.status]), [['Trim the styles', 'running']])
  assert.match(html, /Edit the page[^]*Two files[^]*Trim the styles[^]*Run the tests/)
  assert.equal(v.outcomes['pane-stage-2'].status, 'needs-you')
  // Gates: the stage's exit clause with its count.
  assert.match(html, /ms-gate">Tests pass: 1 of 3</)
  // Timers: a running item from when it went in progress, a running stage from when the phase reached it; both tick
  // in the page.
  assert.equal(build.rows[0].since, at)
  assert.equal(build.openedAt, at)
  assert.match(html, new RegExp(`<h3 class="ms-title">Build</h3><time class="ms-timer" data-since="${at}">`))

  // A patch keeps the times of the items it leaves in progress.
  v = update(v, { patch: [{ op: 'change', id: 'test', status: 'now' }], counts: [{ phase: 1, label: 'Tests', when: 'Tests pass', n: 3, m: 3 }] })
  assert.equal(v.outcomes['pane-stage-1'].rows[0].since, at)
  assert.equal(v.outcomes['pane-stage-1'].rows[1].since, clock)
  assert.match(draw(v, 'current'), /ms-gate">Tests pass: met</)

  // The turn ends: nothing runs, so no timer ticks; work in progress shows open.
  v = post(v, { hook_event_name: 'Stop' })
  assert.equal(v.outcomes['pane-stage-1'].status, 'open')
  assert.doesNotMatch(draw(v, 'current'), /Edit the page<\/span><time/)
})

test('Current shows only open outcomes: a finished stage or a done writer outcome leaves it, and comes back when it opens', () => {
  let v = update(emptyView('claude', clock), FIRST)
  v = update(v, { patch: [{ op: 'change', id: 'edit', status: 'done' }, { op: 'change', id: 'css', status: 'done' }, { op: 'change', id: 'test', status: 'done' }], phase: 2 })
  assert.equal(v.outcomes['pane-stage-1'].status, 'open', 'finished work waits for its unmet gate')
  v = update(v, { counts: [{ phase: 1, when: 'Tests pass', text: 'passed' }] })
  assert.deepEqual(Object.keys(v.outcomes).filter(id => id.startsWith('pane-')), ['pane-stage-2'])
  assert.deepEqual(v.closed.map(c => c.title), ['Plan', 'Build'])
  const closedAt = v.closed[1].closedAt
  v = post(v, { hook_event_name: 'Stop' })
  assert.equal(v.closed[1].closedAt, closedAt, 'a closed stage keeps its first time')
  // An item of a closed stage opens again: so does the stage.
  v = update(v, { patch: [{ op: 'change', id: 'test', status: 'failed' }] })
  assert.equal(v.outcomes['pane-stage-1'].status, 'failed')
  assert.deepEqual(v.closed.map(c => c.title), ['Plan'])

  // A writer outcome sent done is closed, not drawn.
  const card = { id: 'docs', title: 'Docs state only true lines', status: 'done', shape: 'Checklist', rows: [], source: null, gate: null, openedAt: 1, updatedAt: 1 }
  const after = applyResult(v, { kind: 'current', outcomes: [card], closed: [] })
  assert.equal(after.outcomes.docs, undefined)
  assert.ok(after.closed.some(c => c.id === 'docs'))
  assert.doesNotMatch(draw(after, 'current'), /Docs state only true lines/)
})

test('the pane state stays in the service: the page never gets it', () => {
  const v = update(emptyView('claude', clock), FIRST)
  assert.ok(v[PANE_KEY])
  const opened = openSurface('s1', 'current', v).find(m => m.updateDataModel).updateDataModel.value
  assert.equal(PANE_KEY in opened, false)
  const before = emptyView('claude', 1)
  assert.deepEqual(dataUpdates('s1', 'current', before, v).map(m => m.updateDataModel.path).filter(p => p === `/${PANE_KEY}`), [])
})

test('the pane hint merges calls as the pane does: stages, the stage number and items', () => {
  assert.equal(PANE_UPDATE_TOOL, UPDATE_TOOL)
  assert.deepEqual(STAGE_TEMPLATES, TEMPLATES)
  const calls = [
    { template: 'bug-fix', phase: 0, items: [{ phase: 0, name: 'reproduce on main', status: 'now' }] },
    { phase: 2, patch: [{ op: 'add', phase: 2, name: 'Patch the parser', status: 'now', parent: 'reproduce on main' }, { op: 'change', id: 'reproduce-on-main', status: 'done', note: 'seen twice' }] },
    { phases: ['Look', 'Fix'], phase: 1, items: [{ id: 'x', phase: 1, name: 'one fix', status: 'needs' }] },
    { patch: [{ op: 'remove', id: 'x' }] },
  ]
  let pane = null
  let summary = null
  calls.forEach((args, k) => {
    pane = mergePane(pane, args, 100 + k)
    summary = applyUpdate(summary, args, 100 + k)
    assert.deepEqual(pane.phases, summary.phases, `call ${k}: stages`)
    assert.equal(pane.phase, summary.phase, `call ${k}: stage number`)
    const pick = x => ({ id: x.id, phase: x.phase, name: x.name, status: x.status, parent: x.parent, note: x.note, since: x.since })
    assert.deepEqual(pane.items.map(pick), summary.items.map(pick), `call ${k}: items`)
  })
})

test('Timeline appends entries with one verb each and never rewrites one', () => {
  const entry = (id, verb, at) => ({ id, verb, title: `${verb} ${id}`, at, tally: null, items: [] })
  let v = emptyView('claude', 1)
  v = applyResult(v, { kind: 'timeline', append: [entry('b', 'Build', 20), entry('a', 'Brief', 10)] })
  const first = structuredClone(v.timeline)
  v = applyResult(v, { kind: 'timeline', append: [{ ...entry('a', 'Fix', 30), title: 'rewritten' }, entry('c', 'Merge', 40), entry('d', 'Ship it', 50)] })
  assert.deepEqual(v.timeline.slice(0, 2), first, 'earlier entries are unchanged')
  assert.deepEqual(v.timeline.map(e => [e.id, e.verb]), [['a', 'Brief'], ['b', 'Build'], ['c', 'Merge']])
  const html = draw(v, 'timeline')
  assert.equal(html.match(/ms-verb/g).length, 3)
  assert.match(html, /Brief<\/span>[^]*Build<\/span>[^]*Merge<\/span>/)
  assert.doesNotMatch(html, /rewritten|Ship it/)
  assert.deepEqual(appendEntries([], [entry('x', 'Result', 1), entry('x', 'Result', 2)]).length, 1)
})

test('Runbook draws the runbooks the pane update sends, with their steps and waits; a remove takes one away', () => {
  let v = update(emptyView('claude', clock), {
    runbooks: [
      { id: 'release', title: 'Release', href: 'docs/release.md', steps: [{ name: 'Tag the version', status: 'done' }, { name: 'Publish the package', status: 'now', note: 'npm' }, { name: 'Announce', status: 'blocked', waitsOn: 'your yes' }] },
      { id: 'old', title: 'Old', steps: [] },
    ],
  })
  assert.deepEqual(v.runbooks.release.steps.map(s => s.status), ['done', 'running', 'waiting'])
  let html = draw(v, 'runbook')
  assert.match(html, /Release<\/h3>[^]*Tag the version[^]*Publish the package[^]*npm[^]*Announce[^]*your yes/)
  assert.match(html, /<h3 class="ms-title">Old<\/h3>/)
  v = update(v, { runbooks: [{ id: 'old', remove: true }] })
  html = draw(v, 'runbook')
  assert.doesNotMatch(html, /<h3 class="ms-title">Old<\/h3>/)
  assert.match(html, /Release<\/h3>/)
})
