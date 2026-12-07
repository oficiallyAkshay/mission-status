import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import type { Helper, ItemCi, Job, Live, LiveRuns, Panel, PrRecord, Summary } from '../types'
import { nowOf } from './store'
import { byteLength } from './model'
import { mergePanels } from './panels'
import { applyOutput, isWatchJob } from './watches'

// The stored values this file reads and writes, declared here by plugin and key (the same storage as store.ts).
const live = atom({ plugin: 'mission-status', key: 'live' } as const, null as Live | null, { shape: 'live' })
// Background jobs (watches): the poll reads each job's new output for HIT, VALUE and other lines, and an ended job's
// last output once.
const jobs = atom({ plugin: 'mission-status', key: 'jobs' } as const, [] as Job[])
// The Dashboard tab's panels: a job's PANEL: lines change them.
const panelsAtom = atom({ plugin: 'mission-status', key: 'panels' } as const, [] as Panel[])
const nowAtom = atom({ plugin: 'mission-status', key: 'now' } as const, 0)

// Each pull request is read at most once a minute, whether the pane shows or not; a merged or closed one is not read
// again. A rate-limited reply stops every GitHub read for a while:
// 60 s after one, 120 s after two, and so on, up to 10 minutes.
export const PR_MS = 60_000
// A pull request whose CI runs is read this often, so its card shows the CI live.
export const CI_MS = 15_000
export const GH_MAX_MS = 10 * 60_000
// The pane counts as open when it was drawn within this long.
export const PANE_OPEN_MS = 30_000

// A session with no open turn and nothing seen for this long, and no CI running, is idle: its tick reads no GitHub. The next turn's tick reads again.
export const IDLE_MS = 10 * 60_000

// The backoff keeps its own 30 s base: one rate-limited reply waits 60 s, then 120 s, never more than 10 minutes.
const BACKOFF_BASE_MS = 30_000
export const backoffMs = (failures: number) => Math.min(GH_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(1, failures))

// git runs in any folder the session opens: a repository's own config must not start a program (fsmonitor, an
// external diff or a text conversion), and a read takes no optional lock.
const SAFE_GIT: Record<string, string> = {
  GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_COUNT: '3',
  GIT_CONFIG_KEY_0: 'core.fsmonitor',
  GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'diff.external',
  GIT_CONFIG_VALUE_1: '',
  GIT_CONFIG_KEY_2: 'core.hooksPath',
  GIT_CONFIG_VALUE_2: '/dev/null',
}

// The folder the PR reads run in: the repository the agent named for the work, else the session's own folder.
let repoDir: string | null = null
const prRefsAtom = atom({ plugin: 'mission-status', key: 'prRefs' } as const, [] as string[])
// The branches this session's own tool inputs name (git push, git checkout -b and the like); register.tsx keeps them.
const prBranchesAtom = atom({ plugin: 'mission-status', key: 'prBranches' } as const, [] as string[])
const summaryAtom = atom({ plugin: 'mission-status', key: 'summary' } as const, null as Summary, { shape: 'summary' })
// A headless run (claude -p, an SDK host, a helper job): no person sees a pane (metrics.tsx writes it at session start).
const headless = atom({ plugin: 'mission-status', key: 'headless' } as const, false as boolean)
const turnOpenAtom = atom({ plugin: 'mission-status', key: 'turnOpen' } as const, false as boolean)
const seenAtAtom = atom({ plugin: 'mission-status', key: 'seenAt' } as const, 0)

// The first PR pass since this module loaded: a session that has seen nothing counts its idle window from it.
let loadedAt = 0
// Idle: no turn is open, nothing was seen within IDLE_MS (or since the module loaded, when nothing was seen), and no
// pull request's CI and no run on main runs.
async function idleAt($: EngineInterface, t: number): Promise<boolean> {
  if ((await read($, turnOpenAtom).catch(() => true)) !== false) return false
  const seen = (await read($, seenAtAtom).catch(() => 0)) ?? 0
  if (t - (seen || loadedAt) <= IDLE_MS) return false
  const l = await read($, live).catch(() => null)
  return l?.runs?.running !== true && !Object.values(l?.prRecords ?? {}).some(r => r.ci === 'running' && !prFinal(r))
}

