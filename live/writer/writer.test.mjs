// The writer: its own CLI run fires no hook, bad output is refused, compose results are saved, slow runs dropped.
// usage: node --test live/writer/writer.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDecider } from './decider.mjs'
import { isWriterRun, WRITER_ENV } from './guard.mjs'
import { buildPrompt } from './prompts.mjs'
import { parseJson, runWriter } from './runner.mjs'
import { checkResult } from './validate.mjs'
import { createTemplateStore } from '../page/templates.mjs'

const FAKE_CLI = fileURLToPath(new URL('./fixtures/fake-cli.mjs', import.meta.url))
const fakeCli = { command: [process.execPath, FAKE_CLI] }

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ms-writer-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const view = () => ({
  session: { app: 'claude', title: null, goalLine: 'Ship the table', startedAt: 1, turnOpen: true, waitingOn: null, lastEventAt: 2 },
  outcomes: {}, closed: [], timeline: [], prs: {}, watches: {}, runbooks: {}, templates: {},
})
const request = (kind, v = view()) => ({ kind, session: 's1', app: 'claude', events: [{ v: 1, app: 'claude', session: 's1', kind: 'turn.end', at: 3, cwd: null, transcript: null, source: 'Stop' }], view: v, transcriptTail: null })
const outcome = (over = {}) => ({ id: 'o1', title: 'CI runs green', status: 'running', shape: 'LiveTable', columns: [{ id: 'job', label: 'Job' }], rows: [{ id: 'r1', label: 'lint', status: 'done', since: null, note: null, cells: { job: 'lint' } }], source: null, gate: null, openedAt: 1, updatedAt: 2, ...over })

test("the writer's own CLI run fires no hook", async t => {
  const log = join(scratch(t), 'hook.log')
  const answer = JSON.stringify({ kind: 'current', outcomes: [outcome()], closed: [] })
  const env = { ...process.env, MS_TEST_HOOK_LOG: log, FAKE_CLI_ANSWER: answer }
  delete env[WRITER_ENV]

  // The same CLI started by hand fires its hook, so the check below can see a hook fire.
  const direct = spawnSync(process.execPath, [FAKE_CLI], { env, input: 'x' })
  assert.equal(direct.status, 0)
  assert.equal(readFileSync(log, 'utf8'), 'fired\n')
  rmSync(log)

  const r = await runWriter(request('current'), { cli: { ...fakeCli, env } })
  assert.equal(r.ok, true, r.error)
  assert.equal(existsSync(log), false, 'a hook fired inside the writer run')
})

test('the guard reads only the value 1', () => {
  assert.equal(isWriterRun({ [WRITER_ENV]: '1' }), true)
  assert.equal(isWriterRun({}), false)
  assert.equal(isWriterRun({ [WRITER_ENV]: '0' }), false)
})

test('bad writer output is refused, so the last good view stays', async () => {
  const bad = [
    ['not json at all', 'no JSON object'],
    [JSON.stringify({ kind: 'current', outcomes: [outcome({ status: 'great' })], closed: [] }), 'unknown status'],
    [JSON.stringify({ kind: 'current', outcomes: [outcome({ shape: 'Carousel' })], closed: [] }), 'shape must be'],
    [JSON.stringify({ kind: 'timeline', append: [] }), 'kind must be current'],
  ]
  for (const [text, msg] of bad) {
    const r = await runWriter(request('current'), { run: async () => ({ ok: true, text }) })
    assert.equal(r.ok, false)
    assert.match(r.error, new RegExp(msg))
  }
})

test('a fenced answer parses, and a timeline entry needs a known verb', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 })
  const entry = { id: 'e1', verb: 'Build', title: 'Built the page', at: 1, tally: null, items: [] }
  assert.equal(checkResult({ kind: 'timeline', append: [entry] }, 'timeline').ok, true)
  assert.match(checkResult({ kind: 'timeline', append: [{ ...entry, verb: 'Dance' }] }, 'timeline').error, /unknown verb/)
})

const chipTemplate = (over = {}) => ({
  name: 'owner-chips', level: 'molecule', rootId: 'root', madeBy: 'model', madeAt: 1, uses: 0,
  components: [
    { id: 'root', component: 'Row', children: { componentId: 'chip', path: 'rows' } },
    { id: 'chip', component: 'Chip', text: { path: 'label' } },
  ],
  ...over,
})

test('a composed template is checked and saved; a refused one writes nothing', async t => {
  const store = createTemplateStore(join(scratch(t), 'templates'))
  const ok = await runWriter(request('compose'), { store, run: async () => ({ ok: true, text: JSON.stringify({ kind: 'compose', template: chipTemplate() }) }) })
  assert.equal(ok.ok, true, ok.error)
  assert.equal((await store.get('owner-chips')).rootId, 'root')

  const refused = [
    [chipTemplate({ name: 'marquee', components: [{ id: 'root', component: 'Marquee' }] }), 'not in the catalog'],
    [chipTemplate({ name: 'loop', components: [{ id: 'root', component: 'Row', children: ['root'] }] }), 'contains itself'],
    [chipTemplate({ name: 'absolute', components: [{ id: 'root', component: 'Text', text: { path: '/session/title' } }] }), 'relative paths only'],
    [chipTemplate({ name: 'orphan', components: [...chipTemplate().components, { id: 'x', component: 'Text' }] }), 'not reached'],
    [chipTemplate({ name: 'Bad Name' }), 'name must be'],
  ]
  for (const [template, msg] of refused) {
    const r = await runWriter(request('compose'), { store, run: async () => ({ ok: true, text: JSON.stringify({ kind: 'compose', template }) }) })
    assert.equal(r.ok, false)
    assert.match(r.error, new RegExp(msg))
  }
  assert.deepEqual((await store.list()).map(x => x.name), ['owner-chips'])
})

test('a writer run past its limit is stopped and its result dropped', async () => {
  const env = { ...process.env, FAKE_CLI_SLEEP_MS: '5000', FAKE_CLI_ANSWER: '{}', MS_TEST_HOOK_LOG: '/dev/null' }
  const r = await runWriter(request('current'), { cli: { ...fakeCli, env, limitMs: 300 } })
  assert.equal(r.ok, false)
  assert.match(r.error, /ran past 300 ms/)
})

test('each writer prompt asks for its own JSON shape and lists the catalog for compose', () => {
  for (const kind of ['timeline', 'current', 'compose', 'summary']) assert.match(buildPrompt(request(kind)), new RegExp(`"kind":"${kind}"`))
  assert.match(buildPrompt(request('compose')), /organisms StageCard, LiveTable/)
})

test('the decider returns only one of the options it was given', async () => {
  const answer = text => async () => ({ ok: true, text })
  assert.deepEqual(await createDecider({ run: answer('{"pick":"fold","confidence":0.8}') }).choose('q', ['expand', 'fold'], ''), { pick: 'fold', confidence: 0.8 })
  assert.equal(await createDecider({ run: answer('{"pick":"spin","confidence":1}') }).choose('q', ['expand', 'fold'], ''), null)
  assert.equal(await createDecider({ run: async () => ({ ok: false, error: 'x' }) }).choose('q', ['a', 'b'], ''), null)
  assert.deepEqual(await createDecider({ run: () => assert.fail('no model call for one option') }).choose('q', ['only'], ''), { pick: 'only', confidence: 1 })
})
