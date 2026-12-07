# Anonymous metrics

mission-status can send a few anonymous events about how the progress pane is used, so the owner can see whether the pane works. On by default; nothing is sent until the notice has shown once; off at any time with the switch or /pane-metrics off. This page lists every event and every field. The code is `plugins/mission-status/hooks/metrics.tsx`. No test compares the code with this list: the owner checks the two when either changes.

## Turn it on or off

- The switch in onboarding, shown with the notice, turns it on or off.
- `/pane-metrics on` turns it on and makes the install id. Typing it counts as having seen the notice.
- `/pane-metrics off` turns it off at once: nothing more is counted or sent, events not yet sent are dropped, and the install id is deleted.
- `/pane-metrics` alone says whether it is on, and shows the install id when it is.

When the environment variable `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, nothing is sent, whatever the choice.

## What is sent

Nothing is sent until both are true: the metrics notice has been on screen at least once, and the choice is on. Before onboarding shows the switch, the choice is unset, and nothing is sent. Events are kept in memory and sent at most once a minute, as one JSON `POST` over HTTPS to PostHog Cloud (US), `https://us.i.posthog.com/i/v0/e/`: `{api_key, batch}`, where each entry is `{event, distinct_id, timestamp, properties}`. A send that fails is dropped and never tried again. A send never holds up the pane or a tool call. Events still in memory when the session ends are sent then if a minute has passed since the last send, and are dropped otherwise.

Nothing is counted before you start Mission status in a session, apart from the two update events (`update_ok`, `update_failed`). A real-work session is a session with 5 or more tool calls after that start.

### Properties on every event

| Property | Value |
|---|---|
| `product` | `mission-status` |
| `schema_version` | `2` |
| `$process_person_profile` | `false`: PostHog builds no person profile |
| `$geoip_disable` | `true`: PostHog looks up no location |

### Events

A headless session (claude -p, an SDK host, a helper job) sends no event. The desktop app starts a session the same way, so a session counts from the moment the app attaches to it. Every other property is a word from the fixed list shown, a whole number, or a scrambled id (16 hex characters, below). The code drops any property or value not in this table.

| Event | When | Properties |
|---|---|---|
| `session_real_work` | Once per session, at the 5th tool call after the start | none |
| `pane_shown` | At most once per real-work session whose pane was drawn, at the next send: in the same send as its `session_real_work`, or after that one was delivered. Not sent when `session_real_work` was not delivered | none |
| `progress_ask` | For each prompt you type in a real-work session (prompts between the start and the 5th tool call are held, then sent). The prompt is sorted on your Mac by the word list below; only the answer leaves it | `progress`: `yes` or `no` |
| `project_tracked` | When the agent names the pane's project, and each time it changes to another name, in a session | `project_id`: the project name, scrambled |
| `pr_tracked` | The first time the pane reads each pull request in a session, known by its link, so pull requests with the same number in two repositories count once each (checked at each send) | `pr_id`: the pull request's link, scrambled |
| `update_accuracy` | Each time the agent updates the pane while a task-list step is in progress | `accurate`: `yes` when the agent's current stage (or a stage it marks as running in parallel) holds the step in progress, `no` otherwise |
| `stale_reminder` | When the pane would remind the agent to update: after 3 new task-list steps with no update, or after 10 minutes of tool calls with no update. Once per stale stretch; `no_state` says the agent has sent none since the start. Not counted where the step marker runs, as the pane then sends no reminder | `trigger`: `no_state`, `steps` or `time` |
| `update_after_reminder` | When the agent updates after a reminder, or when 3 tool calls pass after it with no update. Only for a reminder the pane sent | `followed`: `yes` when the update came within 3 tool calls, `no` otherwise; `steps`: the tool calls between the reminder and this event |
| `render` | At each send, when the pane was drawn since the last one | `count`: drawings since the last send |
| `render_error` | When drawing the pane fails | `code`: `type`, `range`, `reference`, `syntax`, `error` or `other` (the kind of error, never its message) |
| `update_ok` | When the mod updated itself and the new version is running | none |
| `update_failed` | When a self-update failed (a failed check for a new release is not counted) | `code`: `install` (the install command failed), `reload` (the new code did not load) or `other` |

`distinct_id` is the install id (below). `timestamp` is the time of the event.

A scrambled id is the first 16 hex characters of SHA-256 over a secret and the name. The secret is random, made on your Mac at the first scrambled id, kept in the mod's own store, and never sent. So the same project or pull request gives the same id on one install, and nothing gives back the name or links the id to another install's. `/pane-metrics off` deletes the secret with the install id.

### Never sent

Prompt text, goal text, project names (only their scrambled id), stage or item names, panel names, values and text, task-list steps, file names, paths, branch names, commands, pull request numbers, titles and links (only their scrambled id), other links, session titles, session ids, repository names, account ids, email addresses, error messages. The metrics code never reads the session id or the account. The onboarding reads the signed-in account at each session start and when it ends, to show itself once for each account; it keeps only a one-way hash of it in the plugin's local store and sends nothing about it. The tests send these through a session and fail if any of them, or anything that looks like an id or a path other than `distinct_id` and the scrambled ids, reaches an event.

## The progress word list

A prompt is a progress question when, in lower case with apostrophes and punctuation removed, it holds one of these as whole words:

status, progress, eta, where are we, where are you, where do we stand, how far, how far along, how long, how much longer, how is it going, hows it going, how are we doing, whats left, what is left, whats remaining, what remains, whats the state, what stage, which stage, what are you doing, what are you working on, whats happening, what is happening, any update, any updates, give me an update, update me, are you done, are we done, is it done, done yet, finished yet, still working, still running, still going

The list is `PROGRESS_WORDS` in `metrics.tsx`. A change to it changes the measure, so it changes `schema_version`.

## The id, honestly

`distinct_id` is a random UUID v4 made on your Mac at the first send, and kept in the mod's own store. It stays the same across sessions on that install, so one install's events can be followed over time. It is pseudonymous, not anonymous: it lets the events of one install be told apart from another's, and it identifies nobody by itself. `/pane-metrics off` deletes it; turning metrics on again makes a new one that nothing links to the old one. The request also reaches PostHog's servers over the network, so PostHog's servers see the connection's IP address while handling it. The project is set to discard client IP data, and `$geoip_disable` stops any location lookup, but that setting is the owner's and not something the mod can prove from your side.

## Where it goes

PostHog Cloud (US), a PostHog project the maintainer runs, with `product: "mission-status"` on each event. The project key in `metrics.tsx` is PostHog's public, write-only key: anyone can read it, and it can only add events. The mod sends with the engine's own `$.http.fetch`: no PostHog SDK, no autocapture, no session recording.

## Text sent to a small model

Apart from these events, two kinds of text go to a small model (Haiku) through the session's own Claude client: no key and no separate account. Both stay off when `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set and in a headless session, whatever the metrics choice.

- The step marker (`plugins/mission-status/hooks/marker.ts`) sends the names of the open items and one short line per recent main-loop tool call: the tool name with an ok or error result, a Bash description (or the command when there is none) and its last output line, file base names, search patterns and queries, fetched URLs, helper descriptions and skill names. It never sends file contents.
- The pull request reader (`plugins/mission-status/hooks/readers.ts`) sends each pull request's title and description, to write its one-line card summary.

## Deletion requests

To ask for your events to be deleted, open an issue in this repository with your install id. Type `/pane-metrics` to see it. The owner deletes the events with that id in PostHog and replies within 30 days.
