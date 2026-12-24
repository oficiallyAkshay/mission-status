// The PRs tab: the session's pull requests from its tool calls, read from gh, drawn from data.
// usage: node --test live/tabs/prs/prs.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { branchesIn, EMPTY_NOTE, foldPrs, KEEP, listPrs, prRowOf, prsNote, READ_MS, readPrs, RETRY_MAX_MS, RETRY_MS, STALE_NOTE } from './prs.mjs'
import { emptyView, fold } from '../../service/view.mjs'
import { openSurface } from '../../page/glue.mjs'
import { createRuntime, toHtml } from '../../page/render.mjs'
import { createRegistry } from '../../page/registry.mjs'
import { registerCatalog } from '../../catalog/index.mjs'
import { startService } from '../../service/server.mjs'

const made = (ref, command = 'gh pr create --fill', n = 1) => ({
  v: 1, app: 'claude', session: 's', kind: 'tool.post', at: 1000 + n, cwd: null, transcript: null, source: 'PostToolUse', tool: 'Bash', ref: `t${n}`,
  input: { command }, output: { stdout: `https://github.com/${ref.replace('#', '/pull/')}\n` },
})

const GH = {
  number: 7, title: 'Add the live view', url: 'https://github.com/o/r/pull/7', state: 'OPEN', isDraft: false, mergeStateStatus: 'CLEAN',
  body: '## Summary\nAdds the live view. It shows the PRs tab.\nMore text.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  additions: 12, deletions: 3, changedFiles: 4, reviewDecision: 'REVIEW_REQUIRED', headRefName: 'live', baseRefName: 'main', createdAt: '2026-12-01T10:00:00Z', mergedAt: null,
  statusCheckRollup: [
    { name: 'gate', conclusion: 'SUCCESS', startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-01T10:02:10Z' },
    { name: 'lint', status: 'IN_PROGRESS', startedAt: '2026-12-01T10:00:05Z' },
  ],
  commits: [{ oid: 'aaaaaaa1111', messageHeadline: 'first' }, { oid: 'bbbbbbb2222', messageHeadline: 'second' }],
}

test('prs: a call that makes pull requests adds each address it names', () => {
  let v = emptyView('claude', 0)
  v = foldPrs(v, made('o/r#7'))
  v = foldPrs(v, made('o/r#9', 'git log && echo https://github.com/o/r/pull/9', 2))
  assert.deepEqual(Object.keys(v.prs), ['o/r#7'])
  v = foldPrs(v, made('o/r#8', 'gh pr create --fill', 3))
  assert.deepEqual(Object.keys(v.prs), ['o/r#8', 'o/r#7'])
  assert.equal(v.prs['o/r#7'].url, 'https://github.com/o/r/pull/7')
  // The service's own fold reaches it.
  assert.ok(fold(emptyView('claude', 0), made('o/r#5')).prs['o/r#5'])
})

test('prs: newest first, and the newest 30 kept', () => {
  let v = emptyView('claude', 0)
  for (let i = 1; i <= KEEP + 5; i++) v = foldPrs(v, made(`o/r#${i}`, 'gh pr create', i))
  const refs = Object.keys(v.prs)
  assert.equal(refs.length, KEEP)
  assert.equal(refs[0], `o/r#${KEEP + 5}`)
  assert.equal(refs.at(-1), 'o/r#6')
})

test('prs: the empty and stale notes', () => {
  const v = emptyView('claude', 0)
  assert.equal(v.notes.prs, EMPTY_NOTE)
  assert.equal(foldPrs(v, made('o/r#7')).notes.prs, null)
  assert.equal(prsNote({}, true), EMPTY_NOTE)
  assert.equal(prsNote({ a: 1 }, true), STALE_NOTE)
  assert.equal(prsNote({ a: 1 }, false), null)
})

test('prs: a gh reply becomes the card\'s row', () => {
  const r = prRowOf('o/r#7', GH, 5)
  assert.equal(r.title, 'Add the live view')
  assert.equal(r.stateWord, 'Open')
  assert.equal(r.summary, 'Adds the live view. It shows the PRs tab.')
  assert.equal(r.ci, 'running')
  assert.equal(r.ciLine, 'CI 1/2')
  assert.equal(r.checks.runningSince, Date.parse('2026-12-01T10:00:00Z'))
  assert.equal(r.facts, '+12 −3 · 4 files · Review needed')
  assert.equal(r.branchLine, 'live → main')
  assert.deepEqual(r.checkList.map(c => [c.label, c.status, c.note]), [['gate', 'done', '2m 10s'], ['lint', 'running', null]])
  assert.deepEqual(r.commits.map(c => c.label), ['bbbbbbb second', 'aaaaaaa first'])
  const done = prRowOf('o/r#7', { ...GH, statusCheckRollup: [GH.statusCheckRollup[0]], state: 'MERGED', mergedAt: '2026-12-01T11:00:00Z' }, 5)
  assert.equal(done.stateWord, 'Merged')
  assert.equal(done.ciLine, 'CI passed · 2m 10s')
  assert.equal(done.review, null)
  assert.equal(prRowOf('o/r#7', { ...GH, mergeStateStatus: 'DIRTY' }, 5).stateWord, 'Conflict')
  assert.equal(prRowOf('o/r#7', { ...GH, isDraft: true }, 5).stateWord, 'Draft')
  assert.equal(prRowOf('o/r#7', { ...GH, statusCheckRollup: [{ name: 'x', conclusion: 'FAILURE' }] }, 5).ciLine, 'CI failed')
  assert.equal(prRowOf('o/r#7', { ...GH, statusCheckRollup: [] }, 5).ciLine, 'No CI')
})

test('prs: each row is read once a minute and a failed read keeps the last', async () => {
  const calls = []
  const run = async args => { calls.push(args.join(' ')); if (args[2] === '9') throw new Error('offline'); return JSON.stringify(GH) }
  let v = emptyView('claude', 0)
  v = foldPrs(foldPrs(v, made('o/r#7')), made('o/r#9', 'gh pr create', 2))
  const first = await readPrs(v.prs, { run, now: 10_000 })
  assert.deepEqual(Object.keys(first.read), ['o/r#7'])
  assert.equal(first.failed, true)
  assert.match(calls[0], /^pr view \d --repo o\/r --json number,title/)
  const prs = { ...v.prs, ...first.read }
  calls.length = 0
  await readPrs(prs, { run, now: 10_000 + READ_MS - 1 })
  assert.deepEqual(calls, ['pr view 9 --repo o/r --json ' + calls[0].split('--json ')[1]])
  calls.length = 0
  await readPrs({ ...prs, 'o/r#7': { ...prs['o/r#7'], state: 'merged' } }, { run, now: 10_000 + 2 * READ_MS })
  assert.equal(calls.filter(c => c.startsWith('pr view 7')).length, 0)
})

test('prs: a failing gh read is retried with growing waits, and stays stale until a read works', async () => {
  let fail = true
  const calls = []
  const run = async () => { calls.push(now); if (fail) throw new Error('offline'); return JSON.stringify(GH) }
  const prs = foldPrs(emptyView('claude', 0), made('o/r#9')).prs
  const waits = new Map()
  let now = 0
  // Every 2 s tick for 20 minutes: the reads come at 0, 5, 15, 35 s ... and the wait stops growing at its cap.
  for (; now <= 1_200_000; now += 2000) assert.equal((await readPrs(prs, { run, now, waits })).failed, true)
  const gaps = calls.slice(1).map((c, i) => c - calls[i])
  assert.deepEqual(gaps.slice(0, 4), [RETRY_MS, 2 * RETRY_MS, 4 * RETRY_MS, 8 * RETRY_MS].map(g => Math.ceil(g / 2000) * 2000))
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] >= gaps[i - 1] && gaps[i] <= RETRY_MAX_MS + 2000)
  assert.ok(calls.length < 15, `${calls.length} reads in 20 minutes`)
  // A read that works clears the wait.
  fail = false
  now = calls.at(-1) + RETRY_MAX_MS
  const r = await readPrs(prs, { run, now, waits })
  assert.deepEqual([Object.keys(r.read), r.failed, waits.size], [['o/r#9'], false, 0])
})

