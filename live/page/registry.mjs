// The component registry: one draw function for each name in the "mission-status/v1" catalog
// (live/protocol/catalog.ts), plus "Outcome", the page's own glue that draws one open outcome by its shape.
// These are plain fallback drawings; the catalog's own elements (live/catalog/) replace them by name with
// register(), and no surface or data changes when they do.
//
// A draw function gets (props, kit, scope) and returns a node { tag, attrs, children } (render.mjs).

const n = (tag, cls, children = [], attrs = {}) => ({ tag, attrs: { class: cls || null, ...attrs }, children: children.filter(c => c != null && c !== '') })
const text = v => (v == null ? '' : String(v))
const list = v => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [])

function statusIcon(status) {
  return n('span', `ms-status ms-status-${text(status) || 'open'}`, [], { role: 'img', 'aria-label': text(status) || 'open' })
}

// A running row ticks in the page from its start time: the shell updates every <time data-since> each second.
function timer(since) {
  return typeof since === 'number' ? n('time', 'ms-timer', [], { 'data-since': since }) : null
}

function rowsOf(props) {
  return list(props.rows).map(r => checklistItem(r))
}

function checklistItem(r) {
  return n('li', 'ms-item', [
    statusIcon(r.status),
    n('span', 'ms-label', [text(r.label)]),
    r.status === 'running' ? timer(r.since) : null,
    typeof r.n === 'number' && typeof r.m === 'number' ? n('span', 'ms-count', [`${r.n} of ${r.m}`]) : null,
    r.note ? n('span', 'ms-note', [text(r.note)]) : null,
    list(r.children).length ? n('ul', 'ms-items', list(r.children).map(checklistItem)) : null,
  ])
}

// A table whose columns come from data: a writer adds a column by adding one { id, label } to `columns`.
function table(props, cls) {
  const cols = list(props.columns)
  return n('table', cls, [
    n('thead', '', [n('tr', '', cols.map(c => n('th', '', [text(c.label)], { scope: 'col', 'data-col': c.id })))]),
    n('tbody', '', list(props.rows).map(r => n('tr', '', cols.map(c => n('td', '', [text(r.cells?.[c.id] ?? (c.id === 'label' ? r.label : ''))], { 'data-col': c.id }))))),
  ])
}

// The one rule for a card with columns: a column a writer adds is never lost. LiveTable and CellGrid draw every
// column, and Chart draws one column of numbers; a card with columns of any other shape draws as a LiveTable.
function drawsColumns(o) {
  const cols = list(o.columns)
  if (cols.length === 0 || o.shape === 'LiveTable' || o.shape === 'CellGrid') return true
  return o.shape === 'Chart' && cols.length === 1 && list(o.rows).every(r => Number.isFinite(r.cells?.[cols[0].id]))
}

// The card as a table: the row's label first (with its status mark), then the writer's columns, then the notes when
// a row has one. A sub-row follows its parent as a row of its own.
function asTable(o) {
  const flat = rs => list(rs).flatMap(r => [r, ...flat(r.children)])
  const rows = flat(o.rows)
  const has = id => list(o.columns).some(c => c.id === id)
  const columns = [
    ...(has('label') ? [] : [{ id: 'label', label: 'Name' }]),
    ...list(o.columns),
    ...(!has('note') && rows.some(r => r.note) ? [{ id: 'note', label: 'Note' }] : []),
  ]
  return { ...o, columns, rows: rows.map(r => (r.note && !has('note') ? { ...r, cells: { ...r.cells, note: r.note } } : r)) }
}

const container = cls => (p, kit) => n('div', cls, kit.children())