// One command; null when it exits with an error, 'missing' when it cannot start.
async function runText($: EngineInterface, argv: string[], timeoutMs = 10_000): Promise<string | null | 'missing'> {
  try {
    const r = await $.process.run(argv, { timeoutMs, env: argv[0] === 'git' ? SAFE_GIT : {}, ...(repoDir === null ? {} : { cwd: repoDir }) })
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return 'missing'
  }
}

// One gh command: its output, or why it failed. limited: GitHub refused for its rate limit.
async function runGh($: EngineInterface, argv: string[]): Promise<{ out: string } | { fail: 'limited' | 'missing' | 'failed' }> {
  try {
    const r = await $.process.run(argv, { timeoutMs: 20_000, ...(repoDir === null ? {} : { cwd: repoDir }) })
    if (r.exitCode === 0) return { out: r.stdout.trim() }
    return { fail: /rate limit|HTTP 429/i.test(`${r.stderr}\n${r.stdout}`) ? 'limited' : 'failed' }
  } catch {
    // The GitHub CLI cannot start: it is not installed.
    return { fail: 'missing' }
  }
}

// The person started Mission status: the pane's state is there.
async function isStarted($: EngineInterface): Promise<boolean> {
  return (await read($, summaryAtom).catch(() => null)) !== null
}

// The folder the agent named for the work, from the stored summary.
async function syncRepo($: EngineInterface): Promise<Summary> {
  const sum = await read($, summaryAtom).catch(() => null)
  const named = (sum as { repo?: string | null } | null)?.repo ?? null
  // A new folder has its own pull requests: its list is read at once.
  if (named !== repoDir) {
    repoDir = named
    slugRead = false
    mainBranch = null
    listAt = 0
  }
  return sum
}

// The CI of a pull request no item names any more is dropped.
export const ciNamed = (ci: Record<string, ItemCi>, refs: string[]): Record<string, ItemCi> => Object.fromEntries(Object.entries(ci).filter(([ref]) => refs.includes(ref)))

// The one read of a pull request: every field the item chip, the PRs tab and the Deploy count use.
const PR_FIELDS = 'number,title,url,state,isDraft,mergeStateStatus,statusCheckRollup,mergedAt,headRefName,body,commits,additions,deletions,changedFiles,reviewDecision,baseRefName,createdAt'

// A number or a time from a gh reply; null when gh gave none (GitHub writes 0001-01-01 for a time not set).
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const when = (v: unknown): number | null => {
  const t = typeof v === 'string' && !v.startsWith('0001') ? Date.parse(v) : NaN
  return Number.isFinite(t) ? t : null
}

// One pull request's record from its gh reply: merged, closed, a conflict, a draft, or open.
export function prRecordOf(ref: string, o: Record<string, unknown>, at: number): PrRecord {
  const state = String(o.state ?? '').toUpperCase()
  const merged = typeof o.mergedAt === 'string' ? Date.parse(o.mergedAt) : NaN
  const c = ciOf(Array.isArray(o.statusCheckRollup) ? (o.statusCheckRollup as Record<string, unknown>[]) : [])
  return {
    ref,
    number: Number(o.number ?? ref.split('#').pop() ?? 0),
    title: String(o.title ?? ''),
    url: String(o.url ?? ''),
    state: state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : String(o.mergeStateStatus ?? '').toUpperCase() === 'DIRTY' ? 'conflict' : o.isDraft === true ? 'draft' : 'open',
    ci: c.state,
    ciStart: c.start,
    ciEnd: c.end,
    branch: typeof o.headRefName === 'string' ? o.headRefName : null,
    mergedAt: Number.isFinite(merged) ? merged : null,
    at,
    summary: summaryOf(typeof o.body === 'string' ? o.body : ''),
    // The key of the title and description the generated summary is made from: a new key means a new summary. The
    // prompt's version is in the key, so a new prompt writes each summary again once.
    summaryKey: keyOf(`${SUMMARY_V}\n${String(o.title ?? '')}\n${typeof o.body === 'string' ? o.body : ''}`),
    v: REC_V,
    additions: num(o.additions),
    deletions: num(o.deletions),
    files: num(o.changedFiles),
    review: o.reviewDecision === 'APPROVED' ? 'approved' : o.reviewDecision === 'CHANGES_REQUESTED' ? 'changes' : o.reviewDecision === 'REVIEW_REQUIRED' ? 'required' : null,
    base: typeof o.baseRefName === 'string' ? o.baseRefName : null,
    openedAt: when(o.createdAt),
    // The newest 10 commits, newest first, and each check by name with its state, for the card's tabs.
    commits: (Array.isArray(o.commits) ? (o.commits as Record<string, unknown>[]) : [])
      .map(x => ({ sha: String(x.oid ?? '').slice(0, 7), title: String(x.messageHeadline ?? ''), at: when(x.committedDate) }))
      .reverse()
      .slice(0, 10),
    checks: (Array.isArray(o.statusCheckRollup) ? (o.statusCheckRollup as Record<string, unknown>[]) : []).map(x => ({
      name: String(x.name ?? x.context ?? 'check'),
      state: ciOf([x]).state,
      // How long the check ran, once it ended.
      since: when(x.startedAt),
      ms: when(x.startedAt) !== null && when(x.completedAt) !== null ? Math.max(0, (when(x.completedAt) as number) - (when(x.startedAt) as number)) : null,
    })),
  }
}

