import { openPaneAuto } from './surface'
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import type { Fresh, Item, Job, Live, Marks, Panel, Runs, Summary, Task, Wakeup } from '../types'
import { panelGates } from './panels'
import { keepEnded, outputPathOf } from './watches'
import { type Derived, type Facts, derive, itemKey, mergeAll, stageKey } from './machine'
import { MAX_FAILS } from './marker'
import { AUTO_OPEN_CALLS, CHECK_MS, checkLine, FIRST_REMINDER, TURN_TEXT, HOLD_TEXT, IGNORED_AFTER, IGNORED_LIMIT, REMINDER, REMIND_MS, STALE_STEPS, autoSummary, normalize } from './model'

export const PANE = 'progress'
// The pane's one accent, the purple of the stage bar; the app's own accent is orange.
export const ACCENT = '#8B7CF6'
export const TITLE = 'Mission status'
export const TICK_MS = 5_000 // the pane reads helpers every 5 s
export const CLOCK_MS = 1_000 // and redraws its timers every second


// Shape tags decline what an earlier version stored, which outlives a reload.
export const summary = atom({ plugin: 'mission-status', key: 'summary' } as const, null as Summary, { shape: 'summary' })
export const live = atom({ plugin: 'mission-status', key: 'live' } as const, null as Live | null, { shape: 'live' })
// The pane clock: a write every tick redraws every age on the pane.
export const now = atom({ plugin: 'mission-status', key: 'now' } as const, 0)
// The stages the person opened; null means the current stage only.
export const open = atom({ plugin: 'mission-status', key: 'open' } as const, null as string[] | null)
// The session's task list, as the app shows it, each step slotted into a stage.
export const tasks = atom({ plugin: 'mission-status', key: 'tasks' } as const, [] as Task[])
// One ScheduleWakeup call: a new wakeup replaces the one before it (the loop has one), and stop clears it.
// A tool call that starts a background job: a Bash call with run_in_background, or a Monitor. Its id is read from the
// result ("... with ID: <id>"), and its output file when the result names one; a result with no id adds nothing.
export function addJob(list: Job[], tool: string, args: Record<string, unknown>, resultText: string, at: number): Job[] {
  const isShell = tool === 'Bash' && args.run_in_background === true
  if (!isShell && tool !== 'Monitor') return list
  const id = /\bID:?\s*([A-Za-z0-9_-]{4,})/.exec(resultText)?.[1]
  if (id === undefined || list.some(j => j.id === id)) return list
  const said = [args.description, args.command, args.prompt].find(x => typeof x === 'string' && x.trim() !== '') as string | undefined
  const command = typeof args.command === 'string' ? args.command.slice(0, 400) : null
  return [...list, { id, kind: isShell ? 'shell' : 'monitor', description: (said ?? tool).trim().slice(0, 120), command, at, path: outputPathOf(resultText), read: 0 }]
}

// At a turn end the engine lists every job still in flight (subagents are left to the helper list). A job it lists
// that the pane has not seen joins; a running job it no longer lists has ended, and stays as complete.
export function jobsAtTurnEnd(list: Job[], tasks: readonly { id?: unknown; type?: unknown; description?: unknown; command?: unknown }[], at: number): Job[] {
  const live = tasks.filter(t => typeof t.id === 'string' && t.type !== 'subagent')
  const ids = new Set(live.map(t => String(t.id)))
  const kept = list.map(j => (j.endedAt == null && !ids.has(j.id) ? { ...j, endedAt: at, outcome: j.outcome ?? ('done' as const) } : j))
  const added = live
    .filter(t => !list.some(j => j.id === String(t.id)))
    .map(t => {
      const said = [t.description, t.command].find(x => typeof x === 'string' && x.trim() !== '') as string | undefined
      return { id: String(t.id), kind: typeof t.type === 'string' ? t.type : 'job', description: (said ?? 'Background job').trim().slice(0, 120), command: typeof t.command === 'string' ? t.command.slice(0, 400) : null, at }
    })
  return keepEnded([...kept, ...added])
}

// A TaskStop ends a job: it stays as ended, not failed.
export const stopJob = (list: Job[], id: string, at: number): Job[] => list.map(j => (j.id === id && j.endedAt == null ? { ...j, endedAt: at, outcome: 'done' as const } : j))

