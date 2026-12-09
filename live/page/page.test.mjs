// The page draws what a writer adds (a card, a column, a composed part) from data alone: no new HTML and no new
// components. usage: node --test live/page/page.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ATOMS, BASIC, MOLECULES, ORGANISMS } from '../protocol/catalog.ts'
import { TABS } from '../protocol/view.ts'
import { applyResult, dataUpdates, openSurface, surfaceId, TAB_COMPONENTS } from './glue.mjs'
import { createRegistry } from './registry.mjs'
import { createRuntime, toHtml } from './render.mjs'
import { createTemplateStore } from './templates.mjs'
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
const write = async (v, result, opts = {}) => {
  const r = await runWriter({ kind: result.kind, session: 's1', app: 'claude', events: [], view: v, transcriptTail: null }, { run: async () => ({ ok: true, text: JSON.stringify(result) }), ...opts })
  assert.equal(r.ok, true, r.error)
  return r.result
}

function page(v) {
  const runtime = createRuntime(createRegistry().draws)
  for (const m of openSurface('s1', 'current', v)) runtime.apply(m)
  return { runtime, html: () => toHtml(runtime.draw(surfaceId('s1', 'current'))) }
}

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

test('a writer composes a new molecule and the page draws an outcome with it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-page-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = createTemplateStore(join(dir, 'templates'))
  const v0 = view()
  const p = page(v0)

  const template = {
    name: 'reviewer-chips', level: 'molecule', rootId: 'root', madeBy: 'model', madeAt: 4, uses: 0,
    components: [
      { id: 'root', component: 'Row', children: ['count', 'chips'] },
      { id: 'count', component: 'Count', n: { path: 'rows/0/n' }, m: { path: 'rows/0/m' } },
      { id: 'chips', component: 'Row', children: { componentId: 'chip', path: 'rows' } },
      { id: 'chip', component: 'Chip', text: { path: 'label' } },
    ],
  }
  const composed = await write(v0, { kind: 'compose', template }, { store })
  const v1 = update(p, v0, composed)
  assert.equal((await store.get('reviewer-chips')).name, 'reviewer-chips')

  const reviews = { id: 'reviews', title: 'Two reviewers passed the diff', status: 'running', shape: { template: 'reviewer-chips' }, rows: [{ id: 'r1', label: 'security', status: 'done', since: null, note: null, n: 1, m: 2 }, { id: 'r2', label: 'tests', status: 'open', since: null, note: null }], source: null, gate: null, openedAt: 5, updatedAt: 5 }
  update(p, v1, await write(v1, { kind: 'current', outcomes: [reviews], closed: [] }))

  const html = p.html()
  assert.match(html, /Two reviewers passed the diff/)
  assert.match(html, /<span class="ms-count" data-id="count" data-c="Count">1 of 2<\/span>/)
  assert.match(html, /<span class="ms-chip" data-id="chip" data-c="Chip">security<\/span><span class="ms-chip" data-id="chip" data-c="Chip">tests<\/span>/)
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

test('the template store keeps its folder private and lists the most used first', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = createTemplateStore(join(dir, 'templates'))
  const base = { level: 'molecule', rootId: 'root', madeBy: 'person', madeAt: 1, components: [{ id: 'root', component: 'Text', text: { path: 'title' } }] }
  assert.deepEqual(await store.save({ ...base, name: 'rare', uses: 1 }), { ok: true })
  assert.deepEqual(await store.save({ ...base, name: 'common', uses: 9 }), { ok: true })
  assert.deepEqual((await store.list()).map(x => x.name), ['common', 'rare'])
  assert.equal(statSync(join(dir, 'templates')).mode & 0o777, 0o700)
  assert.equal(statSync(join(dir, 'templates', 'rare.json')).mode & 0o777, 0o600)
  assert.equal(await store.get('../escape'), null)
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