function draw(view, tab, withCatalog) {
  const reg = createRegistry()
  if (withCatalog) registerCatalog(reg.register)
  const rt = createRuntime(reg.draws)
  for (const m of openSurface('s', tab, view)) rt.apply(m)
  return toHtml(rt.draw(`s:${tab}`))
}

test('prs: the PRs tab draws a card from the service\'s view', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-prs-'))
  const s = await startService({ dir, ports: [0, 0], gh: async () => JSON.stringify(GH), tickMs: 60_000 })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  const hook = { hook_event_name: 'PostToolUse', session_id: 'p1', tool_name: 'Bash', tool_use_id: 'u1', tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: 'https://github.com/o/r/pull/7' } }
  await fetch(`http://127.0.0.1:${s.port}/v1/hook/claude`, { method: 'POST', headers: { 'x-ms-token': s.token }, body: JSON.stringify(hook) })
  // A page opens on the session: only a watched session is read from gh.
  for (let i = 0; i < 100 && !s.sessions.get('p1')?.view.prs['o/r#7']; i++) await new Promise(r => setTimeout(r, 10))
  const page = await fetch(`http://127.0.0.1:${s.port}/v1/stream/p1`, { headers: { 'x-ms-token': s.token } })
  t.after(() => page.body.cancel())
  let view
  for (let i = 0; i < 100 && !(view = s.sessions.get('p1')?.view)?.prs['o/r#7']?.readAt; i++) await new Promise(r => setTimeout(r, 10))
  for (const withCatalog of [false, true]) {
    const html = draw(view, 'prs', withCatalog)
    assert.ok(html.includes('<a class="ms-text ms-text-ref" href="https://github.com/o/r/pull/7" target="_blank"'), `${withCatalog ? 'catalog' : 'page'} drawing lacks the number's link`)
    for (const want of ['Add the live view', 'o/r#7', 'CI 1/2', '+12 −3 · 4 files · Review needed', 'live → main', 'gate', 'bbbbbbb second', 'Open']) assert.ok(html.includes(want), `${withCatalog ? 'catalog' : 'page'} drawing lacks ${want}`)
  }
  assert.ok(draw(emptyView('claude', 0), 'prs', false).includes(EMPTY_NOTE))
})

