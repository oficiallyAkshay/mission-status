// Runtime glue between the view model (live/protocol/view.ts) and the page: the fixed component list of each tab's
// surface, the A2UI messages that set a surface up and feed it data, and how a checked writer result changes the
// view. The component lists never name an outcome, a column or a template: those come in as data, so a writer's
// new card, new column or new composed part draws with no new HTML and no new components. It runs in the service
// (Node), so it reads the protocol directly.

import { A2UI_VERSION, CATALOG_ID } from '../protocol/view.ts'

const version = `v${A2UI_VERSION}`

export const surfaceId = (session, tab) => `${session}:${tab}`

// Each tab's components. Bindings are A2UI JSON Pointer paths into the view model.
export const TAB_COMPONENTS = {
  current: [
    { id: 'root', component: 'Column', children: ['goal', 'outcomes'] },
    { id: 'goal', component: 'Text', variant: 'goal', text: { path: '/session/goalLine' } },
    { id: 'outcomes', component: 'Column', children: { componentId: 'outcome', path: '/outcomes' } },
    { id: 'outcome', component: 'Outcome' },
  ],
  timeline: [
    { id: 'root', component: 'List', children: { componentId: 'entry', path: '/timeline' } },
    { id: 'entry', component: 'TimelineEntry' },
  ],
  prs: [
    { id: 'root', component: 'Column', children: { componentId: 'pr', path: '/prs' } },
    { id: 'pr', component: 'PRCard' },
  ],
  watches: [
    { id: 'root', component: 'List', children: { componentId: 'watch', path: '/watches' } },
    { id: 'watch', component: 'ChecklistItem', label: { path: 'name' }, note: { path: 'last' } },
  ],
  runbook: [
    { id: 'root', component: 'Column', children: { componentId: 'runbook', path: '/runbooks' } },
    { id: 'runbook', component: 'StageCard', children: { componentId: 'step', path: 'steps' } },
    { id: 'step', component: 'ChecklistItem', label: { path: 'name' }, note: { path: 'note' } },
  ],
}

// The messages that open a tab's surface and draw the view in it.
export function openSurface(session, tab, view) {
  const id = surfaceId(session, tab)
  return [
    { version, createSurface: { surfaceId: id, catalogId: CATALOG_ID } },
    { version, updateComponents: { surfaceId: id, components: TAB_COMPONENTS[tab] } },
    { version, updateDataModel: { surfaceId: id, path: '/', value: view } },
  ]
}

// Only the top-level paths of the view that changed, one updateDataModel each.
export function dataUpdates(session, tab, before, after) {
  const id = surfaceId(session, tab)
  return Object.keys(after)
    .filter(k => JSON.stringify(before?.[k]) !== JSON.stringify(after[k]))
    .map(k => ({ version, updateDataModel: { surfaceId: id, path: `/${k}`, value: after[k] } }))
}

// A checked writer result applied to the view; returns a new view. A compose result adds its template.
export function applyResult(view, result) {
  const next = { ...view }
  if (result.kind === 'current') {
    const outcomes = { ...view.outcomes }
    for (const o of result.outcomes) outcomes[o.id] = o
    const closedAt = Date.now()
    const closed = [...view.closed]
    for (const id of result.closed) {
      if (outcomes[id]) closed.push({ id, title: outcomes[id].title, closedAt })
      delete outcomes[id]
    }
    next.outcomes = outcomes
    next.closed = closed
  } else if (result.kind === 'timeline') {
    next.timeline = [...view.timeline, ...result.append]
  } else if (result.kind === 'compose') {
    next.templates = { ...view.templates, [result.template.name]: result.template }
  } else if (result.kind === 'summary') {
    const pr = view.prs[result.ref]
    if (pr) next.prs = { ...view.prs, [result.ref]: { ...pr, summary: result.text } }
  }
  return next
}
