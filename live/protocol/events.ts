// One event shape for every coding app. Each app's hooks map their own event to this (live/adapters, WS6).
// Version 1. A change here is a pull request every workstream owner sees (docs/live-view-plan.md).
// Coverage: Claude Code gives every kind below; COVERAGE at the end of this file says what each other app gives and
// lacks. Consumers must work without the kinds an app lacks. The service redacts input and output at ingest (api.ts).

export type AppId = 'claude' | 'codex' | 'gemini' | 'cursor' | 'copilot'

export type EventKind =
  | 'session.start'
  | 'session.end'
  | 'prompt' // the person sent a message
  | 'tool.pre'
  | 'tool.post'
  | 'tool.fail'
  | 'turn.end' // the agent stopped and waits for the person
  | 'subagent.start'
  | 'subagent.stop'
  | 'task.created'
  | 'task.done'
  | 'compact'
  | 'notify' // the app asks for the person (permission, idle, needs input)

export interface NormalizedEvent {
  v: 1
  app: AppId
  // The app's own session id, as its hooks give it (Cursor: conversation_id).
  session: string
  kind: EventKind
  // Milliseconds since the epoch, stamped by the service on receipt when the app gives none.
  at: number
  cwd: string | null
  // Path to the app's transcript file, when the hook gives one.
  transcript: string | null
  tool?: string
  // Tool input, as the app gives it. Truncated by the service to 16 KiB.
  input?: unknown
  // Tool output or error text. Truncated by the service to 4 KiB.
  output?: unknown
  // Subagent or task id, when the event has one.
  ref?: string
  // The app's own event name, kept for debugging.
  source: string
}

// What each other app's hooks give (live/adapters/<app>/map.mjs, from the app's own hook reference) and lack.
// `verified` turns true only after one real session of the app fed the service and opened the view.
export interface Coverage {
  verified: boolean
  gives: EventKind[]
  lacks: EventKind[]
  note: string
}

const NOT_RUN = 'Mapped from the hook reference; not yet run in a real session.'

export const COVERAGE: Record<Exclude<AppId, 'claude'>, Coverage> = {
  codex: {
    verified: false,
    gives: ['session.start', 'session.end', 'prompt', 'tool.pre', 'tool.post', 'turn.end', 'subagent.start', 'subagent.stop', 'compact', 'notify'],
    lacks: ['tool.fail', 'task.created', 'task.done'],
    note: `${NOT_RUN} A failed tool shows as tool.post; notify is a permission request only.`,
  },
  gemini: {
    verified: false,
    gives: ['session.start', 'session.end', 'prompt', 'tool.pre', 'tool.post', 'tool.fail', 'turn.end', 'compact', 'notify'],
    lacks: ['subagent.start', 'subagent.stop', 'task.created', 'task.done'],
    note: `${NOT_RUN} Tool events carry no call id, so no ref.`,
  },
  cursor: {
    verified: false,
    gives: ['session.start', 'session.end', 'prompt', 'tool.pre', 'tool.post', 'tool.fail', 'turn.end', 'subagent.start', 'subagent.stop', 'compact'],
    lacks: ['task.created', 'task.done', 'notify'],
    note: `${NOT_RUN} The older hooks give no session start or end and no tool result; whether the Cursor CLI runs hooks is not checked.`,
  },
  copilot: {
    verified: false,
    gives: ['session.start', 'session.end', 'prompt', 'tool.pre', 'tool.post', 'tool.fail', 'turn.end', 'subagent.start', 'subagent.stop', 'compact', 'notify'],
    lacks: ['task.created', 'task.done'],
    note: `${NOT_RUN} Tool events carry no call id, so no ref; only some events give a transcript path.`,
  },
}
