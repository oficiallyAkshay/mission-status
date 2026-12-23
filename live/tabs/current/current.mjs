// Current: the session's open outcomes, and only those. An outcome that is done or ruled out leaves for /closed.
// While the installed pane runs, its update-tool calls reach the service in the hook payloads; they are read here as
// a hint (fixed rule 3) and drawn as one card per stage, so Current carries the pane's Progress: the goal, the
// stages, the items, the gates and the timers. Deterministic; no model.

import { PANE_STATUS } from '../../protocol/catalog.ts'
import { applyRunbooks } from '../runbook/runbook.mjs'

// The surface: the goal line, then one card per open outcome, drawn by its shape (page glue "Outcome").
export const COMPONENTS = [
  { id: 'root', component: 'Column', children: ['update', 'goal', 'outcomes'] },
  { id: 'update', component: 'Text', variant: 'update', text: { path: '/session/updateLine' } },
  { id: 'goal', component: 'Text', variant: 'goal', text: { path: '/session/goalLine' } },
  { id: 'outcomes', component: 'Column', children: { componentId: 'outcome', path: '/outcomes' } },
  { id: 'outcome', component: 'Outcome' },
]

const CLOSED = new Set(['done', 'ruled-out'])
export const isOpen = o => !CLOSED.has(o?.status)

// The most entries /closed keeps: the newest.
export const CLOSED_KEEP = 200

// Moves every finished outcome to /closed, once: a closed entry keeps its first time, and an outcome that opens
// again leaves /closed. Only the newest CLOSED_KEEP entries stay.
export function closeFinished(view, at) {
  const outcomes = {}
  const had = new Map(view.closed.map(c => [c.id, c]))
  const closed = []
  for (const o of Object.values(view.outcomes)) {
    if (isOpen(o)) outcomes[o.id] = o
    else closed.push(had.get(o.id) ?? { id: o.id, title: o.title, closedAt: at })
  }
  const kept = view.closed.filter(c => !outcomes[c.id] && !closed.some(x => x.id === c.id))
  return { ...view, outcomes, closed: [...kept, ...closed].slice(-CLOSED_KEEP) }
}

// ── The pane's update tool, read as a hint ──

export const PANE_UPDATE_TOOL = 'mcp__mission-status__update'
// The pane's stage templates (plugins/mission-status/hooks/model.ts); a test keeps the two the same.
export const STAGE_TEMPLATES = {
  feature: ['Plan', 'Build', 'Test', 'Deploy', 'Learn'],
  'product-loop': ['Plan', 'Build', 'Review', 'Deploy', 'Monitor', 'Iterate'],
  'bug-fix': ['Reproduce', 'Find cause', 'Fix', 'Test', 'Deploy'],
  incident: ['Detect', 'Triage', 'Mitigate', 'Root cause', 'Fix', 'Review'],
  research: ['Question', 'Gather', 'Analyze', 'Synthesize', 'Report'],
  design: ['Brief', 'Explore', 'Pick', 'Refine', 'Hand off'],
  'board-batch': ['Intake', 'Plan', 'Build', 'Review', 'Merge'],
  writing: ['Outline', 'Draft', 'Review', 'Publish'],
  migration: ['Plan', 'Dry run', 'Migrate', 'Verify', 'Clean up'],
  'plan-review': ['Intake', 'Draft', 'Review waves', 'Your rows', 'Hand off'],
}
// The view key that holds the pane's merged state between calls. The page never gets it (page/glue.mjs).
export const PANE_KEY = 'pane'
export const STAGE_ID = 'pane-stage-'

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = v => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const cap = s => s.charAt(0).toUpperCase() + s.slice(1)
// The pane's id rule and item states (plugins/mission-status/hooks/model.ts, idOf and keyOf).
const keyOf = text => {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}
export const idOf = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `item-${keyOf(name)}`
export const ITEM_STATES = ['done', 'now', 'next', 'failed', 'needs']

function asItem(o) {
  const name = str(o?.name)
  const phase = num(o?.phase)
  if (name === null || phase === undefined) return null
  const parent = str(o.parent)
  return { id: str(o.id) ?? idOf(name), phase: Math.round(phase), name: cap(name), status: ITEM_STATES.includes(o.status) ? o.status : 'next', parent: parent && cap(parent), note: str(o.note) && cap(str(o.note)) }
}

// A whole list replaces the items; a patch adds, removes or changes one by id; neither keeps them.
function itemsOf(old, args) {
  if (Array.isArray(args.patch)) {
    let next = [...old]
    for (const { op, ...fields } of args.patch.filter(isObj)) {
      if (op === 'add') { const x = asItem(fields); if (x) next.push(x); continue }
      const k = next.findIndex(x => x.id === str(fields.id))
      if (k < 0) continue
      if (op === 'remove') next = next.filter((_, j) => j !== k)
      else if (op === 'change') next[k] = asItem({ ...next[k], ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), id: next[k].id }) ?? next[k]
    }
    return next
  }
  return Array.isArray(args.items) ? args.items.map(asItem).filter(Boolean) : old
}

function asGate(o) {
  const when = str(o?.when)
  const phase = num(o?.phase)
  return when === null || phase === undefined ? null : { phase: Math.round(phase), when: cap(when), n: num(o.n), m: num(o.m), text: str(o.text) }
}