// A short key of a text, so a summary is made again only when the title or the description changes.
export function keyOf(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

// The summary until Haiku's is ready, and where the marker is off: the description's first two sentences, as plain
// text. A sentence ends at . ! or ? followed by a space and a capital letter or the end, so "0.12.0" or "machine.ts"
// never cut one. Headings, lists, links, code and the attribution line go.
// The summary prompt's version: 2 asks for one short sentence.
const SUMMARY_V = 2
export function summaryOf(body: string): string {
  const text = body
    .split('\n')
    .filter(l => !/^\s*(#|```|\||>|🤖|Co-Authored-By)/i.test(l) && !/Generated with \[?Claude Code/i.test(l))
    .map(l => l.replace(/^\s*([-*+]|\d+\.)\s+/, ''))
    .join(' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const sentences = text.match(/.+?[.!?](?=\s+[A-Z(“"]|\s*$)/g) ?? (text === '' ? [] : [text])
  const two = sentences.slice(0, 2).join('').trim()
  return two.length > 280 ? `${two.slice(0, 279)}…` : two
}
// What the item chip shows of a record.
export const itemCiOf = (r: PrRecord): ItemCi => ({ state: r.ci, start: r.ciStart ?? null, end: r.ciEnd ?? null, mergedAt: r.mergedAt, pr: r.state, url: r.url === '' ? null : r.url })
// A merged or closed pull request does not change again: it is not read again.
// The record's shape version: a record from an older version is read once more, even when merged or closed, so it gains
// the fields added since (summary, commits, checks).
// 3: the card's facts (lines, files, review, base, opened time, commit times, check times).
export const REC_V = 3
export const prFinal = (r: PrRecord | undefined) => r !== undefined && (r.v ?? 0) >= REC_V && (r.state === 'merged' || r.state === 'closed' || r.mergedAt !== null)

// The CI of one pull request: running while any check runs, else failing or passing, with the first start and the
// last finish of its checks.
export function ciOf(rollup: Record<string, unknown>[]): ItemCi {
  if (rollup.length === 0) return { state: 'none', start: null, end: null }
  const word = (c: Record<string, unknown>) => String(c.conclusion ?? c.state ?? c.status ?? '').toUpperCase()
  const time = (v: unknown) => (typeof v === 'string' && !v.startsWith('0001') ? Date.parse(v) : NaN)
  const starts = rollup.map(c => time(c.startedAt)).filter(Number.isFinite)
  const ends = rollup.map(c => time(c.completedAt)).filter(Number.isFinite)
  const running = rollup.some(c => ['', 'PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED'].includes(word(c)))
  const failing = rollup.some(c => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED'].includes(word(c)))
  return {
    state: running ? 'running' : failing ? 'failing' : 'passing',
    start: starts.length > 0 ? Math.min(...starts) : null,
    end: running || ends.length === 0 ? null : Math.max(...ends),
  }
}

// owner/name of the work's repository, from its origin remote (no gh call); null when it is not on GitHub.
let slugOf: string | null = null
let slugRead = false
async function repoSlug($: EngineInterface): Promise<string | null> {
  if (slugRead) return slugOf
  const url = await runText($, ['git', 'remote', 'get-url', 'origin'])
  slugRead = true
  slugOf = (typeof url === 'string' ? /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url) : null)?.[1] ?? null
  return slugOf
}

// The PR reads' own timing: the last try of each pull request, the last list, and the rate-limit backoff.
const tried = new Map<string, number>()
let listAt = 0
let holdUntil = 0
let limits = 0
let prBusy = false
let prAgain = false
// The next time a PR read or the list falls due; a tick before it reads nothing.
let prNextAt = 0

// The pull requests this session made, from its own tool inputs: gh pr list in the session's repository, kept only
// when the head branch is the current branch or one the session's inputs named. read: GitHub answered the list.
async function listMine($: EngineInterface): Promise<{ refs: string[]; fail?: 'limited' | 'missing' | 'failed'; read?: true }> {
  const current = await runText($, ['git', 'branch', '--show-current'])
  const branches = new Set([...(await read($, prBranchesAtom).catch(() => [] as string[])), ...(typeof current === 'string' && current !== '' ? [current] : [])])
  if (branches.size === 0) return { refs: [] }
  const got = await runGh($, ['gh', 'pr', 'list', '--author', '@me', '--state', 'all', '--limit', '30', '--json', 'number,url,headRefName'])
  if ('fail' in got) return { refs: [], fail: got.fail }
  try {
    const list = JSON.parse(got.out) as { url?: unknown; headRefName?: unknown }[]
    return {
      refs: list
        .filter(p => typeof p.headRefName === 'string' && branches.has(p.headRefName))
        .map(p => /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(String(p.url ?? '')))
        .filter((m): m is RegExpExecArray => m !== null)
        .map(m => `${m[1]}#${m[2]}`),
      read: true,
    }
  } catch {
    return { refs: [] }
  }
}

// The default branch of the work's repository, read once for each folder.
let mainBranch: string | null = null

// The workflow runs that count: on the default branch, or a Pages deploy on any branch, created since the pane started.
// A pull request's run carries the head branch's name (a fork's may be main), so it never counts.
const RUN_FIELDS = 'databaseId,workflowDatabaseId,workflowName,status,conclusion,createdAt,url,headBranch,event'
const FAILED_RUN = ['failure', 'timed_out', 'startup_failure']
// Merges one gh run list reply (newest first) into the kept runs. A cancelled or skipped run says nothing, so the run
// before it stays; a run started again keeps its id and time, so its new result replaces the old one.
export function mergeRuns(old: LiveRuns, rows: Record<string, unknown>[], main: string): LiveRuns {
  const counted = rows.filter(
    r => !String(r.event ?? '').startsWith('pull_request') && (r.headBranch === main || /\bpages\b/i.test(String(r.workflowName ?? ''))) && (when(r.createdAt) ?? 0) > old.from,
  )
  const list = new Map(old.list.map(r => [r.workflow, r]))
  for (const r of [...counted].reverse()) {
    const failed = FAILED_RUN.includes(String(r.conclusion))
    if (r.status !== 'completed' || (!failed && r.conclusion !== 'success')) continue
    const run = { workflow: Number(r.workflowDatabaseId), id: Number(r.databaseId), name: String(r.workflowName ?? ''), url: String(r.url ?? ''), at: when(r.createdAt) ?? 0, failed }
    if (run.at >= (list.get(run.workflow)?.at ?? 0)) list.set(run.workflow, run)
  }
  return { ...old, running: counted.some(r => ['queued', 'in_progress', 'pending', 'requested'].includes(String(r.status))), list: [...list.values()] }
}

// One read of the runs; a failed one keeps the last known runs. A folder with no GitHub origin is not read.
async function readRuns($: EngineInterface, old: LiveRuns): Promise<{ runs: LiveRuns } | { fail: 'limited' | 'missing' | 'failed' }> {
  if ((await repoSlug($)) === null) return { fail: 'failed' }
  if (mainBranch === null) {
    const got = await runGh($, ['gh', 'repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'])
    if ('fail' in got) return got
    mainBranch = got.out
  }
  const got = await runGh($, ['gh', 'run', 'list', '--limit', '100', '--json', RUN_FIELDS])
  if ('fail' in got) return got
  try {
    return { runs: mergeRuns(old, JSON.parse(got.out) as Record<string, unknown>[], mainBranch) }
  } catch {
    return { fail: 'failed' }
  }
}

// One pass of the PR reads, apart from the helpers poll: every pull request due is read at once, in parallel.
// No gh call at all in a headless session or before the person's start. A failed read keeps the last record.
// force: a new pull request or an agent update came; the pass runs now, and still reads each one at most once a minute.
export async function pollPrs($: EngineInterface, force = false): Promise<void> {
  if (prBusy) {
    if (force) prAgain = true
    return
  }
  prBusy = true
  try {
    let forced = force
    do {
      prAgain = false
      await prsOnce($, forced)
      forced = true
    } while (prAgain)
  } catch {
    // A pass that broke leaves the records as they were; the next tick reads again.
  } finally {
    prBusy = false
  }
}

async function prsOnce($: EngineInterface, force: boolean): Promise<void> {
  if ((await read($, headless).catch(() => true)) || !(await isStarted($))) return
  const t = await nowOf($)
  loadedAt ||= t
  if (!force && (t < prNextAt || (await idleAt($, t)))) return
  prNextAt = t + PR_MS
  const sum = await syncRepo($)
  const limited = t < holdUntil
  let made = await read($, prRefsAtom).catch(() => [] as string[])
  let fails: ('limited' | 'missing' | 'failed')[] = []
  // GitHub answered a read in this pass: only that ends a backoff.
  let answered = false
  // The runs kept so far; another repository's do not count for this one.
  const prev = await read($, live).catch(() => null)
  let runs: LiveRuns = prev?.runs?.repo === repoDir ? prev.runs : { repo: repoDir, from: prev?.runs?.from ?? t, running: false, list: [] }
  // Read beside the pull requests, so it holds up no card.
  let runsRead: ReturnType<typeof readRuns> | null = null
  if (!limited && t - listAt >= PR_MS) {
    listAt = t
    const mine = await listMine($)
    if (mine.fail !== undefined) fails.push(mine.fail)
    answered = mine.read === true
    const added = mine.refs.filter(r => !made.includes(r))
    if (added.length > 0) {
      await update($, prRefsAtom, list => [...list, ...added.filter(r => !list.includes(r))].slice(-30))
      made = [...made, ...added]
    }
    if (mine.fail !== 'limited' && mine.fail !== 'missing') runsRead = readRuns($, runs)
  }
  made = made.slice(-20)
  const itemRefs = [...new Set(((sum as { items?: { pr?: string | null }[] } | null)?.items ?? []).map(i => i.pr ?? null).filter((x): x is string => x !== null))].slice(0, 20)
  const slug = itemRefs.some(r => !r.includes('#')) ? await repoSlug($) : null
  // The record key: owner/name#number; a bare number belongs to the work's repository.
  const keyOf = (ref: string) => (ref.includes('#') || slug === null ? ref : `${slug}#${ref}`)
  const keys = [...new Set([...made, ...itemRefs.map(keyOf)])]
  const before = prev?.prRecords ?? {}
  const gap = (k: string) => (before[k]?.ci === 'running' ? CI_MS : PR_MS)
  const due = limited ? [] : keys.filter(k => !prFinal(before[k]) && t - (tried.get(k) ?? -Infinity) >= gap(k))
  for (const k of due) tried.set(k, t)
  const got = await Promise.all(
    due.map(async k => {
      const [repo, num] = k.includes('#') ? k.split('#') : [null, k]
      const r = await runGh($, ['gh', 'pr', 'view', String(num), ...(repo ? ['-R', repo] : []), '--json', PR_FIELDS])
      if ('fail' in r) return { k, fail: r.fail }
      try {
        const o = JSON.parse(r.out) as Record<string, unknown>
        // The description, cut short, stays in this pass: only the summary made from it is stored.
        return { k, rec: prRecordOf(k, o, t), body: (typeof o.body === 'string' ? o.body : '').slice(0, 4000) }
      } catch {
        return { k, fail: 'failed' as const }
      }
    }),
  )
  fails = [...fails, ...got.flatMap(g => ('fail' in g && g.fail !== undefined ? [g.fail] : []))]
  // A repository whose runs cannot be read (Actions off, no permission) is not "GitHub not read": only a rate limit
  // and a missing gh count.
  const gotRuns = runsRead === null ? null : await runsRead
  if (gotRuns !== null && 'runs' in gotRuns) {
    runs = gotRuns.runs
    answered = true
  } else if (gotRuns !== null && gotRuns.fail !== 'failed') fails.push(gotRuns.fail)
  if (fails.includes('limited') || fails.includes('missing')) {
    // Rate limited, or no GitHub CLI: stop reading for a while and keep the last records.
    limits = fails.includes('limited') ? limits + 1 : limits
    holdUntil = t + (fails.includes('limited') ? backoffMs(limits) : GH_MAX_MS)
  } else if (answered || got.some(g => 'rec' in g)) limits = 0
  const recs: Record<string, PrRecord> = { ...before }
  const bodies = new Map<string, string>()
  for (const g of got)
    if ('rec' in g && g.rec !== undefined) {
      // A model summary of the same title and description carries over, so the first write never flickers it back.
      const old = before[g.k]
      recs[g.k] = old?.summaryKey === g.rec.summaryKey && old?.summaryBy === 'model' && old.summary ? { ...g.rec, summary: old.summary, summaryBy: 'model' } : g.rec
      bodies.set(g.k, g.body)
    }
  // The records go out first, so a new pull request shows at once; the model summaries follow in a second write.
  await writePrs($, prev, keys, recs, itemRefs, keyOf, t, fails, due.length, runs)
  // Each card's one-sentence summary, written by Haiku inside Claude Code from the title and the description: once per
  // pull request, and again only when either changes. Until then, and where traffic is off, the description's first sentences (the card shows two lines).
  // In parallel, and each text tried once per load, so a failing call never repeats every minute.
  await Promise.all(
    keys.map(async k => {
      const rec = recs[k]
      const old = before[k]
      if (rec === undefined) return
      if (old?.summaryKey === rec.summaryKey && old?.summaryBy === 'model' && old.summary) {
        recs[k] = { ...rec, summary: old.summary, summaryBy: 'model' }
        return
      }
      const body = bodies.get(k)
      const tag = `${k}:${rec.summaryKey ?? ''}`
      if (body === undefined || summaryTried.has(tag)) return
      summaryTried.add(tag)
      const made = await summarize($, rec.title, body)
      if (made !== null) recs[k] = { ...rec, summary: made, summaryBy: 'model' }
    }),
  )
  await writePrs($, await read($, live).catch(() => prev), keys, recs, itemRefs, keyOf, t, fails, due.length, runs)
}

// Writes the pass's records, CI and freshness to the live state; nothing new writes nothing.
async function writePrs($: EngineInterface, prev: Live | null, keys: string[], recs: Record<string, PrRecord>, itemRefs: string[], keyOf: (ref: string) => string, t: number, fails: string[], dueCount: number, runs: LiveRuns): Promise<void> {
  const kept = Object.fromEntries(keys.filter(k => recs[k] !== undefined).map(k => [k, recs[k] as PrRecord]))
  // The next pass: when the list or a pull request not yet merged or closed is due, and not inside a backoff.
  prNextAt = Math.max(holdUntil, Math.min(listAt + PR_MS, ...keys.filter(k => !prFinal(kept[k])).map(k => (tried.get(k) ?? t) + (kept[k]?.ci === 'running' ? CI_MS : PR_MS))))
  const ci = Object.fromEntries(itemRefs.filter(r => kept[keyOf(r)] !== undefined).map(r => [r, itemCiOf(kept[keyOf(r)] as PrRecord)]))
  // The PRs tab and the Deploy count read the session's pull requests from these records, in the order of prRefs.
  // Unread: any GitHub read of this pass failed (auth, permission, rate limit, no gh) or a backoff holds the reads.
  // prsReadAt: the last pass that read GitHub with no failure, so the view can say since when it is not read.
  const unread = t < holdUntil || fails.length > 0
  const readOk = !unread && (dueCount > 0 || listAt === t)
  const fields = { runs, prRecords: kept, ci, prsUnread: unread, prsReadAt: readOk ? t : (prev?.prsReadAt ?? null) }
  // Nothing new: no write, so the pane does not draw again for nothing.
  if ((Object.keys(fields) as (keyof typeof fields)[]).every(f => JSON.stringify(prev?.[f]) === JSON.stringify(fields[f]))) return
  try {
    await update($, live, now => ({ ...(now ?? { helpers: [] }), ...fields }) as Live)
  } catch {
    // The session or the reload ended while the read ran: the next tick writes again.
  }
}

// One summary from Haiku; null when traffic is off, in a headless session, or when the call fails (the card then keeps
// the description's first sentences). A short call: 30 s at most, a small reply.
const summaryTried = new Set<string>()
async function summarize($: EngineInterface, title: string, body: string): Promise<string | null> {
  try {
    if (await $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')) return null
    if (await read($, headless)) return null
    const r = await $.model.complete({
      model: 'haiku',
      system: 'You summarize a GitHub pull request for a narrow progress pane. Answer with one plain sentence of at most 18 words, present tense, no markdown, no file names: what the change does for the person who uses it.',
      prompt: `Title: ${title}\n\nDescription:\n${body}`,
      maxTokens: 60,
      effort: 'low',
      timeoutMs: 30_000,
    })
    const text = (r as { text?: unknown }).text
    return typeof text === 'string' && text.trim() !== '' ? text.trim().replace(/\s+/g, ' ').slice(0, 320) : null
  } catch {
    return null
  }
}

// The pane's last draw or opening.
// A flag the Pane render and each ui.open set, the least machinery that needs no event for a closed pane.
let paneAt = 0
// The pane was drawn or opened. After a closed spell a draw starts a read, so the helpers are fresh soon.
export async function paneSeen($: EngineInterface, drawn = false): Promise<void> {
  const t = await nowOf($)
  const cold = t - paneAt > PANE_OPEN_MS
  paneAt = t
  if (cold && drawn) void poll($, true)
}

// The poll running now, if one runs, and whether a forced poll arrived during it.
let current: Promise<void> | null = null
let pollAgain = false

// One poll, every 5 s from register.tsx: the helpers, and a pass of the PR reads, which
// runs apart from it.
// force: an agent update just came. One poll runs at a time; a forced poll that arrives meanwhile makes one more run
// after it. The answer settles when the runs are done.
export function poll($: EngineInterface, force = false): Promise<void> {
  void pollPrs($, force)
  if (current !== null) {
    if (force) pollAgain = true
    return current
  }
  current = (async () => {
    try {
      do {
        pollAgain = false
        await pollOnce($)
      } while (pollAgain)
    } catch {
      // A poll that broke leaves the card as it was; the next tick reads again.
    } finally {
      current = null
    }
  })()
  return current
}

const PART = 256 * 1024

// One job's output from where the last read stopped; null when nothing moved. A running job: one part a pass, whole
// lines only, and a file that cannot be read is tried again next pass. An ended job: every part to the end of the file,
// once, so the result it printed just before it ended still counts; a failed read ends the reading too. A job stopped
// from outside (not by its own hit) writes no more, so its tail with no newline is its last line. Late lines count as
// on-time ones, but the end time stays and a failed job stays failed. A part with no newline at all is one line longer
// than a part: it is skipped, as the transcript scan does, so the reading never stalls on it.
// panels: the panel entries those parts printed, in order.
async function readJob($: EngineInterface, j: Job, at: number): Promise<{ job: Job; panels: unknown[] } | null> {
  const panels: unknown[] = []
  const ended = j.endedAt != null
  const stopped = ended && j.outcome !== 'hit'
  let job: Job = ended ? { ...j, endedAt: null, outcome: null } : j
  let offset = j.read ?? 0
  try {
    for (;;) {
      const text = await $.fs.read(j.path as string, { as: 'text', offset, length: PART })
      if (text === '') break
      const full = byteLength(text) >= PART
      const out = applyOutput(job, stopped && !full && !text.endsWith('\n') ? `${text}\n` : text, at)
      if (out.used > 0) {
        job = out.job
        panels.push(...out.panels)
        offset += byteLength(text.slice(0, out.used))
      } else if (full) offset += byteLength(text)
      else break
      if (!ended) break
    }
  } catch {
    if (!ended) return null
  }
  if (!ended) return offset === (j.read ?? 0) ? null : { job: { ...job, read: offset }, panels }
  return { job: { ...job, read: offset, endedAt: j.endedAt, outcome: j.outcome === 'failed' ? 'failed' : (job.outcome ?? j.outcome), drained: true }, panels }
}

// Each job's output not yet read: its watch lines move its hits, readings and progress; its panel lines, the Dashboard.
async function readJobs($: EngineInterface): Promise<void> {
  const list = (await read($, jobs).catch(() => [])) ?? []
  const due = list.filter(j => j.drained !== true && typeof j.path === 'string' && j.path !== '')
  if (due.length === 0) return
  const at = Date.now()
  const changed = new Map<string, Job>()
  const panels: unknown[] = []
  for (const j of due) {
    const next = await readJob($, j, at)
    if (next === null) continue
    changed.set(j.id, next.job)
    panels.push(...next.panels)
  }
  // A bad or over-cap line is skipped: the last good panel stays.
  if (panels.length > 0) await update($, panelsAtom, old => mergePanels(old ?? [], panels).panels).catch(() => undefined)
  // A job that ended while the reads ran keeps that end: the next pass reads the rest of its output.
  const kept = (now: Job, got: Job): Job =>
    now.endedAt == null ? got : { ...got, endedAt: now.endedAt, outcome: now.outcome === 'failed' ? 'failed' : (got.outcome ?? now.outcome) }
  if (changed.size > 0) await update($, jobs, now => (now ?? []).map(j => { const got = changed.get(j.id); return got === undefined ? j : kept(j, got) })).catch(() => undefined)
  // A running watch's time moves on this 5 s read, not on the 1 s clock: a 1 s redraw while a watch runs would
  // rebuild every spinner each second. A job that is no watch shows no time, so it redraws nothing.
  else if (await watchRuns($, due)) await update($, nowAtom, () => Date.now()).catch(() => undefined)
}

// A running job among these is a watch the pane shows (a job the agent named in its update counts).
async function watchRuns($: EngineInterface, list: Job[]): Promise<boolean> {
  const running = list.filter(j => j.endedAt == null)
  if (running.length === 0) return false
  const sum = await read($, summaryAtom).catch(() => null)
  const named = new Set((sum?.watches ?? []).map(w => w.job).filter((x): x is string => typeof x === 'string'))
  return running.some(j => isWatchJob(j, named.has(j.id)))
}

async function pollOnce($: EngineInterface): Promise<void> {
  if (!(await isStarted($))) return
  await readJobs($).catch(() => undefined)
  let helpers: Helper[] = []
  try {
    helpers = (await $.agent.list()).map(a => ({
      id: a.id,
      description: a.description,
      status: String(a.taskStatus ?? a.status),
      model: a.model ?? null,
      startTime: a.startTime,
    }))
  } catch {}
  // The same helpers as stored: no write, so an idle pane does not draw again every tick.
  const prev = await read($, live).catch(() => null)
  if (prev != null && JSON.stringify(prev.helpers) === JSON.stringify(helpers)) return
  try {
    // Built from the value in the store when the write runs, so the PR reads' fields are kept.
    await update($, live, before => ({ ...(before ?? { prsUnread: false }), helpers }) as Live)
  } catch {
    // The session or the reload ended while the read ran: the next tick writes again.
  }
}
