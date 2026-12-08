// Runbook: each runbook the session follows, a card with its steps. The pane's update tool sends them (a whole
// runbook adds or replaces it by id; { id, remove: true } takes it away); the service reads them as a hint.

import { PANE_STATUS } from '../../protocol/catalog.ts'

export const COMPONENTS = [
  { id: 'root', component: 'Column', children: { componentId: 'runbook', path: '/runbooks' } },
  { id: 'runbook', component: 'StageCard', children: { componentId: 'step', path: 'steps' } },
  { id: 'step', component: 'Row', children: ['item', 'waits'] },
  { id: 'item', component: 'ChecklistItem', label: { path: 'name' }, note: { path: 'note' } },
  { id: 'waits', component: 'Text', variant: 'waits', text: { path: 'waitsOn' } },
]

const str = v => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

function asStep(o) {
  const name = str(o?.name)
  return name === null ? null : { name, status: PANE_STATUS[o.status] ?? 'next', note: str(o.note), waitsOn: str(o.waitsOn) }
}

// The runbooks after one list of pane runbooks; returns a new map.
export function applyRunbooks(runbooks, list) {
  const next = { ...runbooks }
  for (const r of list) {
    const id = str(r?.id)
    if (id === null) continue
    if (r.remove === true) { delete next[id]; continue }
    next[id] = { id, title: str(r.title) ?? id, href: str(r.href), steps: (Array.isArray(r.steps) ? r.steps : []).map(asStep).filter(Boolean) }
  }
  return next
}
