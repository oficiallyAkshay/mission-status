// The catalog holds all 20 components of "mission-status/v1", each with a schema and a drawing, and the gallery draws
// every one from fixture data in light and in dark. usage: node --test live/catalog/catalog.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ATOMS, BASIC, MOLECULES, ORGANISMS } from '../protocol/catalog.ts'
import { createRegistry } from '../page/registry.mjs'
import { checkTemplate } from '../writer/validate.mjs'
import { BASIC_ENTRIES, COMPONENTS, componentCheck, registerCatalog } from './index.mjs'
import { fixtures } from './fixtures.mjs'
import { drawFixture, galleryHtml } from './gallery.mjs'

const NOW = Date.UTC(2026, 11, 8, 12)
const LEVELS = { atom: ATOMS, molecule: MOLECULES, organism: ORGANISMS }

test('the catalog has the 20 components of the protocol, each with its level, purpose, schema and drawing', () => {
  assert.equal(COMPONENTS.length, 20)
  for (const [level, names] of Object.entries(LEVELS)) {
    assert.deepEqual(COMPONENTS.filter(e => e.level === level).map(e => e.name), [...names])
  }
  for (const e of COMPONENTS) {
    assert.ok(e.purpose.length > 10 && e.purpose.length < 140, `${e.name}: purpose`)
    assert.equal(typeof e.schema, 'function', `${e.name}: schema`)
    assert.equal(typeof e.draw, 'function', `${e.name}: draw`)
  }
  assert.deepEqual(BASIC_ENTRIES.map(e => e.name), [...BASIC])
  assert.ok(BASIC_ENTRIES.every(e => typeof e.draw === 'function' && e.purpose), 'every basic component is re-exported with a drawing')
})

test('registerCatalog puts every catalog drawing in the page registry in place of its fallback', () => {
  const registry = createRegistry()
  const fallback = { ...registry.draws }
  registerCatalog(registry.register)
  for (const e of COMPONENTS) {
    assert.equal(registry.draws[e.name], e.draw)
    assert.notEqual(registry.draws[e.name], fallback[e.name], `${e.name} still draws the fallback`)
  }
})

test('every fixture component passes its schema', () => {
  const all = fixtures(NOW)
  assert.deepEqual(Object.keys(all).sort(), COMPONENTS.map(e => e.name).sort())
  for (const [name, f] of Object.entries(all)) {
    for (const c of f.components) assert.equal(componentCheck(c), null, `${name}/${c.id}`)
  }
})

test('a schema refuses a wrong prop and the writer check refuses a template that holds it', () => {
  assert.match(componentCheck({ id: 'a', component: 'StatusIcon', status: 'green' }), /status must be one of/)
  assert.match(componentCheck({ id: 'a', component: 'Count', n: '3' }), /n must be a number/)
  assert.match(componentCheck({ id: 'a', component: 'Chip', text: 'x', colour: 'red' }), /unknown prop colour/)
  assert.match(componentCheck({ id: 'a', component: 'Checklist', rows: [{ label: 'x', status: 'done', extra: 1 }] }), /unknown field extra/)
  assert.match(componentCheck({ id: 'a', component: 'Banner' }), /not in the catalog/)
  assert.equal(componentCheck({ id: 'a', component: 'LiveTable', rows: { path: 'rows' }, columns: { path: 'columns' } }), null, 'a binding passes')
  const template = s => ({ name: 'ci-row', level: 'molecule', rootId: 'r', madeBy: 'model', madeAt: 1, uses: 0, components: [{ id: 'r', component: 'StatusIcon', status: s }] })
  assert.doesNotThrow(() => checkTemplate(template('done'), componentCheck))
  assert.throws(() => checkTemplate(template('green'), componentCheck), /template: r: status must be one of/)
})

test('the gallery draws all 20 components from their fixtures in light and in dark', () => {
  const html = galleryHtml(NOW)
  const themes = html.split('<section class="g-theme"').slice(1)
  assert.deepEqual(themes.map(t => t.match(/data-theme="(\w+)"/)[1]), ['light', 'dark'])
  for (const t of themes) {
    for (const e of COMPONENTS) {
      const start = t.indexOf(`data-component="${e.name}"`)
      assert.ok(start > 0, `${e.name} is missing`)
      const figure = t.slice(start, t.indexOf('</figure>', start))
      assert.match(figure, new RegExp(`data-c="${e.name}"`), `${e.name} is not drawn`)
    }
  }
})

test('the drawings show their fixture data', () => {
  const html = name => drawFixture(name, NOW)
  assert.match(html('LiveTable'), /<th scope="col" data-col="p50">p50<\/th>[\s\S]*4m 10s/)
  assert.match(html('Timer'), /data-since="\d+"[\s\S]*>1h 2m</)
  assert.match(html('Count'), />9 of 14 files</)
  assert.match(html('Sparkline'), /aria-label="p95 ms: last 150, lowest 150, highest 310"/)
  assert.match(html('CellGrid'), /aria-label="running"/)
  assert.match(html('HypothesisRow'), />ruled out</)
  assert.match(html('DecisionRow'), /ms-call">No: the page draws with no packages</)
  assert.match(html('CheckRow'), /ms-fail">SC2086/)
  assert.match(html('TimelineEntry'), /<details><summary[\s\S]*Investigate[\s\S]*seed data/)
  assert.match(html('StageCard'), /Gate: every merged change has one line[\s\S]*data-c="Checklist"/)
  assert.match(html('ReviewWaves'), />1 of 3 findings</)
  assert.match(html('SeriesStepper'), /aria-current="step"[\s\S]*Integrate/)
  assert.match(html('Chart'), /width:100%[\s\S]*>7.5</)
  assert.match(html('PRCard'), />5 of 7 checks<[\s\S]*\+48/)
  assert.match(html('Checklist') + html('Hypotheses') + html('DecisionRows'), /Open the pull request[\s\S]*A full disk[\s\S]*Name for the new plugin/)
})
