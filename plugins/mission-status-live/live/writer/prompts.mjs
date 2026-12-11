// The writer prompts: one per WriterKind (live/protocol/writer.ts). Each asks for one JSON object and nothing else;
// validate.mjs checks it before it reaches the view.

import { ATOMS, BASIC, MOLECULES, ORGANISMS, PANE_STATUS } from '../protocol/catalog.ts'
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
that changed. shape is one of ${OUTCOME_SHAPES.join(', ')}, or {"template":"<saved template name>"}.
To add a card, return a new outcome. To add a column, add one {"id","label"} to columns and a cell with that id to each row.`,
  compose: `{"kind":"compose","template":{"name":"lower-case-words","level":"molecule"|"organism","rootId":"...","components":[...],"madeBy":"model","madeAt":0,"uses":0}}
Each component is {"id","component":"<catalog name>", props...}. A prop is a literal or {"path":"<relative JSON Pointer>"},
read against the outcome the template is drawn for (for example {"path":"title"}). Children are a list of ids, or
{"componentId":"...","path":"rows"} to repeat one component for each row. Use only these components:
basic ${BASIC.join(', ')}; atoms ${ATOMS.join(', ')}; molecules ${MOLECULES.join(', ')}; organisms ${ORGANISMS.join(', ')}.`,
  summary: `{"kind":"summary","ref":"<the pull request ref>","text":"<one sentence, at most 300 characters>"}`,
}

const TASKS = {
  timeline: 'Group the new events into timeline entries. Give each one verb and a one-line title.',
  current: 'Rewrite the open outcomes of this session from the transcript and the facts. Close an outcome that is met.',
  compose: 'An outcome has a shape no organism or saved template fits. Compose a template from catalog parts that draws it.',
  summary: 'Write a one-sentence summary of the pull request.',
}

// request: a WriterRequest. templates: the store's list, most used first. extra: text the caller adds (the outcome to
// compose for, the pull request to summarise).
export function buildPrompt(request, { templates = [], extra = null } = {}) {
  const { kind, view } = request
  if (!SHAPES[kind]) throw new Error(`no prompt for writer kind ${kind}`)
  const events = request.events.slice(-MAX_EVENTS).map(e => ({ kind: e.kind, at: e.at, tool: e.tool, ref: e.ref }))
  const parts = [
    TASKS[kind],
    RULES,
    `Output shape:\n${SHAPES[kind]}`,
    kind === 'current' || kind === 'compose'
      ? `Saved templates, most used first: ${templates.map(t => `${t.name} (${t.level})`).join(', ') || 'none'}.`
      : null,
    kind === 'current' ? `Open outcomes now:\n${JSON.stringify(Object.values(view.outcomes ?? {}))}` : null,
    kind === 'timeline' ? `Last entries:\n${JSON.stringify((view.timeline ?? []).slice(-5))}` : null,
    `Goal: ${view.session?.goalLine ?? 'not stated'}`,
    `New events:\n${JSON.stringify(events)}`,
    request.transcriptTail ? `Transcript, last part:\n${request.transcriptTail.slice(-MAX_TAIL)}` : null,
    extra,
  ]
  return parts.filter(Boolean).join('\n\n')
}

// A pick-one question for the Decider.
export function buildChoicePrompt(question, options, state) {
  return `${question}\nPick exactly one of: ${options.map(o => JSON.stringify(o)).join(', ')}.
Answer with one JSON object and nothing else: {"pick":"<one option>","confidence":<0 to 1>}.
State:\n${String(state).slice(0, MAX_TAIL)}`
}
