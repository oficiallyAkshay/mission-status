// Timeline: the session's entries in order, each with exactly one verb. Entries are only appended: one already
// there is never rewritten, and an entry with an id seen before or a verb outside VERBS is dropped.

import { VERBS } from '../../protocol/view.ts'

export const COMPONENTS = [
  { id: 'root', component: 'List', children: { componentId: 'entry', path: '/timeline' } },
  { id: 'entry', component: 'TimelineEntry' },
]

const VERB_SET = new Set(VERBS)

// The timeline after a writer's append; the new entries go after the old ones, in time order.
export function appendEntries(timeline, append) {
  const seen = new Set(timeline.map(e => e.id))
  const fresh = []
  for (const e of append) {
    if (!VERB_SET.has(e?.verb) || seen.has(e.id)) continue
    seen.add(e.id)
    fresh.push(e)
  }
  return [...timeline, ...fresh.sort((a, b) => a.at - b.at)]
}