export function applyWakeup(list: Wakeup[], args: Record<string, unknown>, at: number): Wakeup[] {
  if (args.stop === true) return []
  const secs = typeof args.delaySeconds === 'number' ? Math.min(3600, Math.max(60, args.delaySeconds)) : null
  if (secs === null) return list
  const reason = typeof args.reason === 'string' && args.reason.trim() !== '' ? args.reason.trim() : 'Scheduled check'
  return [{ reason, due: at + secs * 1000, at }]
}


export async function tick($: EngineInterface): Promise<void> {
  try {
    await update($, now, () => Date.now())
  } catch {}
}

// ---- Live facts and the state machine (machine.ts) ----

// A main-loop turn runs now: set at its turn.start, cleared at its turn.complete (any reason) and at session start and
// end. Not saved, so a restore reads it closed.
export const turnOpen = atom({ plugin: 'mission-status', key: 'turnOpen' } as const, false as boolean)
// Background work still in flight at the last turn end (register.tsx writes it at each turn end).
const background = atom({ plugin: 'mission-status', key: 'background' } as const, false as boolean)
// The turn waits on the person: a question to them is open.
export const waiting = atom({ plugin: 'mission-status', key: 'waiting' } as const, false as boolean)
// The newest thing the session did that the pane saw: a main-loop tool call, a turn's start or end, a task-list change,
// wrap-up or the agent's update. The header's age reads this, not the agent's last write alone.
export const seenAt = atom({ plugin: 'mission-status', key: 'seenAt' } as const, 0)
export async function noteEvent($: EngineInterface): Promise<void> {
  const t = await nowOf($)
  await update($, seenAt, old => Math.max(old ?? 0, t)).catch(() => undefined)
}

// Running time per node: ms already counted, and when the node last became running (null while it is not running).
export const runs = atom({ plugin: 'mission-status', key: 'runs' } as const, {} as Runs)
// The marker's kept marks (marker.ts writes them).
// A headless run (claude -p, an SDK host, a helper job): no person sees a pane (metrics.tsx writes it at session start).
const headless = atom({ plugin: 'mission-status', key: 'headless' } as const, false as boolean)
const marks = atom({ plugin: 'mission-status', key: 'marks' } as const, null as Marks | null)

// The step a helper works on: the one item whose whole name, or whose id, its description holds. An id that is one
// plain word (tests) is not read as an id, since any sentence may hold it. No match, or more than one: null.
export function hostOf(items: Item[], description: string): Item | null {
  const words = (text: string) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `
  const said = words(description)
  const tokens = description.split(/[\s,;:.()[\]"'`]+/)
  const hits = items.filter(x => {
    const name = words(x.name)
    const id = x.id ?? ''
    return (name.trim().length >= 3 && said.includes(name)) || (/[^A-Za-z]/.test(id) && tokens.includes(id))
  })
  return hits.length === 1 ? (hits[0] as Item) : null
}

// The Dashboard tab's panels (panels.ts), saved with the pane.
const panelsAtom = atom({ plugin: 'mission-status', key: 'panels' } as const, [] as Panel[])

// Everything the machine reads, from the stores, and its derive. A panel that names a stage joins that stage's gates.
export async function deriveNow($: EngineInterface): Promise<{ s: NonNullable<Summary>; items: Item[]; watches: Item[]; panels: Panel[]; d: Derived; facts: Facts; hosts: Map<string, Item> } | null> {
  const stored = normalize(await read($, summary))
  if (stored === null) return null
  const panels = (await read($, panelsAtom)) ?? []
  const s = { ...stored, counts: [...stored.counts, ...panelGates(panels, stored.phases)] }
  const steps = (await read($, tasks)) ?? []
  const l = await read($, live)
  const m = await read($, marks).catch(() => null)
  const helpers = (l?.helpers ?? []).filter(h => h.status === 'running')
  const base: Facts = {
    // A turn runs, or background work it started still runs: the work is live either way.
    turnOpen: (await read($, turnOpen)) === true || (await read($, background).catch(() => false)) === true,
    waiting: (await read($, waiting)) === true,
    helpersRunning: helpers.length > 0,
    hostKeys: [],
    ci: (l as { ci?: Facts['ci'] } | null)?.ci ?? {},
    marks: m?.marks ?? {},
  }
  const { cards, watches } = mergeAll(s, steps, base)
  // Each failed run (readers.ts) is one more item, on the Deploy stage or else the current one, in the pane's own id
  // space: no agent update and no mark reaches it.
  const deploy = s.phases.indexOf('Deploy')
  const phase = deploy >= 0 ? deploy : Math.max(0, Math.min(s.phase, s.phases.length - 1))
  const failedRuns = (l?.runs?.list ?? []).filter(r => r.failed).map((r): Item => ({ id: `task:run:${r.workflow}`, phase, name: `${r.name} run failed`, status: 'failed', after: null, parent: null, when: null, parallel: true, runUrl: r.url }))
  const items = [...cards, ...failedRuns]
  // Each running helper that names one step, by the helper's id.
  const hosts = new Map<string, Item>()
  for (const h of helpers) {
    const x = hostOf(cards, h.description)
    if (x !== null) hosts.set(h.id, x)
  }
  const facts = { ...base, hostKeys: [...hosts.values()].map(itemKey) }
  return { s, items, watches, panels, d: derive(s, items, facts), facts, hosts }
}

