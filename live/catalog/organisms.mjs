// Organisms: whole parts of a tab, built from molecules and atoms. Each one drawn for an outcome reads the outcome's
// own fields (title, status, gate, columns, rows) when its component leaves them out (live/page/render.mjs).

import { columns, count, list, n, row, schema, statusIcon, statusWord, STATUSES, text, timer, z } from './kit.mjs'
import { checklistItem, decisionRow, hypothesisRow } from './molecules.mjs'

const OUTCOME = {
  title: z.string(), status: z.status(), gate: z.nullable(z.string()), source: z.nullable(z.string()),
  rows: z.array(row), columns,
}
const rowsSchema = schema(OUTCOME)

const STATUS_SET = new Set(STATUSES)
const rows = p => list(p.rows)

// A table's columns come from data: a writer adds a column by adding one { id, label }. The first column also
// carries the row's status mark, and a running row its timer.
function cellText(r, c) {
  return text(r.cells?.[c.id] ?? (c.id === 'label' ? r.label : ''))
}

function liveTable(p) {
  const cols = list(p.columns).length ? list(p.columns) : [{ id: 'label', label: 'Name' }]
  return n('table', 'ms-table', [
    n('thead', '', [n('tr', '', cols.map(c => n('th', '', [text(c.label)], { scope: 'col', 'data-col': c.id })))]),
    n('tbody', '', rows(p).map(r => n('tr', `ms-item-${r.status ?? 'open'}`, cols.map((c, i) => n('td', '', i === 0
      ? [n('span', 'ms-cell-head', [statusIcon(r.status), cellText(r, c), r.status === 'running' ? timer(r.since) : null])]
      : [cellText(r, c)], { 'data-col': c.id }))))),
  ])
}

// A grid of states: a cell whose value is a status word draws as its mark, any other value as text.
function cellGrid(p) {
  const cols = list(p.columns)
  return n('table', 'ms-grid', [
    n('thead', '', [n('tr', '', [n('th', '', [''], { scope: 'col' }), ...cols.map(c => n('th', '', [text(c.label)], { scope: 'col', 'data-col': c.id }))])]),
    n('tbody', '', rows(p).map(r => n('tr', '', [
      n('th', '', [text(r.label)], { scope: 'row' }),
      ...cols.map(c => {
        const v = r.cells?.[c.id]
        return n('td', '', [STATUS_SET.has(v) ? statusIcon(v) : text(v)], { 'data-col': c.id })
      }),
    ]))),
  ])
}

// Review rounds: each row is one wave with its count and its findings (children) below it.
function reviewWaves(p) {
  return n('ol', 'ms-waves', rows(p).map(r => n('li', `ms-wave ms-item-${r.status ?? 'open'}`, [
    n('div', 'ms-wave-head', [statusIcon(r.status), n('span', 'ms-label', [text(r.label)]), r.status === 'running' ? timer(r.since) : null, count(r.n, r.m, 'findings'), r.note ? n('span', 'ms-note', [text(r.note)]) : null]),
    list(r.children).length ? n('ul', 'ms-items', list(r.children).map(checklistItem)) : null,
  ])))
}

// A series of steps in order, the current one marked; reads left to right and wraps on a narrow pane.
function seriesStepper(p) {
  return n('ol', 'ms-steps', rows(p).map(r => n('li', `ms-step ms-item-${r.status ?? 'open'}`, [
    statusIcon(r.status),
    n('span', 'ms-label', [text(r.label)]),
    r.status === 'running' ? timer(r.since) : n('span', 'ms-note', [r.note ? text(r.note) : statusWord(r.status)]),
  ], r.status === 'running' ? { 'aria-current': 'step' } : {})))
}

// Bars for one number per row: the `value` column, or the first column that holds numbers. Each bar has its number
// as text beside it, so the bar is never the only way to read the value.
function chart(p) {
  const rs = rows(p)
  const cols = list(p.columns)
  const col = p.value ?? cols.find(c => rs.some(r => Number.isFinite(r.cells?.[c.id])))?.id
  const unit = cols.find(c => c.id === col)?.label ?? ''
  const values = rs.map(r => r.cells?.[col]).filter(Number.isFinite)
  const max = Math.max(...values, 0) || 1
  return n('figure', 'ms-chart', [
    p.title ? n('figcaption', 'ms-chart-title', [text(p.title), unit ? ` (${unit})` : '']) : null,
    values.length === 0 ? n('p', 'ms-note', ['no numbers to chart']) : null,
    ...rs.filter(r => Number.isFinite(r.cells?.[col])).map(r => n('div', 'ms-chart-row', [
      n('span', 'ms-label', [text(r.label)]),
      n('span', 'ms-chart-track', [n('span', `ms-chart-bar ms-chart-${r.status ?? 'open'}`, [], { style: `width:${Math.max(2, Math.round((100 * r.cells[col]) / max))}%` })], { 'aria-hidden': 'true' }),
      n('span', 'ms-count', [text(r.cells[col])]),
    ])),
  ])
}

