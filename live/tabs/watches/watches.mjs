// The Watches tab (WS5): background work that waits for something, read from the session's own tool calls, the
// jobs' output files and the task notifications in its transcript, with no model. The pane's rules are ported here
// (plugins/mission-status/hooks/watches.ts): three shapes (until, stream, trend), the output-line protocol, which
// jobs are watches, and the running-first order with the newest 8 ended ones kept.

import { PANE_STATUS } from '../../protocol/catalog.ts'

export const ENDED_KEEP = 8
export const EMPTY_NOTE = 'No watch in this session yet.'
// The pane's update tool; while the pane is installed its watches are read from the call as a hint (fixed rule 3).
export const PANE_UPDATE_TOOL = 'mcp__mission-status__update'
// How much of a file one read takes.
export const CHUNK = 256 * 1024

export const SHAPES = ['until', 'stream', 'trend']
const asText = v => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

// ── A: the output-line protocol, one per line, with an optional "[time] " prefix ──
//   WATCH: until|stream|trend [name]   HIT: <text>   VALUE: <number> [text]   PROGRESS: <text>   DONE: <text>
//   PANEL: <JSON>   (a Dashboard entry: the job feeds a panel and is not a watch by its command alone)
export const LINE = /^\s*(?:\[[^\]]*\]\s*)?(WATCH|HIT|VALUE|PROGRESS|DONE|PANEL):\s*(.*)$/

function hit(j, text, at) {
  const next = { ...j, hits: j.hits + 1, last: text.slice(0, 160) || j.last, shape: j.shape ?? 'stream' }
  return next.shape === 'until' && next.endedAt == null ? { ...next, endedAt: at, outcome: 'hit' } : next
}

// One chunk of a job's output applied to it. Only whole lines count; `used` is how many bytes were read.
export function applyOutput(job, text, at) {
  const end = text.lastIndexOf('\n')
  if (end < 0) return { job, used: 0 }
  let j = { ...job, values: [...job.values] }
  for (const raw of text.slice(0, end).split('\n')) {
    const m = LINE.exec(raw)
    if (!m) continue
    const rest = m[2].trim()
    if (m[1] === 'WATCH') {
      const [shape, ...name] = rest.split(/\s+/)
      if (SHAPES.includes(shape)) j.shape = shape
      if (name.length) j.name = name.join(' ').slice(0, 120)
    } else if (m[1] === 'HIT') j = hit(j, rest, at)
    else if (m[1] === 'VALUE') {
      const v = Number.parseFloat(rest)
      if (Number.isFinite(v)) j.values = [...j.values, v].slice(-24)
      j.shape ??= 'trend'
    } else if (m[1] === 'PROGRESS') j.progress = rest.slice(0, 120)
    else if (m[1] === 'DONE') j = { ...hit(j, rest, at), endedAt: at, outcome: 'hit' }
    else if (m[1] === 'PANEL') j.feeds = true
  }
  return { job: j, used: Buffer.byteLength(text.slice(0, end + 1)) }
}

// ── C: task notifications name a job: a final status ends it, any other is one hit ──
export function applyNotifications(jobs, text, at) {
  const blocks = String(text).match(/<task-notification>[\s\S]*?<\/task-notification>/g) ?? []
  let out = jobs
  for (const b of blocks) {
    const id = /<task-id>([^<]+)<\/task-id>/.exec(b)?.[1]?.trim()
    if (!id) continue
    const status = /<status>([^<]+)<\/status>/.exec(b)?.[1]?.trim() ?? ''
    const summary = (/<summary>([\s\S]*?)<\/summary>/.exec(b)?.[1] ?? '').trim()
    const key = Object.keys(out).find(k => out[k].task === id && out[k].endedAt == null)
    if (!key) continue
    const j = out[key]
    const next = /^(completed|stopped)$/.test(status) ? { ...j, endedAt: at, outcome: j.outcome ?? 'done' }
      : /^(failed|killed)$/.test(status) ? { ...j, endedAt: at, outcome: 'failed' } : hit(j, summary, at)
    out = { ...out, [key]: next }
  }
  return out
}

