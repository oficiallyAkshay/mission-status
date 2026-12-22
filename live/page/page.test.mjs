// The page draws what a writer adds (a card, a column) from data alone: no new HTML and no new components. usage: node --test live/page/page.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ATOMS, BASIC, MOLECULES, ORGANISMS } from '../protocol/catalog.ts'
import { OUTCOME_SHAPES, TABS } from '../protocol/view.ts'
import { registerCatalog } from '../catalog/index.mjs'
import { applyResult, dataUpdates, openSurface, surfaceId, TAB_COMPONENTS } from './glue.mjs'
import { createRegistry } from './registry.mjs'
import { createRuntime, toHtml } from './render.mjs'
import { runWriter } from '../writer/runner.mjs'

const SHELL = new URL('./shell.html', import.meta.url)

const view = () => ({
  session: { app: 'claude', title: null, goalLine: 'CI is green on main', startedAt: 1, turnOpen: true, waitingOn: null, lastEventAt: 2 },
  outcomes: {
    jobs: {
      id: 'jobs', title: 'Every CI job runs under 5 minutes', status: 'running', shape: 'LiveTable',
      columns: [{ id: 'job', label: 'Job' }, { id: 'p50', label: 'p50' }],
      rows: [{ id: 'lint', label: 'lint', status: 'done', since: null, note: null, cells: { job: 'lint', p50: '1m' } }],
      source: 'CI history', gate: 'all jobs under 5 minutes', openedAt: 1, updatedAt: 2,
    },
  },
  closed: [], timeline: [], prs: {}, watches: {}, runbooks: {}, templates: {},
})

// A writer run whose CLI answers with `result`, checked the same way as a real run.
const write = async (v, result) => {
  const r = await runWriter({ kind: result.kind, session: 's1', app: 'claude', events: [], view: v, transcriptTail: null }, { run: async () => ({ ok: true, text: JSON.stringify(result) }) })
  assert.equal(r.ok, true, r.error)
  return r.result
}

function page(v, registry = createRegistry()) {
  const runtime = createRuntime(registry.draws)
  for (const m of openSurface('s1', 'current', v)) runtime.apply(m)
  return { runtime, html: () => toHtml(runtime.draw(surfaceId('s1', 'current'))) }
}

// Every piece of text in the drawn nodes of one card.
function texts(p, id) {
  const out = []
  const walk = (node, inCard) => {
    if (node == null || typeof node !== 'object') return void (inCard && out.push(String(node)))
    for (const c of node.children ?? []) walk(c, inCard || node.attrs?.['data-outcome'] === id)
  }
  walk(p.runtime.draw(surfaceId('s1', 'current')), false)
  return out
}

// A card of one shape with a column the writer added and a cell of it on each of its 3 rows.
const reviewed = shape => ({
  id: 'steps', title: 'Every step has a reviewer', status: 'running', shape,
  columns: [{ id: 'reviewer', label: 'Reviewer' }],
  rows: ['Draft', 'Check', 'Publish'].map((label, i) => ({ id: `r${i}`, label, status: 'open', since: null, note: null, cells: { reviewer: `reviewer-${i}` } })),
  source: null, gate: null, openedAt: 3, updatedAt: 3,
})

// Applies a writer result as the service will: new view, then only the data messages that changed.
function update(p, before, result) {
  const after = applyResult(before, result)
  const messages = dataUpdates('s1', 'current', before, after)
  assert.ok(messages.length > 0)
  assert.deepEqual(messages.map(m => Object.keys(m).filter(k => k !== 'version')).flat(), messages.map(() => 'updateDataModel'), 'an update sent components')
  for (const m of messages) assert.equal(p.runtime.apply(m), 's1:current')
  return after
}

