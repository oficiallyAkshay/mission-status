// The writer: its own CLI run fires no hook, bad output is refused, slow runs dropped.
// usage: node --test live/writer/writer.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWriterRun, WRITER_ENV } from './guard.mjs'
import { buildPrompt } from './prompts.mjs'
import { parseJson, runWriter } from './runner.mjs'
import { checkResult } from './validate.mjs'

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

test('a writer run past its limit is stopped and its result dropped', async () => {
  const env = { ...process.env, FAKE_CLI_SLEEP_MS: '5000', FAKE_CLI_ANSWER: '{}', MS_TEST_HOOK_LOG: '/dev/null' }
  const r = await runWriter(request('current'), { cli: { ...fakeCli, env, limitMs: 300 } })
  assert.equal(r.ok, false)
  assert.match(r.error, /ran past 300 ms/)
})

test('each writer prompt asks for its own JSON shape', () => {
  for (const kind of ['timeline', 'current']) assert.match(buildPrompt(request(kind)), new RegExp(`"kind":"${kind}"`))
  assert.throws(() => buildPrompt(request('compose')), /no prompt for writer kind compose/)
  // The rule the page follows for a column (Outcome in live/page/registry.mjs).
  assert.match(buildPrompt(request('current')), /a card of any other shape as a table with the row label first, then your columns/)
})

