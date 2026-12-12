// The PRs tab (WS5): every pull request the session made, read from the session's own tool calls and then from gh,
// with no model. The pane's rules are ported here: a pull request counts when a call that makes pull requests
// (gh pr create, a Marga job) names its address in its output; gh then gives its state, checks, diff and commits.

import { PANE_STATUS } from '../../protocol/catalog.ts'

// The calls whose output names the pull requests they made (plugins/mission-status/hooks/model.ts, PR_MAKERS).
export const PR_MAKERS = /\b(?:gh\s+pr\s+create|marga\s+(?:run|wait|collect))\b/
export const KEEP = 30
// A pull request is read again at most once a minute; a merged or closed one is read no more.
export const READ_MS = 60_000
// A failed read waits before its next try: 5 seconds, doubled after each failure, at most 10 minutes.
export const RETRY_MS = 5_000
export const RETRY_MAX_MS = 600_000
export const EMPTY_NOTE = 'This session has made no pull request yet.'
export const STALE_NOTE = 'GitHub not read: these may be out of date.'
export const GH_FIELDS = 'number,title,url,state,isDraft,mergeStateStatus,statusCheckRollup,headRefName,baseRefName,body,additions,deletions,changedFiles,reviewDecision,commits,createdAt,mergedAt'

const asText = v => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

// Every pull request address in a text, as owner/name#number.
export function prUrlsIn(text) {
  const out = new Set()
  for (const m of String(text).matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)) out.add(`${m[1]}#${m[2]}`)
  return [...out]
}