const PR_TONE = { open: 'accent', draft: 'neutral', merged: 'good', closed: 'bad' }

function prCard(p) {
  const c = p.checks ?? {}
  const checkStatus = c.failed > 0 ? 'failed' : c.done === c.all && c.all > 0 ? 'done' : typeof c.runningSince === 'number' ? 'running' : 'waiting'
  return n('section', 'ms-card ms-pr', [
    n('header', 'ms-head', [
      n('span', `ms-chip ms-chip-${PR_TONE[p.state] ?? 'neutral'}`, [text(p.state)]),
      n('h3', 'ms-title', [text(p.title)]),
      n('span', 'ms-ref', [text(p.ref)]),
    ]),
    p.summary ? n('p', 'ms-summary', [text(p.summary)]) : null,
    n('div', 'ms-pr-facts', [
      typeof c.all === 'number' ? n('span', 'ms-pr-checks', [statusIcon(checkStatus), `${c.done} of ${c.all} checks`, c.failed ? n('span', 'ms-fail', [` · ${c.failed} failed`]) : null, checkStatus === 'running' ? timer(c.runningSince) : null]) : null,
      typeof p.added === 'number' ? n('span', 'ms-diff', [n('span', 'ms-add', [`+${p.added}`]), ' ', n('span', 'ms-del', [`−${p.deleted ?? 0}`]), ` in ${p.files ?? 0} files`]) : null,
      p.review ? n('span', 'ms-note', [text(p.review)]) : null,
      p.head ? n('span', 'ms-branch', [n('code', '', [text(p.head)]), ' → ', n('code', '', [text(p.base)])]) : null,
    ]),
  ], { 'aria-label': text(p.title) })
}

const listOf = (cls, item) => p => n('ul', `ms-items ${cls}`, rows(p).map(item))

export const ORGANISM_ENTRIES = [
  {
    name: 'StageCard', purpose: 'A card for one stage or outcome: its status, title and gate, with its parts inside.',
    schema: rowsSchema,
    draw: (p, kit) => {
      const inside = kit.children()
      return n('section', `ms-card ms-stage ms-item-${p.status ?? 'open'}`, [
        n('header', 'ms-head', [statusIcon(p.status), n('h3', 'ms-title', [text(p.title)]), n('span', 'ms-note', [statusWord(p.status)])]),
        p.gate ? n('p', 'ms-gate', [`Gate: ${text(p.gate)}`]) : null,
        ...(inside.length ? inside : rows(p).length ? [n('ul', 'ms-items', rows(p).map(checklistItem))] : []),
        p.source ? n('p', 'ms-source', [text(p.source)]) : null,
      ], { 'aria-label': text(p.title) })
    },
  },
  { name: 'LiveTable', purpose: 'A table of rows with columns from data, each row with its status: CI jobs, files, runs.', schema: rowsSchema, draw: liveTable },
  { name: 'CellGrid', purpose: 'A grid of states, rows by columns (repositories by checks): each cell a status mark or a value.', schema: rowsSchema, draw: cellGrid },
  { name: 'ReviewWaves', purpose: 'Review rounds in order, each with its count of findings and the findings below it.', schema: rowsSchema, draw: reviewWaves },
  { name: 'SeriesStepper', purpose: 'Steps of a series in order with the current one marked: a pipeline, a release.', schema: rowsSchema, draw: seriesStepper },
  { name: 'Chart', purpose: 'Bars for one number per row, each with its number: compare runtimes, sizes or counts.', schema: schema({ ...OUTCOME, value: z.string(60) }), draw: chart },
  {
    name: 'PRCard', purpose: 'One pull request: state, title, summary, checks, diff size, review and branches.',
    schema: schema({
      ref: z.string(200), title: z.string(), state: z.enum(['open', 'draft', 'merged', 'closed']), summary: z.nullable(z.string(300)),
      checks: z.object({ done: z.number(), all: z.number(), failed: z.number(), runningSince: z.nullable(z.number()) }, ['done', 'all', 'failed']),
      added: z.number(), deleted: z.number(), files: z.number(), review: z.nullable(z.string(200)), head: z.string(200), base: z.string(200), updatedAt: z.number(),
    }),
    draw: prCard,
  },
  { name: 'Checklist', purpose: 'A list of items to get done, nested where an item has parts.', schema: rowsSchema, draw: listOf('ms-checklist', checklistItem) },
  { name: 'Hypotheses', purpose: 'The hypotheses of an investigation, each with its verdict and evidence.', schema: rowsSchema, draw: listOf('ms-hypotheses', hypothesisRow) },
  { name: 'DecisionRows', purpose: 'The questions of a piece of work and the call made on each.', schema: rowsSchema, draw: listOf('ms-decisions', decisionRow) },
]
