// The view a session's events give with no model (fixed rule 1): the session line, and one Current card that lists
// the session's tool calls and helpers as they run, and the pane's stages read
// from its update calls (live/tabs/current/). Writers (live/writer) add the rest later.

import { applyPaneUpdate, closeFinished, PANE_KEY, PANE_UPDATE_TOOL, paneOutcomes } from '../tabs/current/current.mjs'

export const ACTIVITY = 'activity'
const KEEP_ROWS = 30

export function emptyView(app, at) {
  return {
    session: { app, title: null, goalLine: null, startedAt: at, turnOpen: false, waitingOn: null, lastEventAt: at },
    outcomes: {}, closed: [], timeline: [], prs: {}, watches: {}, runbooks: {}, templates: {},
  }
}

const base = p => String(p).split('/').pop()
const firstLine = (s, n = 120) => String(s).split('\n').find(l => l.trim())?.trim().slice(0, n) ?? ''

// One short line for a tool call: a Bash description or command, a file's base name, a pattern, a URL.
export function brief(tool, input) {
  const i = input && typeof input === 'object' ? input : {}
  const said = i.description ?? i.command ?? (i.file_path && base(i.file_path)) ?? (i.path && base(i.path)) ?? i.pattern ?? i.query ?? i.url ?? i.prompt
  return said ? `${tool}: ${firstLine(said, 100)}` : String(tool)
}

function withRow(view, at, change) {
  const was = view.outcomes[ACTIVITY]
  const rows = change(was ? was.rows : [])
  const card = {
    id: ACTIVITY, title: 'Tool calls and helpers in this session', status: view.session.turnOpen ? 'running' : 'waiting',
    shape: 'Checklist', rows: rows.slice(-KEEP_ROWS), source: 'Read from the session hooks', gate: null,
    openedAt: was ? was.openedAt : at, updatedAt: at,
  }
  return { ...view, outcomes: { ...view.outcomes, [ACTIVITY]: card } }
}

const ended = status => (rows, ref) => rows.map(r => (r.id === ref && r.status === 'running' ? { ...r, status, since: null } : r))

// One event folded into the view; returns a new view.
export function fold(view, e) {
  let v = { ...view, session: { ...view.session, lastEventAt: e.at } }
  const s = v.session
  switch (e.kind) {
    case 'session.start': s.startedAt = Math.min(s.startedAt, e.at); break
    case 'prompt':
      s.turnOpen = true; s.waitingOn = null
      if (!s.goalLine && typeof e.input === 'string' && firstLine(e.input)) s.goalLine = firstLine(e.input)
      break
    case 'turn.end': s.turnOpen = false; s.waitingOn = 'you'; break
    case 'notify': s.waitingOn = 'you'; break
    case 'session.end': s.turnOpen = false; s.waitingOn = null; break
    case 'tool.pre': {
      s.turnOpen = true; s.waitingOn = null
      if (e.tool === PANE_UPDATE_TOOL) v = applyPaneUpdate(v, e.input, e.at)
      const id = e.ref ?? `${e.tool}-${e.at}`
      v = withRow(v, e.at, rows => [...rows.filter(r => r.id !== id), { id, label: brief(e.tool, e.input), status: 'running', since: e.at, note: null }])
      break
    }
    case 'tool.post': if (e.ref) v = withRow(v, e.at, rows => ended('done')(rows, e.ref)); break
    case 'tool.fail': if (e.ref) v = withRow(v, e.at, rows => ended('failed')(rows, e.ref)); break
    case 'subagent.start': {
      const id = `agent-${e.ref ?? e.at}`
      v = withRow(v, e.at, rows => [...rows.filter(r => r.id !== id), { id, label: 'Helper', status: 'running', since: e.at, note: null }])
      break
    }
    case 'subagent.stop': if (e.ref) v = withRow(v, e.at, rows => ended('done')(rows, `agent-${e.ref}`)); break
  }
  const card = v.outcomes[ACTIVITY]
  if (card) v = { ...v, outcomes: { ...v.outcomes, [ACTIVITY]: { ...card, status: s.turnOpen ? 'running' : 'waiting' } } }
  return closeFinished(v[PANE_KEY] ? paneOutcomes(v) : v, e.at)
}