// The running time: a node that runs now has a start; a node that stopped adds its span. Idempotent: a second run at
// the same time changes nothing, so racing calls cannot count a span twice.
export function settleRuns(old: Runs, running: Set<string>, t: number): Runs {
  const next: Runs = {}
  let changed = false
  for (const [key, r] of Object.entries(old)) {
    if (r.from !== null && !running.has(key)) {
      next[key] = { ms: r.ms + Math.max(0, t - r.from), from: null }
      changed = true
    } else next[key] = r
  }
  for (const key of running) {
    const r = next[key]
    if (r === undefined || r.from === null) {
      next[key] = { ms: r?.ms ?? 0, from: t }
      changed = true
    }
  }
  return changed ? next : old
}

// The pane's state lives in $.state, which an app quit loses, so each change is also saved to $.store under the
// session's transcript file name (register.tsx takes it back). Saved from settle, which runs after every change.
const prRefs = atom({ plugin: 'mission-status', key: 'prRefs' } as const, [] as string[])
const prBranches = atom({ plugin: 'mission-status', key: 'prBranches' } as const, [] as string[])
// The list of saved panes that earlier versions kept; the stored pane- keys replace it, so a save deletes it.
const OLD_INDEX = 'savedPanes'
export const SAVED_MAX = 100
// The plugin store refuses a write past 4 MiB of JSON text in all: the saved panes keep to half of it, so the
// templates, the metrics values and the onboarding always have room.
export const SAVED_BYTES = 2 * 1024 * 1024
// The session archived itself: its saved pane is gone, and nothing saves it again until the person sends a message.
const archived = atom({ plugin: 'mission-status', key: 'archived' } as const, false as boolean)
export async function savedKey($: EngineInterface): Promise<string | null> {
  const path = (await $.session.info().catch(() => null))?.transcriptPath ?? ''
  const name = path.split('/').pop()?.replace(/\.jsonl$/, '') ?? ''
  return /^[\w-]{8,80}$/.test(name) ? `pane-${name}` : null
}
// The last value saved, so a settle with nothing new writes nothing.
let lastSaved = ''
export async function savePane($: EngineInterface): Promise<void> {
  // A headless run has no person to come back to its pane, and an archived session is gone from the app.
  if ((await read($, headless).catch(() => true)) || (await read($, archived).catch(() => false))) return
  const value = { summary: await read($, summary), tasks: await read($, tasks), prRefs: await read($, prRefs), prBranches: await read($, prBranches), panels: await read($, panelsAtom), at: Date.now() }
  if (value.summary === null) return
  // Checked before the key, so a settle with nothing new does not even ask for the session's file name.
  const seen = JSON.stringify([value.summary, value.tasks, value.prRefs, value.prBranches, value.panels])
  if (seen === lastSaved) return
  const key = await savedKey($)
  if (key === null) return
  await makeRoom($, key, JSON.stringify(value).length)
  await $.store.set(key, value)
  // Marked only once the write landed, so a refused write is tried again at the next settle.
  lastSaved = seen
}