test('a writer adds a new card and the page draws it with no new HTML', async () => {
  const shellBefore = readFileSync(SHELL, 'utf8')
  const v = view()
  const p = page(v)
  assert.doesNotMatch(p.html(), /Docs state only true lines/)

  const card = { id: 'docs', title: 'Docs state only true lines', status: 'open', shape: 'Checklist', rows: [{ id: 'a', label: 'AGENTS.md checked', status: 'running', since: 5, note: null }], source: null, gate: null, openedAt: 3, updatedAt: 3 }
  update(p, v, await write(v, { kind: 'current', outcomes: [card], closed: [] }))

  const html = p.html()
  assert.match(html, /data-outcome="docs"/)
  assert.match(html, /<h3 class="ms-title">Docs state only true lines<\/h3>/)
  assert.match(html, /AGENTS\.md checked/)
  assert.match(html, /<time class="ms-timer" data-since="5">/)
  assert.match(html, /Every CI job runs under 5 minutes/, 'the first card is gone')
  assert.equal(readFileSync(SHELL, 'utf8'), shellBefore)
})

test('a writer adds a new column and the page draws its header and cells', async () => {
  const v = view()
  const p = page(v)
  assert.doesNotMatch(p.html(), /p95/)

  const jobs = structuredClone(v.outcomes.jobs)
  jobs.columns.push({ id: 'p95', label: 'p95' })
  jobs.rows[0].cells.p95 = '3m'
  update(p, v, await write(v, { kind: 'current', outcomes: [jobs], closed: [] }))

  const html = p.html()
  assert.match(html, /<th scope="col" data-col="p95">p95<\/th>/)
  assert.match(html, /<td data-col="p95">3m<\/td>/)
})

test('a writer adds a column to a Checklist card and the page draws its label and the cell of every row', async () => {
  const v = view()
  const p = page(v)
  update(p, v, await write(v, { kind: 'current', outcomes: [reviewed('Checklist')], closed: [] }))
  const drawn = texts(p, 'steps')
  for (const t of ['Reviewer', 'reviewer-0', 'reviewer-1', 'reviewer-2', 'Draft', 'Check', 'Publish']) assert.ok(drawn.includes(t), `${t} is not drawn`)
})

test('a card with a column draws that column on every shape, with the fallback drawings and with the catalog', async () => {
  const catalog = createRegistry()
  registerCatalog(catalog.register)
  for (const shape of OUTCOME_SHAPES) {
    for (const [name, registry] of [['fallback', createRegistry()], ['catalog', catalog]]) {
      const v = view()
      const p = page(v, registry)
      const card = reviewed(shape)
      card.rows[0].note = 'waits for a second look'
      card.rows[1].children = [{ id: 'sub', label: 'Spelling', status: 'open', since: null, note: null, cells: { reviewer: 'reviewer-sub' } }]
      update(p, v, await write(v, { kind: 'current', outcomes: [card], closed: [] }))
      const drawn = texts(p, 'steps')
      for (const t of ['Reviewer', 'reviewer-0', 'reviewer-1', 'reviewer-2']) assert.ok(drawn.includes(t), `${shape}, ${name}: ${t} is not drawn`)
      // A shape that draws as a table for its column keeps what its own drawing shows of a row: its label, its note
      // and its sub-rows.
      if (!['LiveTable', 'CellGrid'].includes(shape)) for (const t of ['Draft', 'Check', 'Publish', 'waits for a second look', 'Spelling', 'reviewer-sub']) assert.ok(drawn.includes(t), `${shape}, ${name}: ${t} is not drawn`)
    }
  }
})

test('a Chart card with one column of numbers stays a chart', async () => {
  const registry = createRegistry()
  registerCatalog(registry.register)
  const v = view()
  const p = page(v, registry)
  const card = { ...reviewed('Chart'), columns: [{ id: 'mins', label: 'minutes' }] }
  card.rows.forEach((r, i) => { r.cells = { mins: i + 2 } })
  update(p, v, await write(v, { kind: 'current', outcomes: [card], closed: [] }))
  assert.match(p.html(), /<figure class="ms-chart"/)
  const drawn = texts(p, 'steps')
  for (const t of [' (minutes)', '2', '3', '4']) assert.ok(drawn.includes(t), `${t} is not drawn`)
})