// ── Names: a job with no description is named from its command, without settings, cd or paths ──
const ASSIGN = /^\s*(export\s+)?[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|[^\s;&|]*)\s*(;|&&|\s)\s*/
const CD = /^\s*cd\s+("[^"]*"|'[^']*'|[^\s;&|]+)\s*(;|&&)\s*/
export function jobName(command, kind) {
  let s = String(command ?? '').trim()
  for (let k = 0; k < 20; k++) {
    const m = ASSIGN.exec(s) ?? CD.exec(s)
    if (!m) break
    s = s.slice(m[0].length)
  }
  const first = s.split(/\s*(?:&&|\|\||;|\|)\s*/)[0] ?? ''
  const name = first.split(/\s+/).filter(w => w && !/[/"'$=<>&]/.test(w) && !w.startsWith('-')).slice(0, 5).join(' ').slice(0, 60)
  return name || (kind === 'monitor' ? 'Background monitor' : 'Background shell')
}

// A job is a watch only when it waits for something: a Monitor, a job that printed the protocol, or a shell whose
// command waits (a sleep or until loop, a --watch flag, gh run watch, tail -f). A job that only feeds panels is not.
const WAITS = /\b(until|while)\b[\s\S]*\bdo\b|\bsleep\s+\d|--watch\b|\bgh\s+run\s+watch\b|\btail\s+-[A-Za-z]*[fF]|(^|[;&|]\s*)watch(\s|$)/
export const isWatchJob = j => j.kind === 'helper' || j.kind === 'wakeup' || j.kind === 'agent' || j.shape != null || j.hits > 0 || j.values.length > 0 || j.progress != null ||
  (!j.feeds && (j.kind === 'monitor' || WAITS.test(j.command ?? '')))

// ── Events ──

const job = (id, fields) => ({
  id, kind: 'shell', name: '', command: null, ref: null, task: null, output: null, at: 0, due: null, shape: null,
  hits: 0, last: null, values: [], progress: null, feeds: false, endedAt: null, outcome: null, ...fields,
})

// The job id and output file a start call answered with.
export const taskOf = text => /(?:backgroundTaskId|task_?id|shell_?id|with ID)["':\s]+([A-Za-z0-9_-]{3,})/i.exec(text)?.[1] ?? null
export const outputOf = text => /Output is being written to:\s*([^\s"\\]+)/.exec(text)?.[1]?.replace(/[.,;]+$/, '') ?? null

function foldJobs(jobs, e) {
  const i = e.input && typeof e.input === 'object' ? e.input : {}
  const find = test => Object.keys(jobs).find(k => test(jobs[k]))
  const set = (key, fields) => ({ ...jobs, [key]: { ...jobs[key], ...fields } })
  if (e.kind === 'tool.pre' && e.ref) {
    if (e.tool === 'Monitor') return { ...jobs, [`job-${e.ref}`]: job(`job-${e.ref}`, { kind: 'monitor', name: i.description || jobName(i.command, 'monitor'), command: asText(i.command ?? ''), ref: e.ref, at: e.at, shape: 'stream' }) }
    if (e.tool === 'Bash' && i.run_in_background === true) return { ...jobs, [`job-${e.ref}`]: job(`job-${e.ref}`, { name: i.description || jobName(i.command), command: asText(i.command ?? ''), ref: e.ref, at: e.at }) }
    if (e.tool === 'Agent' || e.tool === 'Task') return { ...jobs, [`helper-${e.ref}`]: job(`helper-${e.ref}`, { kind: 'helper', name: i.description || 'Helper', ref: e.ref, at: e.at, shape: 'until', background: i.run_in_background === true }) }
    if (e.tool === 'ScheduleWakeup' && Number.isFinite(i.delaySeconds) && i.stop !== true) return { ...jobs, [`wake-${e.ref}`]: job(`wake-${e.ref}`, { kind: 'wakeup', name: String(i.reason ?? 'Wakeup').slice(0, 120), ref: e.ref, at: e.at, due: e.at + i.delaySeconds * 1000, shape: 'until' }) }
    if (e.tool === 'TaskStop' || e.tool === 'KillShell' || e.tool === 'KillBash') {
      const key = find(j => j.task != null && j.task === (i.task_id ?? i.shell_id ?? i.id) && j.endedAt == null)
      return key ? set(key, { endedAt: e.at, outcome: 'done' }) : jobs
    }
    if (e.tool === PANE_UPDATE_TOOL && Array.isArray(i.watches)) {
      let out = jobs
      for (const w of i.watches) {
        if (!w || typeof w.id !== 'string' || typeof w.name !== 'string') continue
        const ended = w.status === 'hit' || w.status === 'ended'
        const key = `agent-${w.id}`
        out = { ...out, [key]: job(key, { ...out[key], kind: 'agent', name: w.name.slice(0, 120), at: out[key]?.at ?? e.at, shape: SHAPES.includes(w.shape) ? w.shape : null,
          hits: Number.isFinite(w.hits) ? w.hits : 0, last: typeof w.last === 'string' ? w.last.slice(0, 160) : null, progress: typeof w.progress === 'string' ? w.progress.slice(0, 120) : null,
          values: Number.isFinite(w.value) ? [...(Array.isArray(w.values) ? w.values.filter(Number.isFinite) : []), w.value].slice(-24) : [],
          endedAt: ended ? (out[key]?.endedAt ?? e.at) : null, outcome: w.status === 'hit' ? 'hit' : w.status === 'ended' ? 'done' : null }) }
      }
      return out
    }
    return jobs
  }
  if ((e.kind === 'tool.post' || e.kind === 'tool.fail') && e.ref) {
    const text = asText(e.output)
    const key = find(j => j.ref === e.ref)
    if (!key) return jobs
    const j = jobs[key]
    if (j.kind === 'helper') return j.background && e.kind === 'tool.post' ? jobs : set(key, { endedAt: e.at, outcome: e.kind === 'tool.fail' ? 'failed' : 'done' })
    if (j.kind === 'shell' || j.kind === 'monitor') return e.kind === 'tool.fail' ? set(key, { endedAt: e.at, outcome: 'failed' }) : set(key, { task: taskOf(text), output: outputOf(text) })
    return jobs
  }
  if (e.kind === 'subagent.start' && e.ref) {
    const key = find(j => j.kind === 'helper' && j.task == null && j.endedAt == null)
    return key ? set(key, { task: e.ref }) : { ...jobs, [`helper-${e.ref}`]: job(`helper-${e.ref}`, { kind: 'helper', name: 'Helper', task: e.ref, at: e.at, shape: 'until' }) }
  }
  if (e.kind === 'subagent.stop' && e.ref) {
    const key = find(j => j.kind === 'helper' && j.task === e.ref && j.endedAt == null)
    return key ? set(key, { endedAt: e.at, outcome: 'done' }) : jobs
  }
  if (e.kind === 'prompt') return applyNotifications(jobs, asText(e.input), e.at)
  if (e.kind === 'session.end') return Object.fromEntries(Object.entries(jobs).map(([k, j]) => [k, j.endedAt == null ? { ...j, endedAt: e.at, outcome: 'done' } : j]))
  return jobs
}

// ── What the tab draws ──

export function spark(values) {
  const v = values.slice(-16)
  if (v.length < 2) return ''
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  return v.map(x => '▁▂▃▄▅▆▇█'[hi === lo ? 3 : Math.round(((x - lo) / (hi - lo)) * 7)]).join('')
}

export function trendWord(values) {
  const v = values.slice(-16)
  if (v.length < 2) return ''
  const d = v.at(-1) - v[0]
  const size = Math.abs(d) >= 10 || Number.isInteger(d) ? String(Math.round(Math.abs(d))) : Math.abs(d).toFixed(1)
  return d === 0 ? 'flat' : `${d > 0 ? 'up' : 'down'} ${size}`
}

const clock = at => new Date(at).toTimeString().slice(0, 5)

function lineOf(j, now) {
  if (j.endedAt != null) {
    if (j.outcome === 'failed') return `Failed at ${clock(j.endedAt)}`
    return `${j.outcome === 'hit' ? 'Hit' : 'Ended'} at ${clock(j.endedAt)}${j.last ? `: ${j.last}` : ''}`
  }
  if (j.kind === 'wakeup') return `Wakes at ${clock(j.due)}`
  const trend = j.values.length > 1 ? `${spark(j.values)} ${trendWord(j.values)} · last ${j.values.at(-1)}` : null
  const hits = j.hits > 0 ? `${j.hits} ${j.hits === 1 ? 'hit' : 'hits'}` : null
  return [trend, j.progress, j.last, hits].filter(Boolean).join(' · ') || null
}

// Every watch: the running ones in the order each started, then the newest ENDED_KEEP ended ones. A helper shows
// while it runs; a wakeup that came due is ended.
export function watchRowsOf(jobs, now) {
  const rows = Object.values(jobs)
    .filter(j => isWatchJob(j) && !(j.kind === 'helper' && j.endedAt != null))
    .map(j => (j.kind === 'wakeup' && j.endedAt == null && j.due <= now ? { ...j, endedAt: j.due, outcome: 'done' } : j))
  const running = rows.filter(j => j.endedAt == null).sort((a, b) => a.at - b.at)
  const ended = rows.filter(j => j.endedAt != null).sort((a, b) => b.endedAt - a.endedAt).slice(0, ENDED_KEEP)
  return Object.fromEntries([...running, ...ended].map(j => [j.id, {
    id: j.id, name: j.name, shape: j.shape ?? (j.kind === 'monitor' ? 'stream' : 'until'),
    status: j.endedAt == null ? 'running' : j.outcome === 'hit' ? 'hit' : 'ended',
    since: j.at, last: j.last, value: j.values.at(-1), series: j.values, endedAt: j.endedAt,
    mark: j.endedAt == null ? PANE_STATUS.now : j.outcome === 'failed' ? PANE_STATUS.failed : PANE_STATUS.done,
    line: lineOf(j, now), source: j.kind === 'shell' || j.kind === 'monitor' ? 'job' : j.kind, hits: j.hits,
  }]))
}

// The jobs and watches with a new jobs record; the tab's note says when there is none, or how many run.
export function withJobs(view, jobs, now) {
  const watches = watchRowsOf(jobs, now)
  const all = Object.values(watches)
  const running = all.filter(w => w.status === 'running').length
  const note = all.length === 0 ? EMPTY_NOTE : `${running} running${all.length > running ? `, ${all.length - running} ended` : ''}`
  return { ...view, jobs, watches, notes: { ...view.notes, watches: note } }
}

// One event folded into the view.
export function foldWatches(view, e) {
  const jobs = view.jobs ?? {}
  const next = foldJobs(jobs, e)
  return next === jobs ? view : withJobs(view, next, e.at)
}

// One pass of the file reads: each running job's output file from where the last pass stopped, and the session's
// transcript for task notifications. readFrom(path, offset) gives the text from a byte offset (at most CHUNK
// bytes) or null; offsets is a Map the caller keeps. Returns the new view, or the same one when nothing changed.
export function readWatches(view, { now = Date.now(), readFrom, offsets, transcript = null }) {
  let jobs = view.jobs ?? {}
  let changed = false
  for (const [key, j] of Object.entries(jobs)) {
    if (j.endedAt != null || !j.output) continue
    const text = readFrom(j.output, offsets.get(j.output) ?? 0)
    if (!text) continue
    const { job: next, used } = applyOutput(j, text, now)
    offsets.set(j.output, (offsets.get(j.output) ?? 0) + used)
    if (used > 0) { jobs = { ...jobs, [key]: next }; changed = true }
  }
  if (transcript && Object.values(jobs).some(j => j.task != null && j.endedAt == null)) {
    const text = readFrom(transcript, offsets.get(transcript) ?? 0)
    const end = text ? text.lastIndexOf('\n') : -1
    if (end >= 0) {
      offsets.set(transcript, (offsets.get(transcript) ?? 0) + Buffer.byteLength(text.slice(0, end + 1)))
      const after = applyNotifications(jobs, text.slice(0, end), now)
      if (after !== jobs) { jobs = after; changed = true }
    }
  }
  // A wakeup that came due ends with no event.
  const due = Object.values(jobs).some(j => j.kind === 'wakeup' && j.endedAt == null && j.due <= now)
  if (!changed && !due) return view
  if (due) jobs = Object.fromEntries(Object.entries(jobs).map(([k, j]) => [k, j.kind === 'wakeup' && j.endedAt == null && j.due <= now ? { ...j, endedAt: j.due, outcome: 'done' } : j]))
  return withJobs(view, jobs, now)
}

// The Watches tab: one line per watch with its mark, name, time and last news, from the catalog's basic parts.
export const WATCHES_COMPONENTS = [
  { id: 'root', component: 'Column', children: ['update', 'note', 'list'] },
  { id: 'update', component: 'Text', variant: 'update', text: { path: '/session/updateLine' } },
  { id: 'note', component: 'Text', variant: 'note', text: { path: '/notes/watches' } },
  { id: 'list', component: 'List', children: { componentId: 'watch', path: '/watches' } },
  { id: 'watch', component: 'ChecklistItem', label: { path: 'name' }, status: { path: 'mark' }, note: { path: 'line' } },
]