// The branches a command names as its own input: git push's targets, git checkout -b, git switch -c, git worktree
// add -b and gh pr create --head (plugins/mission-status/hooks/model.ts, branchesIn). A branch that only a command's
// output names does not count.
export function branchesIn(command) {
  const out = new Set()
  const ok = b => {
    const name = String(b ?? '').replace(/^refs\/heads\//, '')
    if (name !== '' && name !== 'HEAD' && !name.startsWith('-') && /^[\w./-]+$/.test(name)) out.add(name)
  }
  for (const part of String(command).split(/&&|\|\||[;|\n]/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^["']|["']$/g, ''))
    const flag = (args, names) => {
      for (let k = 0; k < args.length; k++) {
        const w = args[k] ?? ''
        if (names.includes(w)) ok(args[k + 1]?.split(':').pop())
        for (const n of names) if (n.startsWith('--') && w.startsWith(`${n}=`)) ok(w.slice(n.length + 1).split(':').pop())
      }
    }
    const gh = words.indexOf('gh')
    if (gh >= 0 && words[gh + 1] === 'pr' && words[gh + 2] === 'create') flag(words.slice(gh + 3), ['--head', '-H'])
    let g = words.indexOf('git')
    if (g < 0) continue
    // git's own options before the subcommand: -C and -c take a value.
    g++
    while (g < words.length && (words[g] ?? '').startsWith('-')) g += words[g] === '-C' || words[g] === '-c' ? 2 : 1
    const sub = words[g]
    const rest = words.slice(g + 1)
    if (sub === 'checkout' || sub === 'switch') flag(rest, ['-b', '-B', '-c', '-C', '--create', '--force-create'])
    else if (sub === 'worktree' && rest[0] === 'add') flag(rest, ['-b', '-B'])
    else if (sub === 'push') {
      const valued = ['--repo', '-o', '--push-option', '--receive-pack', '--exec']
      const pos = []
      for (let k = 0; k < rest.length; k++) {
        const w = rest[k] ?? ''
        if (valued.includes(w)) k++
        else if (!w.startsWith('-')) pos.push(w)
      }
      // The first word is the remote; each refspec after it names its target branch.
      for (const spec of pos.slice(1)) ok(spec.replace(/^\+/, '').split(':').pop())
    }
  }
  return [...out]
}

// A row for a pull request gh has not read yet.
export function newPr(ref, at) {
  return {
    ref, title: ref, state: 'open', summary: null, checks: { done: 0, all: 0, failed: 0, runningSince: null },
    added: 0, deleted: 0, files: 0, review: null, head: '', base: '', updatedAt: at,
    url: `https://github.com/${ref.replace('#', '/pull/')}`, ci: PANE_STATUS.open, ciLine: 'Not read yet', stateWord: 'Open',
    facts: null, branchLine: null, checkList: [], commits: [], openedAt: null, mergedAt: null, readAt: null,
  }
}

// Pull requests added to the view, newest first as the pane draws them; the newest KEEP stay.
export function addPrs(view, refs, at) {
  const added = refs.filter(r => !view.prs[r])
  if (added.length === 0) return view
  const prs = { ...Object.fromEntries([...added].reverse().map(r => [r, newPr(r, at)])), ...view.prs }
  const keep = Object.keys(prs).slice(0, KEEP)
  return { ...view, prs: Object.fromEntries(keep.map(r => [r, prs[r]])), notes: { ...view.notes, prs: null } }
}

// One event folded into the view: a finished call that makes pull requests adds each one its output names, and the
// branches a finished shell call names as its own input are kept, so a pull request found on them later counts.
export function foldPrs(view, e) {
  if (e.kind !== 'tool.post' || e.tool !== 'Bash') return view
  const command = asText(e.input?.command)
  const named = branchesIn(command).filter(b => !(view.prBranches ?? []).includes(b))
  const v = named.length ? { ...view, prBranches: [...(view.prBranches ?? []), ...named].slice(-KEEP) } : view
  return PR_MAKERS.test(command) ? addPrs(v, prUrlsIn(asText(e.output)), e.at) : v
}

// The pull requests found by branch: gh pr list in the session's folder, kept only when the head branch is one the
// session's inputs named or the folder's current branch (plugins/mission-status/hooks/readers.ts, listMine).
// run(args) runs gh in that folder. Returns the refs, owner/name#number.
export async function listPrs(branches, { run }) {
  if (branches.length === 0) return []
  const list = JSON.parse(await run(['pr', 'list', '--author', '@me', '--state', 'all', '--limit', String(KEEP), '--json', 'number,url,headRefName']))
  return (Array.isArray(list) ? list : []).filter(p => branches.includes(p?.headRefName)).flatMap(p => prUrlsIn(p.url))
}

// The PRs tab's note: none while it has pull requests and GitHub answers.
export const prsNote = (prs, stale) => (Object.keys(prs).length === 0 ? EMPTY_NOTE : stale ? STALE_NOTE : null)

// ── From gh ──

const when = v => {
  const t = typeof v === 'string' && !v.startsWith('0001') ? Date.parse(v) : NaN
  return Number.isFinite(t) ? t : null
}
const num = v => (Number.isFinite(v) ? v : 0)

export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

const word = c => String(c.conclusion ?? c.state ?? c.status ?? '').toUpperCase()
// The pane's check words (plugins/mission-status/hooks/model.ts, CI_RUNNING and CI_FAILING).
export const RUNNING = ['', 'PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'WAITING', 'REQUESTED']
export const FAILING = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']
const checkStatus = c => (RUNNING.includes(word(c)) ? PANE_STATUS.now : FAILING.includes(word(c)) ? PANE_STATUS.failed : PANE_STATUS.done)

// Two sentences of the description, as the pane's text summary: no headings, code, tables, quotes or sign-off.
export function summaryOf(body) {
  const text = String(body ?? '')
    .split('\n')
    .filter(l => !/^\s*(#|```|\||>|🤖|Co-Authored-By|<!--)/i.test(l) && !/Generated with \[?Claude Code/i.test(l))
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

const REVIEW = { APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', REVIEW_REQUIRED: 'Review needed' }

// One pull request's row from its gh reply.
export function prRowOf(ref, o, at) {
  const rollup = Array.isArray(o.statusCheckRollup) ? o.statusCheckRollup : []
  const checkList = rollup.map((c, i) => {
    const status = checkStatus(c)
    const start = when(c.startedAt)
    const end = when(c.completedAt)
    return {
      id: `check-${i}`, label: String(c.name ?? c.context ?? 'check'), status, since: status === 'running' ? start : null,
      note: status === 'running' ? null : status === 'failed' ? 'Failed' : start !== null && end !== null ? duration(end - start) : null,
    }
  })
  const running = checkList.filter(c => c.status === 'running')
  const failed = checkList.filter(c => c.status === 'failed').length
  const starts = rollup.map(c => when(c.startedAt)).filter(t => t !== null)
  const ends = rollup.map(c => when(c.completedAt)).filter(t => t !== null)
  const start = starts.length ? Math.min(...starts) : null
  const ci = rollup.length === 0 ? PANE_STATUS.open : running.length ? PANE_STATUS.now : failed ? PANE_STATUS.failed : PANE_STATUS.done
  const ran = start !== null && !running.length && ends.length ? ` · ${duration(Math.max(...ends) - start)}` : ''
  const ciLine = rollup.length === 0 ? 'No CI' : running.length ? `CI ${checkList.length - running.length}/${checkList.length}` : `${failed ? 'CI failed' : 'CI passed'}${ran}`
  const ghState = String(o.state ?? '').toUpperCase()
  const state = ghState === 'MERGED' ? 'merged' : ghState === 'CLOSED' ? 'closed' : o.isDraft === true ? 'draft' : 'open'
  const conflict = state === 'open' || state === 'draft' ? String(o.mergeStateStatus ?? '').toUpperCase() === 'DIRTY' : false
  const added = num(o.additions)
  const deleted = num(o.deletions)
  const files = num(o.changedFiles)
  const review = state === 'open' || state === 'draft' ? REVIEW[o.reviewDecision] ?? null : null
  const head = typeof o.headRefName === 'string' ? o.headRefName : ''
  const base = typeof o.baseRefName === 'string' ? o.baseRefName : ''
  const commits = (Array.isArray(o.commits) ? o.commits : []).map(c => ({
    id: String(c.oid ?? '').slice(0, 7), label: `${String(c.oid ?? '').slice(0, 7)} ${String(c.messageHeadline ?? '')}`.trim(), status: PANE_STATUS.done, since: null, note: null,
  })).reverse().slice(0, 10)
  return {
    ref, title: String(o.title ?? ref), state, summary: summaryOf(o.body) || null,
    checks: { done: checkList.length - running.length, all: checkList.length, failed, runningSince: running.length ? start : null },
    added, deleted, files, review, head, base, updatedAt: at,
    url: typeof o.url === 'string' ? o.url : null, conflict, ci, ciLine,
    stateWord: conflict ? 'Conflict' : { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' }[state],
    facts: [`+${added} −${deleted}`, `${files} ${files === 1 ? 'file' : 'files'}`, review].filter(Boolean).join(' · '),
    branchLine: head ? `${head}${base ? ` → ${base}` : ''}` : null,
    checkList, commits, openedAt: when(o.createdAt), mergedAt: when(o.mergedAt), readAt: at,
  }
}

const isFinal = r => r.readAt != null && (r.state === 'merged' || r.state === 'closed')

// One pass of the gh reads: each pull request due is read once, in parallel. run(args) runs gh and resolves to its
// output text. waits is a Map the caller keeps, ref → { fails, at }: a failed read is tried again only from `at`.
// Returns the rows read and whether a pull request's last read failed; a failed read keeps the last row.
export async function readPrs(prs, { run, now = Date.now(), waits = new Map() }) {
  const due = Object.values(prs).filter(r => !isFinal(r) && (r.readAt == null || now - r.readAt >= READ_MS) && !(now < (waits.get(r.ref)?.at ?? 0)))
  const read = {}
  await Promise.all(due.map(async r => {
    const [repo, number] = r.ref.split('#')
    try {
      read[r.ref] = prRowOf(r.ref, JSON.parse(await run(['pr', 'view', number, '--repo', repo, '--json', GH_FIELDS])), now)
      waits.delete(r.ref)
    } catch {
      const fails = (waits.get(r.ref)?.fails ?? 0) + 1
      waits.set(r.ref, { fails, at: now + Math.min(RETRY_MS * 2 ** (fails - 1), RETRY_MAX_MS) })
    }
  }))
  return { read, failed: Object.keys(prs).some(ref => waits.has(ref)) }
}

// The PRs tab: a card for each pull request, composed from the catalog's basic parts and atoms, so it draws with
// the page's own drawings and with the catalog's alike. Each line binds to a field of the pull request's row.
export const PRS_COMPONENTS = [
  { id: 'root', component: 'Column', children: ['update', 'note', 'list'] },
  { id: 'update', component: 'Text', variant: 'update', text: { path: '/session/updateLine' } },
  { id: 'note', component: 'Text', variant: 'note', text: { path: '/notes/prs' } },
  { id: 'list', component: 'Column', children: { componentId: 'pr', path: '/prs' } },
  { id: 'pr', component: 'Card', children: ['pr-head', 'pr-title', 'pr-summary', 'pr-facts', 'pr-branch', 'pr-checks', 'pr-commits'] },
  { id: 'pr-head', component: 'Row', children: ['pr-ref', 'pr-ci-mark', 'pr-ci', 'pr-ci-time', 'pr-state'] },
  { id: 'pr-ref', component: 'Text', variant: 'ref', text: { path: 'ref' }, href: { path: 'url' } },
  { id: 'pr-ci-mark', component: 'StatusIcon', status: { path: 'ci' } },
  { id: 'pr-ci', component: 'Text', variant: 'caption', text: { path: 'ciLine' } },
  { id: 'pr-ci-time', component: 'Timer', since: { path: 'checks/runningSince' } },
  { id: 'pr-state', component: 'Chip', text: { path: 'stateWord' } },
  { id: 'pr-title', component: 'Text', variant: 'title', text: { path: 'title' } },
  { id: 'pr-summary', component: 'Text', variant: 'note', text: { path: 'summary' } },
  { id: 'pr-facts', component: 'Text', variant: 'caption', text: { path: 'facts' } },
  { id: 'pr-branch', component: 'Text', variant: 'caption', text: { path: 'branchLine' } },
  { id: 'pr-checks', component: 'List', children: { componentId: 'pr-check', path: 'checkList' } },
  { id: 'pr-check', component: 'ChecklistItem' },
  { id: 'pr-commits', component: 'List', children: { componentId: 'pr-commit', path: 'commits' } },
  { id: 'pr-commit', component: 'ChecklistItem' },
]
