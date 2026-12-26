// panel: the panel this gate comes from (panels.ts panelGates); the agent's own gates have none.
export type Count = { label: string; when?: string; n?: number; m?: number; text?: string; phase?: number; href?: string; hrefLabel?: string; panel?: string }
// A panel on the Dashboard tab: its raw values, as sent (panels.ts works out the rest). stage: the name of the stage it
// gates. A null value is not measured.
export type PanelKind = 'counter' | 'progress' | 'table' | 'board'
export type PanelState = 'up' | 'degraded' | 'down'
export type PanelPart = { name: string; n: number | null; m: number }
export type PanelRow = { name: string; values: (number | null)[] }
export type PanelThing = { name: string; state: PanelState | null }
// to minus from, or that as a percent of from.
export type PanelDerived = { name: string; op: 'difference' | 'percent'; from: string; to: string }
export type Panel = { id: string; kind: PanelKind; title: string; stage: string | null; better: 'lower' | 'higher' | null; value?: number | null; of?: number | null; prev?: number | null; parts?: PanelPart[]; columns?: string[]; rows?: PanelRow[]; derived?: PanelDerived | null; total?: boolean | string[]; things?: PanelThing[] }
export type ItemStatus = 'done' | 'now' | 'next' | 'failed' | 'needs'
// id: the agent's stable id for its item (from the name when the agent sends none). The task-list steps are the
// pane's own items, kept apart in `tasks`: no agent write deletes them.
export type Item = { id?: string; phase: number; name: string; status: ItemStatus; after: string | null; parent: string | null; when: string | null; note?: string | null; n?: number; m?: number; text?: string; since?: number | null; pr?: string | null; doneAt?: number | null; steps?: string[] | null; step?: number | null; stepsParallel?: boolean; stepsSent?: StepEntry[] | null; stepSent?: number | null; promoted?: boolean; taskStep?: string | null; touchedAt?: number | null; parallel?: boolean | null; seenAt?: number | null; marked?: boolean; runUrl?: string }
// runUrl: the item is a failed workflow run, the pane's own (store.ts deriveNow; never stored); its link.
// marked: the done status is the marker's mark, not the agent's word (machine.ts mergeAll; never stored).
// A sub-step as sent: a name, or { name, steps } for one that has its own sub-steps (it becomes its own nested item).
// stepsParallel: the sub-steps run at the same time. stepsSent/stepSent: an item's steps and step as sent, kept when an
// entry was promoted to a child item. promoted: the item was made from its parent's steps, not sent by the agent.
export type StepEntry = string | { name: string; steps?: StepEntry[]; status?: ItemStatus; note?: string }
export type HypothesisState = 'open' | 'testing' | 'ruled out' | 'confirmed'
export type Hypothesis = { text: string; state: HypothesisState }
export type CardLink = { phase: number | null; item: string | null; label: string; href: string }
export type Ticket = { ref: string; title: string | null; url: string | null }
export type RunbookStatus = 'done' | 'now' | 'next' | 'failed' | 'blocked'
export type RunbookStep = { name: string; status: RunbookStatus; note: string | null; waitsOn: string | null }
// A runbook the session follows: a numbered procedure, drawn on its own tab beside Progress.
export type Runbook = { id: string; title: string; href: string | null; steps: RunbookStep[] }
// A goal on the row above the chat box: items left of a total, with the facts its ETA is worked out from (model.ts).
// firstAt: when the row first saw it; closed: items closed since then; lastCloseAt: the time of the last close.
export type Goal = { name: string; left: number; of: number | null; firstAt: number; closed: number; lastCloseAt: number | null; active?: boolean; about?: string | null }
// One action on the goal row's live line: who does it (null: the session itself, else a helper's description), what, when.
export type GoalAct = { who: string | null; text: string; at: number; since: number }
export type Summary = {
  project: string
  // The repository the work is in, when it is not the session's folder; the PR reads run there.
  repo?: string | null
  runbooks?: Runbook[]
  // Watches the agent reports: they show in the Watching section, not on the stage cards.
  watches?: AgentWatch[]
  ticket: Ticket | null
  links: CardLink[]
  goalLine: string | null
  phases: string[]
  phase: number
  symptom: string | null
  hypotheses: Hypothesis[]
  waitingOn: string | null
  waitingSince: number
  counts: Count[]
  items: Item[]
  active: number[]
  template: string | null
  starts: (number | null)[]
  ends: (number | null)[]
  change: { label: string; from: string; at: number } | null
  at: number
  // The write counter: every write adds one; an older write never replaces a newer one.
  version?: number
  // Set by the pane: the person started the pane and it waits for the agent's first state.
  waitingForAgent?: boolean
  // Set by the pane after 2 ignored reminders; the view shows "May be out of date".
  mayBeOutOfDate?: boolean
  // The newest version the agent sent, kept inside the state so the check and the write read the same value.
  agentVersion?: number
} | null
// The freshness triggers' own record (store.ts): the stale window and the reminders.
export type Fresh = {
  lastAgentAt: number | null
  windowFrom: number
  steps: number
  stale: boolean
  held: boolean
  outstanding: number
  ignored: number
  turnEndAt?: number | null
  // When the current turn began: the pane's stale line counts the agent's working time from here, never the person's.
  turnStartAt?: number | null
  checkAt?: number
  // Tool calls in the current turn, and whether an agent update came in it.
  turnCalls?: number
  turnUpdated?: boolean
}
// The marker's kept marks (marker.ts): a mark per item id, and the failed calls in a row.
export type Marks = { marks: Record<string, { status: 'done' | 'now' | 'failed' | 'needs'; at: number }>; fails: number }
// prs: the pull requests this session counted, by link, kept on the device; never sent.
export type MetricsSession = { calls: number; realWork: boolean; paneSent?: boolean; realWorkSent?: boolean; project?: string | null; prs?: string[] }
export type Task = { name: string; status: 'done' | 'now' | 'next'; phase: number; since?: number | null; doneAt?: number | null; seenAt?: number | null }
// Running time per node (machine.ts): ms counted, and the time it last became running, or null.
export type Runs = Record<string, { ms: number; from: number | null }>
// A wakeup the session scheduled: why, and when it is due.
export type Wakeup = { reason: string; due: number; at: number }
// A background job the session runs (a shell, a Monitor, a workflow): the app's helper list holds only subagents.
export type WatchShape = 'until' | 'stream' | 'trend'
export type Job = { id: string; kind: string; description: string; command?: string | null; at: number; path?: string | null; read?: number; shape?: WatchShape | null; hits?: number; last?: string | null; lastAt?: number | null; values?: number[]; progress?: string | null; endedAt?: number | null; outcome?: 'hit' | 'done' | 'failed' | null; drained?: boolean
  // It printed a PANEL: line: it feeds the Dashboard, and is a watch only if it also prints watch lines.
  feeds?: boolean }
