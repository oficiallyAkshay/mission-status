// The pane's rules that the live view and the site keep a hand-made copy of: each copy must say the same as the pane.
// A rule the pane exports from model.ts is compared by value; a rule in a pane file that imports the engine is read
// from its source text. usage: node --test tests/parity.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as pane from '../plugins/mission-status/hooks/model.ts'
import * as current from '../live/tabs/current/current.mjs'
import * as prs from '../live/tabs/prs/prs.mjs'
import * as watches from '../live/tabs/watches/watches.mjs'
import { UPDATED_SHOWN_MS } from '../live/port/update.mjs'

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
// The text after `name =` up to the end of its line, from a pane file.
const declared = (path, name) => {
  const m = new RegExp(`\\b${name}(?::[^=]*)? = (.+)$`, 'm').exec(source(path))
  assert.ok(m, `${path} declares ${name}`)
  return m[1].trim()
}

// The site's demo stage lists, by template key.
const siteStages = () => Object.fromEntries([...source('site/site.js').matchAll(/key: '([^']+)'[^\n]*\n\s*stages: \[([^\]]*)\]/g)]
  .map(([, key, list]) => [key, [...list.matchAll(/'([^']*)'/g)].map(x => x[1])]))

const NAMES = ['Read the plan', '  Build: the schema!  ', 'テストを書く', 'Проверить сборку', '', '★']

const RULES = [
  ['the update tool name', () => {
    assert.equal(current.PANE_UPDATE_TOOL, pane.UPDATE_TOOL)
    assert.equal(watches.PANE_UPDATE_TOOL, pane.UPDATE_TOOL)
  }],
  ['the stage templates', () => {
    assert.deepEqual(current.STAGE_TEMPLATES, pane.TEMPLATES)
    const site = siteStages()
    assert.ok(Object.keys(site).length >= 5, 'the site shows the templates')
    for (const [key, stages] of Object.entries(site)) assert.deepEqual(stages, pane.TEMPLATES[key], `site template ${key}`)
  }],
  ['the calls that make pull requests', () => assert.equal(prs.PR_MAKERS.source, pane.PR_MAKERS.source)],
  ['the newest 30 pull requests kept', () => {
    const refs = Array.from({ length: 40 }, (_, i) => `o/r#${i}`)
    assert.equal(pane.unionRefs([], refs).length, prs.KEEP)
  }],
  ['the check words', () => {
    assert.deepEqual(prs.RUNNING, pane.CI_RUNNING)
    assert.deepEqual(prs.FAILING, pane.CI_FAILING)
  }],
  ['the id of a name', () => assert.deepEqual(NAMES.map(current.idOf), NAMES.map(pane.idOf))],
  ['the item states', () => assert.deepEqual(current.ITEM_STATES, [...pane.ITEM_STATES])],
  ['the ended watches kept', () => assert.equal(String(watches.ENDED_KEEP), declared('plugins/mission-status/hooks/watches.ts', 'ENDED_KEEP'))],
  ['the watch output-line protocol', () => assert.equal(String(watches.LINE), declared('plugins/mission-status/hooks/watches.ts', 'LINE'))],
  ['the watch shapes', () => assert.equal(JSON.stringify(watches.SHAPES).replaceAll('"', "'").replaceAll(',', ', '), declared('plugins/mission-status/hooks/watches.ts', 'SHAPES'))],
  ['how long "Updated to" shows', () => assert.equal(UPDATED_SHOWN_MS, Number(declared('plugins/mission-status/hooks/update-line.tsx', 'UPDATED_SHOWN_MS').replaceAll('_', '')))],
]

test('parity: each rule copied from the pane says the same in the live view and the site', () => {
  const differ = []
  for (const [name, check] of RULES) {
    try { check() } catch (e) { differ.push(`${name}: ${e.message.split('\n')[0]}`) }
  }
  assert.deepEqual(differ, [])
})

test('parity: two non-Latin names get different ids, in the pane and in the live view', () => {
  for (const idOf of [pane.idOf, current.idOf]) assert.notEqual(idOf('テストを書く'), idOf('Проверить сборку'))
})