test('prs: a card stacks its parts, and a pull request with no running check shows no timer', () => {
  // The title, summary, facts and branch are Text parts of a plain Card: each on its own line, not run together.
  const css = readFileSync(new URL('../../page/shell.css', import.meta.url), 'utf8')
  assert.match(css, /div\.ms-card\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column/)
  const merged = { ...GH, state: 'MERGED', mergedAt: '2026-12-01T11:00:00Z', statusCheckRollup: [{ name: 'gate', conclusion: 'SUCCESS', startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-01T10:02:10Z' }] }
  const view = { ...emptyView('claude', 0), prs: { 'o/r#7': prRowOf('o/r#7', merged, 1000) } }
  for (const withCatalog of [false, true]) {
    const html = draw(view, 'prs', withCatalog)
    assert.ok(html.includes('Add the live view'))
    assert.doesNotMatch(html, /not started|ms-timer/, `${withCatalog ? 'catalog' : 'page'} drawing shows a timer`)
  }
})

test('prs: a pull request found on a branch the session pushed joins the tab', async t => {
  assert.deepEqual(branchesIn('git push -u origin feat/a && git checkout -b b2 ; gh pr create --head c3 --fill'), ['feat/a', 'b2', 'c3'])
  assert.deepEqual(branchesIn('git log origin/main'), [])
  assert.deepEqual(branchesIn('git push origin HEAD'), [])
  const push = { ...made('o/r#1', 'git push -u origin feat/a'), output: { stdout: 'To github.com:o/r.git' } }
  const v = foldPrs(emptyView('claude', 0), push)
  assert.deepEqual([v.prBranches, Object.keys(v.prs)], [['feat/a'], []])
  const list = JSON.stringify([
    { number: 4, url: 'https://github.com/o/r/pull/4', headRefName: 'feat/a' },
    { number: 5, url: 'https://github.com/o/r/pull/5', headRefName: 'someone-else' },
    { number: 6, url: 'https://github.com/o/r/pull/6', headRefName: 'here' },
  ])
  const calls = []
  assert.deepEqual(await listPrs(['feat/a', 'here'], { run: async args => { calls.push(args.join(' ')); return list } }), ['o/r#4', 'o/r#6'])
  assert.match(calls[0], /^pr list --author @me --state all --limit 30 --json number,url,headRefName$/)
  assert.deepEqual(await listPrs([], { run: async () => { throw new Error('not called') } }), [])
  // The service lists in the session's folder, with its current branch, and the list adds the cards gh then reads.
  const dir = mkdtempSync(join(tmpdir(), 'ms-prs-'))
  const ghCalls = []
  const gh = async (args, opts) => { ghCalls.push([args[1], opts?.cwd ?? null]); return args[1] === 'list' ? list : JSON.stringify(GH) }
  const s = await startService({ dir, ports: [0, 0], gh, branch: async () => 'here', tickMs: 60_000 })
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true }) })
  const hook = { hook_event_name: 'PostToolUse', session_id: 'p2', cwd: dir, tool_name: 'Bash', tool_use_id: 'u1', tool_input: { command: 'git push -u origin feat/a' }, tool_response: { stdout: '' } }
  await fetch(`http://127.0.0.1:${s.port}/v1/hook/claude`, { method: 'POST', headers: { 'x-ms-token': s.token }, body: JSON.stringify(hook) })
  for (let i = 0; i < 100 && !s.sessions.get('p2'); i++) await new Promise(r => setTimeout(r, 10))
  const page = await fetch(`http://127.0.0.1:${s.port}/v1/stream/p2`, { headers: { 'x-ms-token': s.token } })
  t.after(() => page.body.cancel())
  s.tick()
  let view
  for (let i = 0; i < 200 && !(view = s.sessions.get('p2')?.view)?.prs['o/r#4']?.readAt; i++) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(Object.keys(view.prs).sort(), ['o/r#4', 'o/r#6'])
  assert.ok(ghCalls.some(([sub, cwd]) => sub === 'list' && cwd === dir))
  // The list runs at most once a minute.
  s.tick()
  await new Promise(r => setTimeout(r, 50))
  assert.equal(ghCalls.filter(([sub]) => sub === 'list').length, 1)
})