// A watch the agent reports through the update tool. job: the background job it names, so that job's row takes
// this name and shape. status: running, hit (an until watch found what it waited for) or ended.
export type AgentWatch = { id: string; name: string; shape?: WatchShape | null; status?: 'running' | 'hit' | 'ended'; hits?: number; last?: string | null; lastAt?: number | null; value?: number | null; values?: number[]; progress?: string | null; job?: string | null; at?: number; endedAt?: number | null }
export type Helper = { id: string; description: string; status: string; model: string | null; startTime: number }
// One pull request's record, keyed owner/name#number: the one read the item chip, the PRs tab and the Deploy count use.
export type PrRecord = { ref: string; number: number; title: string; url: string; state: 'open' | 'draft' | 'merged' | 'closed' | 'conflict'; ci: 'running' | 'passing' | 'failing' | 'none'; ciStart?: number | null; ciEnd?: number | null; branch: string | null; mergedAt: number | null; at: number; summary?: string; summaryBy?: 'model' | 'text'; summaryKey?: string; v?: number; commits?: { sha: string; title: string; at?: number | null }[]; checks?: { name: string; state: 'running' | 'passing' | 'failing' | 'none'; ms?: number | null; since?: number | null }[]
  // The card's facts: lines added and deleted, files changed, the review decision, the base branch and when it opened.
  additions?: number | null; deletions?: number | null; files?: number | null; review?: 'approved' | 'changes' | 'required' | null; base?: string | null; openedAt?: number | null }
// CI of a pull request an item names: its state and when its checks started and finished.
export type ItemCi = { state: 'running' | 'passing' | 'failing' | 'none'; start: number | null; end: number | null; mergedAt?: number | null; pr?: 'open' | 'draft' | 'merged' | 'closed' | 'conflict'; url?: string | null }
// The newest run of one workflow that passed or failed, on the default branch or a Pages deploy (readers.ts).
export type WorkflowRun = { workflow: number; id: number; name: string; url: string; at: number; failed: boolean }
// The work's repository's runs. repo: the folder they were read in; from: when the pane started, so an older run does
// not count; running: a run that counts still runs.
export type LiveRuns = { repo: string | null; from: number; running: boolean; list: WorkflowRun[] }
export type Live = { helpers: Helper[]; prsUnread: boolean; prsReadAt?: number | null; ci?: Record<string, ItemCi>; prRecords?: Record<string, PrRecord>; runs?: LiveRuns }

declare module 'claude-code' {
  interface PluginState {
    'mission-status': { summary: Shaped<Summary>; goals: Goal[]; goalsAt: number; goalAge: string; goalActs: GoalAct[]; goalSecond: number; live: Shaped<Live | null>; now: number; open: string[] | null; tasks: Task[]
      // Wave 1: consent and metrics (metrics.tsx, onboarding.tsx), auto-update (update.tsx)
      consent: 'yes' | 'no' | null; onboarded: boolean; updateState: { phase: string; version: string | null; failures: number; at: number } | null; headless: boolean; background: boolean; metricsNoticeShown: boolean; metricsSession: MetricsSession | null; autoUpdate: boolean | null; tab: string | null; prTab: Record<string, string>; prRefs: string[]; prBranches: string[]; turnOpen: boolean; waiting: boolean; runs: Runs; seenAt: number
      // Wave 1: freshness triggers (store.ts)
      fresh: Fresh; doc: { title: string; path: string } | null
      // The quiet chat's hidden and shown blocks (quiet.tsx), kept across a reload.
      quietKept: { hidden: string[]; shown: string[] }
      // The marker's kept marks (marker.ts); the state machine reads them.
      marks: Marks | null
      // Wakeups the session scheduled (ScheduleWakeup); the Watching strip shows the ones still due.
      wakeups: Wakeup[]
      // Background jobs in flight (store.ts addJob, jobsAtTurnEnd, endJobs); the Watching strip shows them.
      jobs: Job[]
      // The Dashboard tab's panels, from the update tool and from PANEL: lines (panels.ts).
      panels: Panel[]
      // Ended watches the person opened again; every other ended watch shows folded to one line.
      watchOpen: string[]
      // Ended watches the person removed from the Watches tab; they no longer show.
      watchGone: string[]
      // True once the person closed the progress pane; agent updates do not reopen it until /mission-status.
      closedByPerson: boolean
      // True once the session archived itself through the archive tool: its saved pane stays deleted until the person writes.
      archived: boolean
      // A test's stand-in for the build stamp (stamp.ts); nothing writes it.
      testCommit: string | null }

  }
}
