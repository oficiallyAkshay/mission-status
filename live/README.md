# live view

A live HTML view of a coding session, drawn from A2UI messages. The plugin `plugins/mission-status-live/` carries it;
the pane in `plugins/mission-status/` is a separate plugin.

| Folder | What it holds |
|---|---|
| `protocol/` | The contracts every part works to: events, the service's HTTP surface, the view model, the catalog and the writers. |
| `page/` | The page shell (`shell.html`, `shell.mjs`, `shell.css`), the runtime that applies A2UI messages and draws surfaces (`render.mjs`), the component registry (`registry.mjs`), and the glue from the view model to surfaces (`glue.mjs`). |
| `catalog/` | The component catalog `mission-status/v1`: 5 atoms, 5 molecules and 10 organisms, each a schema and a drawing the page registers in place of its fallback (`registerCatalog`), the basic components it re-exports, and `componentCheck`, each component checked against its schema. `node live/catalog/gallery.mjs > gallery.html` writes a gallery of all 20 in light and dark from made-up data. |
| `service/` | The live service: one per machine on 127.0.0.1 from port 47800. It takes the hooks' events, redacts them, keeps them 7 days (at most 32 KB an event and 4 MB a session, the newest part), reads a session's log only when its page opens or its next event arrives, folds them into each session's view and streams A2UI messages to the page. `start.mjs` is the plugin's SessionStart hook; `vendor.mjs` copies what the service runs into the plugin. |
| `adapters/` | The route for Codex, Gemini CLI, Cursor and Copilot CLI. Each app's hooks run `shim.mjs <app>`, which maps the app's hook JSON to one event (the app's folder holds its mapper and a hook config to copy, with `/path/to/mission-status` replaced by this checkout's path), starts the service when none answers, posts the event and opens the session's page once in the system browser. `COVERAGE` in `protocol/events.ts` says which events each app gives and lacks, and whether a real session has checked it. |
| `tabs/prs/`, `tabs/watches/` | The PRs and Watches tabs: the pull requests the session made (from its calls, then read from gh once a minute, a failed read tried again after 5 seconds, doubled up to 10 minutes) and the background work that waits (from its calls, the jobs' output files and the task notifications in the transcript), each with the tab's component list, all with no model. The service reads gh, the output files and the transcript only for a session with a page open. |
| `port/` | Pane parity: `parity.md`, the table of what the live view keeps of the pane, row by row, and the update line (`update.mjs`). |
| `writer/` | The two model writers the service runs, Timeline and Current: their prompts, the CLI runner that runs with `MS_LIVE_WRITER=1`, and the check of every writer answer. |
| `tabs/` | The Current, Timeline and Runbook tabs: each tab's components, and the rules for its data. Current holds only open outcomes (a done or ruled-out one moves to `closed`); Timeline only appends, one verb per entry; Runbook takes the pane's runbooks. |

The page shell knows only the five tabs. The Current writer adds a card (a new outcome) or a column (a new entry in an
outcome's `columns`) as data, and the page draws it with no new HTML. A card with columns draws every one of them: a
LiveTable or a CellGrid as it is, a Chart with one column of numbers as bars, and a card of any other shape as a table
with the row label first, then the columns (`Outcome` in `page/registry.mjs`; the writer prompt says the same).

Every writer runs the app's own CLI with `MS_LIVE_WRITER=1`. Every hook calls `isWriterRun()` from
`writer/guard.mjs` first and returns at once when it is true, so a writer never starts a view or another writer.

The service runs two writers for a session with a page open, and no others:

- Timeline: at each turn end, and at most once in 2 minutes while events arrive. It appends entries with their verbs
  and keeps them in the session's `timeline.jsonl`, so a restart shows them. That file is cut to its newest half past
  4 MB, like `events.jsonl`, and the view keeps the newest 500 entries.
- Current: at each turn end, and at most once in 2 minutes while a turn is open. Its new and changed outcomes go into
  Current, and the outcomes it closes move to `closed`. It keeps the folded state (outcomes and closed, with each
  closed time) as one file, `current.json`, that each run rewrites, so a restart shows its cards as they were. The view
  keeps the newest 200 closed cards.

Each run gets the events since the last run of its kind, and its answer is checked before it reaches the view. One run
of each kind per session at a time; a trigger while one runs waits for the next run. A writer uses the app's own CLI
and its sign-in: Claude Code, Codex and Gemini CLI. Cursor and Copilot CLI have no writer command, so their sessions run
no writer.

The plugin `plugins/mission-status-live/` is the route in Claude Code: its SessionStart command hook starts the service,
its other hooks (`start.mjs post`, each with a 2 second timeout) post every other event, and its mod opens the session's
page in the desktop app's browser pane once per session. Once the page opens, the mod writes the session's flag; while
that flag and the service's pid file are there, the pane does not open by itself. The hooks and the mod send the token and the payload only after the service's signature names the port and
pid it wrote to its files, so a program on the port gets nothing. The page shows "Not connected" when its stream
fails. It carries a copy of the service, the protocol, the page and the catalog: after a change to them, run
`node live/service/vendor.mjs` (CI fails on a stale copy). It needs Node 22.18 or later.

## Progress parity (Current)

While the pane is installed, its update-tool calls reach the service in the PreToolUse hook payloads. Current reads
them as a hint (fixed rule 3 of the plan) and draws the pane's Progress as one card per stage. `live/tabs/tabs.test.mjs`
checks each row below from a hook payload to the drawn page. The full table of the pane, all areas, is `port/parity.md`.

| Progress row | In Current | Status |
|---|---|---|
| Goal | The goal line at the top: the update's `goalLine`, else the first prompt. | Met |
| Stages | One card per open stage, in order, from `phases` or `template`, `phase` and `active`. A finished stage moves to `closed` and opens again when its work does. | Met |
| Items | The rows of their stage's card, a sub-step under its parent, from `items` or `patch`. States as the pane's rules give them: needs you, failed, running while a turn runs, done once its children are, open, next. | Met, less two holds: an item waiting on `after` and the task list's steps are not read |
| Gates | The gate line of the card: each exit clause with its count, or "met". A stage with an unmet gate stays open. | Met |
| Timers | A running item ticks from when it went in progress, and a running stage from when the stage number reached it. Both tick in the page. | Met |
| Item CI, sub-sub-steps, links, ticket, panels | Not drawn in Current. | Dropped: PRs and Watches carry CI (WS5) |

Timing check: `node live/service/latency.mjs` runs a scripted session (a prompt, two tools, a pane update with stages and
a stage change) through the plugin's real hook command and prints, for each event, the time from the hook's start to
the first stream message that draws it; it exits 1 when one takes more than 1 s. `--delay-ms 2000` holds each stream
chunk 2 s on its way to the page, so the check can be seen to fail. `service.test.mjs` runs both.

Tests: `node --test live/page/page.test.mjs live/writer/writer.test.mjs live/catalog/catalog.test.mjs live/service/service.test.mjs live/tabs/tabs.test.mjs live/tabs/prs/prs.test.mjs live/tabs/watches/watches.test.mjs live/port/port.test.mjs live/adapters/adapters.test.mjs` (Node 22.18 or later, which runs the
protocol's TypeScript files directly).