// The saved panes of the sessions the app holds as archived, however each was archived. The desktop app (Mac) keeps one
// file per session, two folders down, with its transcript's base name (cliSessionId) and isArchived; that form is known
// from user reports only. A pane counts only when a file says true and none says anything else. A folder or file that
// cannot be read throws, so the caller deletes nothing: it could be the one that says not archived.
async function archivedInApp($: EngineInterface): Promise<Set<string>> {
  const root = `${await $.env.get('HOME')}/Library/Application Support/Claude/claude-code-sessions`
  const gone = new Set<string>()
  const kept = new Set<string>()
  for (const a of await $.fs.list(root)) {
    if (a.kind === 'file') continue
    for (const b of await $.fs.list(`${root}/${a.name}`)) {
      if (b.kind === 'file') continue
      const dir = `${root}/${a.name}/${b.name}`
      for (const f of await $.fs.list(dir)) {
        if (!/^local_.*\.json$/.test(f.name)) continue
        const { cliSessionId, isArchived } = JSON.parse(await $.fs.read(`${dir}/${f.name}`)) as { cliSessionId?: unknown; isArchived?: unknown }
        if (typeof cliSessionId === 'string') (isArchived === true ? gone : kept).add(`pane-${cliSessionId}`)
      }
    }
  }
  for (const k of kept) gone.delete(k)
  return gone
}
// The sweep of those panes runs once per module load, at the first save that finds another pane.
let hasSwept = false

// The stored pane- keys, each value with its save time, are the one record of what is saved: sessions save with no
// lock, so each save reads every pane and brings them back within both limits, the oldest first.
async function makeRoom($: EngineInterface, key: string, size: number): Promise<void> {
  const keys = await $.store.keys().catch(() => [] as string[])
  if (keys.includes(OLD_INDEX)) await $.store.delete(OLD_INDEX).catch(() => undefined)
  const swept = new Set<string>()
  const panes = keys.filter(k => k.startsWith('pane-') && k !== key)
  if (!hasSwept && panes.length > 0) {
    hasSwept = true
    const gone = await archivedInApp($).catch(() => new Set<string>())
    for (const k of panes) {
      if (!gone.has(k)) continue
      swept.add(k)
      await $.store.delete(k).catch(() => undefined)
    }
  }
  const others: { key: string; at: number; size: number }[] = []
  for (const k of panes) {
    if (swept.has(k)) continue
    const v = (await $.store.get(k).catch(() => undefined)) as { at?: unknown } | undefined
    others.push({ key: k, at: typeof v?.at === 'number' ? v.at : 0, size: JSON.stringify(v ?? null).length })
  }
  others.sort((a, b) => a.at - b.at)
  let count = others.length + 1
  let total = others.reduce((n, o) => n + o.size, size)
  for (const o of others) {
    if (count <= SAVED_MAX && total <= SAVED_BYTES) return
    await $.store.delete(o.key).catch(() => undefined)
    count -= 1
    total -= o.size
  }
}

// The session archives itself: its saved pane goes before the call runs, as the app may end the session before the
// call returns.
export async function dropSavedPane($: EngineInterface): Promise<void> {
  await update($, archived, () => true)
  const key = await savedKey($)
  if (key !== null) await $.store.delete(key).catch(() => undefined)
}

// The archive failed, or the person wrote again (a message restores an archived session): the pane is saved again, also
// when another session swept it.
export async function keepSavedPane($: EngineInterface): Promise<void> {
  if (await read($, archived).catch(() => false)) await update($, archived, () => false)
  else {
    const key = await savedKey($)
    if (key === null || (await $.store.get(key).catch(() => null)) !== undefined) return
  }
  lastSaved = ''
  await savePane($).catch(() => undefined)
}
// After every fact that can change a status: settle the running times and save the pane. Answers whether anything runs or counts.
export async function settle($: EngineInterface): Promise<boolean> {
  try {
    const got = await deriveNow($)
    const t = await nowOf($)
    const running = new Set<string>()
    if (got !== null) {
      // A node that shows needs over work that still runs keeps its time counting: only its badge is the wait's.
      const busy = (x: Item): boolean => got.d.item(x) === 'running' || (got.d.item(x) === 'needs' && got.d.kids(x).some(busy))
      for (const x of got.items) if (busy(x)) running.add(itemKey(x))
      got.s.phases.forEach((_, k) => {
        if (got.d.stage(k) === 'running' || got.items.some(x => got.d.stageOf(x) === k && got.d.item(x) === 'running')) running.add(stageKey(k))
      })
    }
    const after = await update($, runs, old => settleRuns(old ?? {}, running, t))
    await savePane($).catch(() => undefined)
    return running.size > 0 || Object.values(after ?? {}).some(r => r.from !== null)
  } catch {
    return false
  }
}

