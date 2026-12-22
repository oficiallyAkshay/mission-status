// The writer prompts: one per WriterKind (live/protocol/writer.ts). Each asks for one JSON object and nothing else;
// validate.mjs checks it before it reaches the view.

import { PANE_STATUS } from '../protocol/catalog.ts'
import { OUTCOME_SHAPES, VERBS } from '../protocol/view.ts'

const STATUS_WORDS = [...new Set(Object.values(PANE_STATUS))].join(', ')
const MAX_EVENTS = 80
const MAX_TAIL = 6000

const RULES = `Answer with one JSON object and nothing else: no prose, no code fence.
Status words: ${STATUS_WORDS}. Times are milliseconds since the epoch.
Write plain English. Never copy a secret, a token, a password or a key into the output.`

const SHAPES = {
  timeline: `{"kind":"timeline","append":[{"id":"...","verb":"<one of the verbs>","title":"...","at":0,"tally":"9 reads"|null,"items":[{"text":"..."}]}]}
Verbs: ${VERBS.join(', ')}. Append only entries for the new events; never rewrite an earlier entry.`,
  current: `{"kind":"current","outcomes":[<Outcome>],"closed":["<outcome id>"]}
Outcome: {"id","title","status","shape","columns"?:[{"id","label"}],"rows":[{"id","label","status","since":null,"note":null,"n"?,"m"?,"cells"?:{"<column id>":"..."},"children"?:[]}],"source":null,"gate":null,"openedAt":0,"updatedAt":0}
Name each outcome as a state of the person's world ("14 memory files hold the new rule"). Return only the outcomes
that changed. shape is one of ${OUTCOME_SHAPES.join(', ')}.
To add a card, return a new outcome. To add a column, add one {"id","label"} to columns and a cell with that id to each row.
A card with columns draws every one of them: a LiveTable or a CellGrid as it is, a Chart with one column of numbers as bars, and a card of any other shape as a table with the row label first, then your columns.`,
}

const TASKS = {
  timeline: 'Group the new events into timeline entries. Give each one verb and a one-line title.',
  current: 'Rewrite the open outcomes of this session from the transcript and the facts. Close an outcome that is met.',
}

// request: a WriterRequest.
export function buildPrompt(request) {
  const { kind, view } = request
  if (!SHAPES[kind]) throw new Error(`no prompt for writer kind ${kind}`)
  const events = request.events.slice(-MAX_EVENTS).map(e => ({ kind: e.kind, at: e.at, tool: e.tool, ref: e.ref }))
  const parts = [
    TASKS[kind],
    RULES,
    `Output shape:\n${SHAPES[kind]}`,
    kind === 'current' ? `Open outcomes now:\n${JSON.stringify(Object.values(view.outcomes ?? {}))}` : null,
    kind === 'timeline' ? `Last entries:\n${JSON.stringify((view.timeline ?? []).slice(-5))}` : null,
    `Goal: ${view.session?.goalLine ?? 'not stated'}`,
    `New events:\n${JSON.stringify(events)}`,
    request.transcriptTail ? `Transcript, last part:\n${request.transcriptTail.slice(-MAX_TAIL)}` : null,
  ]
  return parts.filter(Boolean).join('\n\n')
}