test('a closed outcome leaves the page', async () => {
  const v = view()
  const p = page(v)
  const after = update(p, v, await write(v, { kind: 'current', outcomes: [], closed: ['jobs'] }))
  assert.doesNotMatch(p.html(), /Every CI job/)
  assert.deepEqual(after.closed.map(c => c.id), ['jobs'])
})

test('text from a writer is escaped on its way into markup', async () => {
  const v = view()
  const p = page(v)
  const card = { ...v.outcomes.jobs, id: 'x', title: '<img src=x onerror=alert(1)>' }
  update(p, v, await write(v, { kind: 'current', outcomes: [card], closed: [] }))
  assert.match(p.html(), /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.doesNotMatch(p.html(), /<img/)
})

test('every tab has a surface, every catalog component has a drawing, and tab components stay in the catalog', () => {
  assert.deepEqual(Object.keys(TAB_COMPONENTS), [...TABS])
  const catalog = [...BASIC, ...ATOMS, ...MOLECULES, ...ORGANISMS]
  const draws = createRegistry().draws
  assert.deepEqual(catalog.filter(name => typeof draws[name] !== 'function'), [])
  const used = Object.values(TAB_COMPONENTS).flat().map(c => c.component)
  assert.deepEqual(used.filter(name => !catalog.includes(name) && name !== 'Outcome'), [])
  for (const tab of TABS) assert.match(readFileSync(SHELL, 'utf8'), new RegExp(`id="tab-${tab}"`))
})

test('the runbook tab draws its steps from data', () => {
  const v = { ...view(), runbooks: { r: { id: 'r', title: 'Build', href: null, steps: [{ name: 'Orient', status: 'done', note: null, waitsOn: null }, { name: 'Read', status: 'running', note: 'two files', waitsOn: null }] } } }
  const runtime = createRuntime(createRegistry().draws)
  for (const m of openSurface('s1', 'runbook', v)) runtime.apply(m)
  const html = toHtml(runtime.draw('s1:runbook'))
  assert.match(html, /Build<\/h3>/)
  assert.match(html, /Orient.*Read.*two files/)
})

// The shell's script with a stand-in document and stream, so its state line can be read after each stream event.
async function loadShell(t) {
  const classes = new Set()
  const state = { textContent: 'Loading the session…', hidden: false, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: c => classes.has(c) } }
  const streams = []
  const saved = { document: globalThis.document, location: globalThis.location, EventSource: globalThis.EventSource }
  globalThis.document = { getElementById: id => (id === 'state' ? state : null), querySelectorAll: () => [] }
  globalThis.location = { pathname: '/s/sess-1' }
  globalThis.EventSource = class { constructor(url) { this.url = url; streams.push(this) } }
  t.after(() => Object.assign(globalThis, saved))
  await import(`./shell.mjs?t=${Date.now()}`)
  return { state, stream: streams[0], offline: () => classes.has('ms-state-offline') }
}

test('the page shows a visible not-connected state when the live service cannot be reached, and clears it on reconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { state, stream, offline } = await loadShell(t)
  assert.equal(stream.url, '/v1/stream/sess-1')
  stream.onerror()
  assert.equal(state.hidden, false)
  assert.match(state.textContent, /^Not connected/)
  assert.ok(offline())
  for (const m of openSurface('sess-1', 'current', view())) stream.onmessage({ data: JSON.stringify(m) })
  assert.equal(offline(), false)
  stream.onerror()
  assert.match(state.textContent, /^Not connected to the live service/)
  assert.ok(offline())
  stream.onopen()
  assert.equal(state.hidden, true)
  assert.equal(offline(), false)
  assert.match(readFileSync(new URL('./shell.css', import.meta.url), 'utf8'), /\.ms-state-offline \{[^}]*var\(--red\)/)
})