// The marker runs: traffic allowed, and it has not stopped after failed calls. Where it does
// not run, the reminders and the held turn end stay, so the agent still keeps the pane current.
export async function markerRuns($: EngineInterface): Promise<boolean> {
  try {
    if (await $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')) return false
    if (await read($, headless)) return false
    return ((await read($, marks))?.fails ?? 0) < MAX_FAILS
  } catch {
    return false
  }
}

// For the update tool's reply: each item the agent called done that shows open, and why. Empty when none.
export async function heldReasons($: EngineInterface): Promise<string> {
  try {
    const got = await deriveNow($)
    if (got === null) return ''
    const lines = got.items
      .filter(x => x.status === 'done' && x.marked !== true && ['open', 'needs'].includes(got.d.item(x)))
      .map(x => got.d.reason(itemKey(x)))
      .filter((r): r is string => r !== null)
    return lines.length === 0 ? '' : ` Shown as open, not done: ${lines.slice(0, 5).join('; ')}.`
  } catch {
    return ''
  }
}

// The 1 s clock: it writes only while something runs (the state machine's word, not a stored "now"), so an idle
// session redraws nothing and costs nothing.
export async function tickIfTimer($: EngineInterface): Promise<void> {
  try {
    // A timer shows the counted time plus the span since its start, so the tick only redraws: it reads one value and
    // writes the clock. Statuses change on events (turns, tool calls, updates) and on the 5 s read, which settle.
    if (Object.values((await read($, runs)) ?? {}).some(r => r.from !== null)) return await tick($)
    // A pull request whose CI runs: its card's CI time counts up live.
    const recs = (await read($, live))?.prRecords ?? {}
    if (Object.values(recs).some(r => r.ci === 'running' && r.state !== 'merged' && r.state !== 'closed')) await tick($)
  } catch {}
}


// ---- Freshness triggers (product plan, "How the state stays current") ----

export const FRESH0: Fresh = {
  calls: 0,
  lastAgentAt: null,
  windowFrom: 0,
  steps: 0,
  stale: false,
  held: false,
  outstanding: -1,
  ignored: 0,
}
// The triggers' record: tool calls, the stale window, the reminders sent and ignored. It outlives a reload.
export const fresh = atom({ plugin: 'mission-status', key: 'fresh' } as const, FRESH0)

// The engine's clock where it answers, else the wall clock.
export async function nowOf($: EngineInterface): Promise<number> {
  try {
    const t = await $.clock.now()
    return typeof t === 'number' && Number.isFinite(t) ? t : Date.now()
  } catch {
    return Date.now()
  }
}

// One ignored reminder more; at the limit the state is marked "May be out of date".
function ignore(f: Fresh): Fresh {
  return { ...f, outstanding: -1, ignored: f.ignored + 1 }
}

async function markOutOfDate($: EngineInterface, f: Fresh): Promise<void> {
  if (f.ignored < IGNORED_LIMIT) return
  await update($, summary, s => {
    const old = normalize(s)
    if (old === null || old.mayBeOutOfDate === true) return s
    return { ...old, mayBeOutOfDate: true, version: (old.version ?? 0) + 1 } as Summary
  })
  await settle($)
}

// After each main-loop tool call other than the pane's own: counts it, opens the pane at the 5th call with no agent
// state, and sends the stale reminder. Answers the one line to add to the agent's next step, or null.
export async function afterToolCall($: EngineInterface): Promise<string | null> {
  // A headless session gets no pane and no reminders: nothing is counted, built or opened.
  if (await read($, headless)) return null
  const at = await nowOf($)
  const stored = await read($, summary)
  // What the committed run of the updater decided (update may run it again on a write race).
  const out = { line: null as string | null, openAuto: false }
  const f = await update($, fresh, raw => {
    let x: Fresh = { ...FRESH0, ...raw, calls: (raw?.calls ?? 0) + 1, turnCalls: (raw?.turnCalls ?? 0) + 1 }
    out.line = null
    out.openAuto = false
    if (x.windowFrom === 0) x.windowFrom = at
    if (x.outstanding >= 0) {
      x.outstanding += 1
      if (x.outstanding >= IGNORED_AFTER) x = ignore(x)
    }
    if (x.calls === AUTO_OPEN_CALLS && x.lastAgentAt === null && stored === null) {
      out.openAuto = true
      out.line = FIRST_REMINDER
      return { ...x, windowFrom: at, steps: 0, outstanding: 0 }
    }
    if (stored !== null || x.lastAgentAt !== null) {
      if (at - x.windowFrom >= REMIND_MS || x.steps >= STALE_STEPS) {
        // A reminder still open when the next one falls due was ignored.
        if (x.outstanding >= 0) x = ignore(x)
        out.line = REMINDER
        return { ...x, stale: true, windowFrom: at, steps: 0, outstanding: 0 }
      }
    }
    // Every 2 minutes with no agent update, a short check names the items still in progress.
    const last = Math.max(x.lastAgentAt ?? 0, x.checkAt ?? 0)
    const nowItems = (normalize(stored)?.items ?? []).filter(i => i.status === 'now').map(i => i.name)
    if (out.line === null && nowItems.length > 0 && last > 0 && at - last >= CHECK_MS) {
      out.line = checkLine(nowItems.slice(0, 6))
      return { ...x, checkAt: at }
    }
    return x
  })
  if (out.openAuto) {
    const steps = await read($, tasks)
    const built = autoSummary(steps, at)
    const done = { wrote: false }
    await update($, summary, s => {
      done.wrote = s === null
      return s === null ? built.summary : s
    })
    if (done.wrote) {
      await update($, tasks, () => built.steps)
      await settle($)
      await openPaneAuto($, { id: PANE, title: TITLE })
    }
  }
  await markOutOfDate($, f)
  // Where the marker keeps the steps current, the pane asks the agent for nothing more than its first state.
  if (out.line !== null && out.line !== FIRST_REMINDER && (await markerRuns($))) return null
  return out.line
}

// A task-list call started this many steps: they count toward the stale window.
export async function noteSteps($: EngineInterface, started: number): Promise<void> {
  if (started <= 0) return
  await update($, fresh, raw => ({ ...FRESH0, ...raw, steps: (raw?.steps ?? 0) + started }))
}

// A turn ends. While stale it holds the end once and asks the agent for an update; answers that request, or null.
export async function atTurnEnd($: EngineInterface, isHeldAlready: boolean): Promise<string | null> {
  const at = await nowOf($)
  const shown = (await read($, summary)) !== null
  const out = { hold: null as string | null }
  const f = await update($, fresh, raw => {
    let x: Fresh = { ...FRESH0, ...raw }
    out.hold = null
    // An end with a reminder still open: the agent ignored it.
    if (x.outstanding >= 0) x = ignore(x)
    const due = shown && (at - x.windowFrom >= REMIND_MS || x.steps >= STALE_STEPS)
    if ((x.stale || due) && !x.held && !isHeldAlready) {
      out.hold = HOLD_TEXT
      return { ...x, stale: true, held: true, outstanding: 0, windowFrom: at, steps: 0, turnCalls: 0, turnUpdated: false }
    }
    // A turn that ran tool calls and sent no update is held once, so the pane moves at every turn.
    if (shown && !isHeldAlready && (x.turnCalls ?? 0) > 0 && x.turnUpdated !== true) {
      out.hold = TURN_TEXT
      return { ...x, turnCalls: 0, turnUpdated: false }
    }
    return { ...x, turnCalls: 0, turnUpdated: false }
  })
  await markOutOfDate($, f)
  // Where the marker keeps the steps current, a turn's end is never held for an update.
  if (out.hold !== null && (await markerRuns($))) return null
  return out.hold
}

// The stale window counts time at work, not the person's time between turns: a turn end marks the time, and the
// next prompt moves the window on by the gap.
export async function noteTurnEnd($: EngineInterface): Promise<void> {
  const at = await nowOf($)
  await update($, fresh, raw => ({ ...FRESH0, ...raw, turnEndAt: at }))
}

export async function noteTurnStart($: EngineInterface): Promise<void> {
  const at = await nowOf($)
  await update($, fresh, raw => {
    const x = { ...FRESH0, ...raw, turnStartAt: at }
    if (typeof x.turnEndAt !== 'number') return x
    return { ...x, windowFrom: x.windowFrom === 0 ? 0 : x.windowFrom + Math.max(0, at - x.turnEndAt), turnEndAt: null }
  })
}

// A valid agent update: the state is fresh again and the flags clear.
export async function agentUpdated($: EngineInterface): Promise<void> {
  const at = await nowOf($)
  await update($, fresh, raw => ({
    ...FRESH0,
    ...raw,
    lastAgentAt: at,
    windowFrom: at,
    steps: 0,
    stale: false,
    held: false,
    outstanding: -1,
    ignored: 0,
    turnUpdated: true,
  }))
}
