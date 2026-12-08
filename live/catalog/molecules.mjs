// Molecules: one row each, built from atoms. The row fields are OutcomeRow's (live/protocol/view.ts), so an organism
// drawn for an outcome passes each of its rows straight in.

import { count, list, n, ROW_SHAPE, schema, statusIcon, statusWord, text, timer, z } from './kit.mjs'

const rowSchema = schema(ROW_SHAPE)

const live = r => (r.status === 'running' ? timer(r.since) : null)
const note = r => (r.note ? n('span', 'ms-note', [text(r.note)]) : null)

export function checklistItem(r) {
  return n('li', `ms-item ms-item-${r.status ?? 'open'}`, [
    statusIcon(r.status),
    n('span', 'ms-label', [text(r.label)]),
    live(r),
    count(r.n, r.m),
    note(r),
    list(r.children).length ? n('ul', 'ms-items', list(r.children).map(checklistItem)) : null,
  ])
}

// A hypothesis reads its status as a verdict.
const VERDICT = { open: 'untested', running: 'testing', done: 'confirmed', 'ruled-out': 'ruled out', failed: 'test failed', waiting: 'waiting', next: 'next', 'needs-you': 'needs you' }
const VERDICT_TONE = { running: 'accent', done: 'good', 'ruled-out': 'neutral', failed: 'bad', 'needs-you': 'warn', waiting: 'warn' }

export function hypothesisRow(r) {
  return n('li', `ms-item ms-hyp ms-item-${r.status ?? 'open'}`, [
    statusIcon(r.status),
    n('span', 'ms-label', [text(r.label)]),
    n('span', `ms-chip ms-chip-${VERDICT_TONE[r.status] ?? 'neutral'}`, [VERDICT[r.status] ?? 'untested']),
    live(r),
    note(r),
  ])
}

// A question and the call made on it (the note); an open one says what it waits for.
export function decisionRow(r) {
  const decided = r.status === 'done'
  return n('li', `ms-item ms-decision ms-item-${r.status ?? 'open'}`, [
    statusIcon(r.status),
    n('span', 'ms-label', [text(r.label)]),
    n('span', decided ? 'ms-call' : 'ms-note', [decided ? text(r.note) || 'decided' : r.note ? text(r.note) : statusWord(r.status)]),
  ])
}

// A check (a CI job, a test, a gate): its name, its time and its first failing line.
export function checkRow(r) {
  return n('li', `ms-item ms-check-row ms-item-${r.status ?? 'open'}`, [
    statusIcon(r.status),
    n('span', 'ms-label', [text(r.label)]),
    live(r),
    count(r.n, r.m),
    r.note ? n('span', r.status === 'failed' ? 'ms-note ms-fail' : 'ms-note', [text(r.note)]) : null,
  ])
}

// One timeline entry: its verb, title, time and tally. An entry with lines opens to show them.
function itemsOf(items) {
  return n('ul', 'ms-lines', list(items).map(i => n('li', '', [text(i.text), list(i.items).length ? itemsOf(i.items) : null])))
}

export function timelineEntry(p) {
  const at = Number.isFinite(p.at) ? new Date(p.at) : null
  const head = [
    n('span', 'ms-chip ms-chip-accent ms-verb', [text(p.verb)]),
    n('span', 'ms-label', [text(p.title)]),
    at ? n('time', 'ms-at', [at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })], { datetime: at.toISOString() }) : null,
    p.tally ? n('span', 'ms-count', [text(p.tally)]) : null,
  ]
  const lines = list(p.items)
  return n('li', 'ms-entry', [lines.length ? n('details', '', [n('summary', 'ms-entry-head', head), itemsOf(lines)]) : n('div', 'ms-entry-head', head)])
}

const line = z.lazy(() => z.object({ text: z.string(), items: z.array(line, 50) }, ['text']))
const VERBS = ['Brief', 'Correction', 'Ruling', 'Research', 'Investigate', 'Reproduce', 'Measure', 'Plan', 'Review', 'Build', 'Fix', 'File', 'Merge', 'Monitor', 'Learn', 'Detour', 'Result', 'Wrap up']

export const MOLECULE_ENTRIES = [
  { name: 'ChecklistItem', purpose: 'One item of a checklist with its status, time, count and note; items may nest.', schema: rowSchema, draw: checklistItem },
  { name: 'HypothesisRow', purpose: 'One hypothesis and its verdict (testing, confirmed, ruled out) with the evidence.', schema: rowSchema, draw: hypothesisRow },
  { name: 'DecisionRow', purpose: 'One question and the call made on it, or what it waits for.', schema: rowSchema, draw: decisionRow },
  { name: 'CheckRow', purpose: 'One check (a CI job, a test, a gate) with its time and its first failing line.', schema: rowSchema, draw: checkRow },
  {
    name: 'TimelineEntry', purpose: 'One entry of the timeline: a verb, a title, its time and tally; opens to its lines.',
    schema: schema({ id: z.string(120), verb: z.enum(VERBS), title: z.string(), at: z.number(), tally: z.nullable(z.string(120)), items: z.array(line, 50), refs: z.array(z.string(120), 20) }),
    draw: timelineEntry,
  },
]