const DEFAULTS = {
  // Basic components, re-exported under the catalog's own id.
  // A Text with an https address in `href` is a link that opens in a new tab: the PR card's number.
  Text: p => (/^https:\/\//.test(text(p.href))
    ? n('a', `ms-text${p.variant ? ` ms-text-${p.variant}` : ''}`, [text(p.text)], { href: text(p.href), target: '_blank', rel: 'noopener noreferrer' })
    : n('span', `ms-text${p.variant ? ` ms-text-${p.variant}` : ''}`, [text(p.text)])),
  Icon: p => n('span', 'ms-icon', [], { 'data-icon': text(p.name), 'aria-hidden': 'true' }),
  Row: container('ms-row'),
  Column: container('ms-column'),
  List: (p, kit) => n('ul', 'ms-list', kit.children().map(c => n('li', '', [c]))),
  Card: container('ms-card'),
  Tabs: container('ms-tabs'),
  Divider: () => n('hr', 'ms-divider'),
  Modal: container('ms-modal'),
  Button: (p, kit) => n('button', 'ms-button', [text(p.label), ...kit.children()], { type: 'button', 'data-action': p.action ? text(p.action) : null }),
  CheckBox: p => n('input', 'ms-check', [], { type: 'checkbox', checked: p.value ? 'checked' : null, disabled: 'disabled', 'aria-label': text(p.label) }),
  // Atoms.
  StatusIcon: p => statusIcon(p.status),
  Timer: p => timer(p.since),
  Count: p => n('span', 'ms-count', [typeof p.m === 'number' ? `${text(p.n)} of ${p.m}` : text(p.n)]),
  Sparkline: p => n('span', 'ms-sparkline', [], { 'data-series': list(p.series).join(','), role: 'img', 'aria-label': 'trend' }),
  Chip: p => n('span', 'ms-chip', [text(p.text ?? p.label)]),
  // Molecules.
  ChecklistItem: p => checklistItem(p),
  HypothesisRow: p => checklistItem(p),
  DecisionRow: p => checklistItem(p),
  CheckRow: p => checklistItem(p),
  TimelineEntry: p => n('li', 'ms-entry', [n('span', 'ms-verb', [text(p.verb)]), n('span', 'ms-label', [text(p.title)]), p.tally ? n('span', 'ms-count', [text(p.tally)]) : null]),
  // Organisms.
  StageCard: (p, kit) => n('section', 'ms-card ms-stage', [
    n('header', 'ms-head', [statusIcon(p.status), n('h3', 'ms-title', [text(p.title)])]),
    p.gate ? n('p', 'ms-gate', [text(p.gate)]) : null,
    ...kit.children(),
  ]),
  LiveTable: p => table(p, 'ms-table'),
  CellGrid: p => table(p, 'ms-grid'),
  ReviewWaves: p => n('ol', 'ms-waves', rowsOf(p)),
  SeriesStepper: p => n('ol', 'ms-steps', rowsOf(p)),
  Chart: p => n('div', 'ms-chart', [], { role: 'img', 'aria-label': text(p.title), 'data-rows': JSON.stringify(list(p.rows).map(r => [r.label, r.cells ?? null])) }),
  PRCard: p => n('section', 'ms-card ms-pr', [n('h3', 'ms-title', [text(p.title)]), n('span', 'ms-chip', [text(p.state)])]),
  Checklist: p => n('ul', 'ms-items', rowsOf(p)),
  Hypotheses: p => n('ul', 'ms-items', rowsOf(p)),
  DecisionRows: p => n('ul', 'ms-items', rowsOf(p)),

  // Page glue: one open outcome in a stage card, its body drawn by its shape, an organism name or a saved template.
  // A running outcome's timer ticks from when it opened.
  Outcome: (p, kit, scope) => {
    const shape = scope?.shape
    const body = typeof shape !== 'string' ? (shape && typeof shape === 'object' ? kit.template(text(shape.template), scope) : null)
      : drawsColumns(scope) ? kit.part(shape, scope) : kit.part('LiveTable', asTable(scope))
    return n('section', 'ms-card ms-stage', [
      n('header', 'ms-head', [statusIcon(scope?.status), n('h3', 'ms-title', [text(scope?.title)]), scope?.status === 'running' ? timer(scope.openedAt) : null]),
      scope?.gate ? n('p', 'ms-gate', [text(scope.gate)]) : null,
      body,
      scope?.source ? n('p', 'ms-source', [text(scope.source)]) : null,
    ], { 'data-outcome': text(scope?.id) })
  },
}

export function createRegistry() {
  const draws = { ...DEFAULTS }
  return {
    draws,
    register(name, draw) {
      if (typeof draw !== 'function') throw new TypeError(`register(${name}): draw must be a function`)
      draws[name] = draw
    },
  }
}