// One update call merged into the pane state, as the pane merges it: later calls send only what changed.
export function mergePane(old, args, at) {
  const custom = (Array.isArray(args.phases) ? args.phases : []).map(str).filter(Boolean).map(cap)
  const picked = typeof args.template === 'string' ? STAGE_TEMPLATES[args.template] : undefined
  const phases = custom.length >= 2 && custom.length <= 8 ? custom : (picked ?? old?.phases ?? STAGE_TEMPLATES.feature)
  const phase = Math.max(0, Math.min(phases.length, Math.round(num(args.phase) ?? old?.phase ?? 0)))
  const active = (Array.isArray(args.active) ? args.active : old?.active ?? []).map(num).filter(k => k !== undefined && k >= 0 && k < phases.length).map(Math.round)
  const gates = args.counts === undefined ? (old?.gates ?? []) : (Array.isArray(args.counts) ? args.counts : []).map(asGate).filter(Boolean)
  // An item in progress keeps the time it went in progress; a stage keeps the time the phase first reached it.
  const items = itemsOf(old?.items ?? [], args).map(x => {
    const was = old?.items.find(y => y.id === x.id)
    return { ...x, since: x.status === 'now' ? (was?.status === 'now' ? was.since : at) : null }
  })
  const same = old && old.phases.join('|') === phases.join('|')
  const starts = phases.map((_, k) => (k === phase || active.includes(k) ? (same && old.starts[k]) || at : k < phase && same ? old.starts[k] : null))
  return { phases, phase, active, gates, items, starts, at: old?.at ?? at }
}

const figure = g => g.text ?? (g.m === undefined ? String(g.n ?? '') : `${g.n ?? 0} of ${g.m}`)
const gateMet = g => (g.text !== undefined && g.text !== null ? /^(met|yes|done|approved|merged|passed)$/i.test(g.text) : g.m !== undefined && g.n !== undefined && g.n >= g.m)

// The pane's item rule, less the holds of `after` and the task list: needs, failed, a running child, done when every
// child is done, now runs while a turn runs and waits on nobody.
function itemStatus(x, kids, live) {
  if (x.status === 'failed') return 'failed'
  if (x.status === 'needs' || kids.includes('needs')) return 'needs'
  if (kids.includes('running')) return 'running'
  if (x.status === 'done') return kids.every(k => k === 'done') ? 'done' : 'open'
  if (x.status === 'now') return live ? 'running' : 'open'
  return kids.some(k => k !== 'next') ? 'open' : 'next'
}

// The pane's stage rule: needs, running, failed; finished work is done once its gates are met; the active stage runs
// while a turn runs.
function stageStatus(states, gates, position, live) {
  if (states.includes('needs')) return 'needs'
  if (states.includes('running')) return 'running'
  if (states.includes('failed')) return 'failed'
  const finished = states.length > 0 ? states.every(s => s === 'done') : position === 'passed'
  if (finished) return gates.length > 0 && !gates.every(gateMet) ? 'open' : 'done'
  if (position === 'active') return live ? 'running' : 'open'
  return states.some(s => s !== 'next') ? 'open' : 'next'
}

const word = s => (s === 'needs' ? PANE_STATUS.needs : s)

// The stage cards drawn from the pane state, in place of the ones before.
export function paneOutcomes(view) {
  const p = view[PANE_KEY]
  const outcomes = Object.fromEntries(Object.entries(view.outcomes).filter(([id]) => !id.startsWith(STAGE_ID)))
  if (!p) return { ...view, outcomes }
  const live = view.session.turnOpen && !view.session.waitingOn
  p.phases.forEach((title, k) => {
    const mine = p.items.filter(x => x.phase === k)
    const ids = new Set(mine.map(x => x.id))
    const named = (x, ref) => ref && (x.id === ref || x.name === ref || x.id === idOf(ref))
    const kidsOf = x => mine.filter(y => y !== x && named(x, y.parent))
    const states = new Map()
    const rowOf = (x, depth) => {
      const children = depth < 3 ? kidsOf(x).map(y => rowOf(y, depth + 1)) : []
      const s = itemStatus(x, children.map(c => states.get(c.id)), live)
      states.set(x.id, s)
      return { id: x.id, label: x.name, status: word(s), since: s === 'running' ? x.since ?? p.at : null, note: x.note, ...(children.length ? { children } : {}) }
    }
    const roots = mine.filter(x => !x.parent || !mine.some(y => y !== x && named(y, x.parent)))
    const rows = roots.map(x => rowOf(x, 0))
    for (const x of mine) if (!states.has(x.id)) rowOf(x, 3)
    const gates = p.gates.filter(g => g.phase === k)
    const position = k < p.phase && !p.active.includes(k) ? 'passed' : k === p.phase || p.active.includes(k) ? 'active' : 'ahead'
    const status = word(stageStatus([...ids].map(id => states.get(id)), gates, position, live))
    outcomes[`${STAGE_ID}${k}`] = {
      id: `${STAGE_ID}${k}`, title, status, shape: 'Checklist', rows,
      source: 'Read from the pane update', gate: gates.length ? gates.map(g => `${g.when}: ${gateMet(g) ? 'met' : figure(g) || 'not met'}`).join(' · ') : null,
      openedAt: p.starts[k] ?? p.at, updatedAt: view.session.lastEventAt,
    }
  })
  return { ...view, outcomes }
}

// One update-tool call read into the view: the goal line, the pane state and the runbooks.
export function applyPaneUpdate(view, args, at) {
  if (!isObj(args)) return view
  const session = 'goalLine' in args && (args.goalLine === null || str(args.goalLine)) ? { ...view.session, goalLine: str(args.goalLine) } : view.session
  const runbooks = Array.isArray(args.runbooks) ? applyRunbooks(view.runbooks, args.runbooks) : view.runbooks
  return { ...view, session, runbooks, [PANE_KEY]: mergePane(view[PANE_KEY] ?? null, args, at) }
}
