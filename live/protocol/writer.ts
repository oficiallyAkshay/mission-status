// Model writers: when the service runs them, what they get, what they return. Version 1.

import type { NormalizedEvent } from './events'
import type { Outcome, TimelineEntry, ViewModel } from './view'

export type WriterKind =
  | 'timeline' // group new events into entries, pick a verb and a title
  | 'current' // rewrite open outcomes from the transcript and facts: a new outcome is a new card, a new column a new entry in its columns

// Triggers (live/service/server.mjs), only for a session with a page open and an app with a writer command (Claude
// Code, Codex, Gemini CLI): timeline at each turn.end and at most once in 2 min while events arrive; current at each
// turn.end and at most once in 2 min while a turn is open. One writer of each kind per session at a time: a new
// trigger while one runs is held, and a run that takes more than 90 s is stopped and its result dropped.
export interface WriterRequest {
  kind: WriterKind
  session: string
  app: string
  // Events since the last run of this kind, already redacted.
  events: NormalizedEvent[]
  // The view as it stands, so the writer changes only what moved.
  view: ViewModel
  transcriptTail: string | null
}

export type WriterResult =
  | { kind: 'timeline'; append: TimelineEntry[] }
  | { kind: 'current'; outcomes: Outcome[]; closed: string[] }

// Every writer process (claude -p, codex exec, gemini -p) runs with this set. Every hook, the adapter mod and the
// shim return at once when it is set, so a writer never starts a session view or another writer.
export const WRITER_ENV = 'MS_LIVE_WRITER'
