---
name: mission-reports
description: Runs only when the user says "start mission reports" or runs /mission-status:mission-reports (never on its own). Reports the session's progress as one line per open goal (x of y left, with an ETA) every 2 minutes and at once when a goal is met or starts, keeps the goal row current with the same goals, and ends on "stop mission reports". Use for any session: coding, tickets, research, helpers, pull requests.
---

# Mission Reports

Mission Reports gives the progress of this session as short lines in the chat, beside the goal row above the chat box. The report and the goal row always show the same goals.

## Start and stop

- Start only when the user says "start mission reports" or runs `/mission-status:mission-reports`. Never start on your own.
- At the start, in the same turn: read the session, build the goals (below), write the state file, create the timer (below) and send the first report.
- Stop only when the user says "stop mission reports". Then, in the same turn: delete the timer, call `mcp__mission-status__goals` with `[]` to hide the goal row, delete the state file, and say in one line that the reports have stopped.

## The report

One line per open goal, each on its own line:

```
<Goal>: <x> of <y> left · ETA <time or unknown>
```

When one or more helpers or background jobs run, add one more line:

```
Helpers Running: <n>
```

For example:

```
Search Results Fixed: 3 of 6 left · ETA 11:40 AM
Docs Updated: 1 of 2 left · ETA unknown
Helpers Running: 2
```

- A goal name is a plain outcome in Title Case, one to four words, that the user understands without reading the session: never an id, a file name or an internal term.
- `<x>` is the items still to do and `<y>` the total. A goal with no fixed total shows only `<x> left`.
- The ETA is a clock time in the user's local time, or `unknown` when no item has closed yet. Take it from the goal row's reply (below), so the report and the row agree. Without the goal row tool, work it out from the items left and how fast items closed in this session.
- Every report holds every open goal. A goal that is met shows once as `0 of <y> left`, then leaves the report.
- While the reports run, a reply to the user holds the report and nothing more. A question that needs more than counts gets the shortest answer first, then the report.

## Goals

Build the goals from what the session is asked to deliver: the user's request, the task list, the plan, the pull requests and the tickets of this session. Each goal counts items that close one by one (steps of a plan, tasks, files, tests, pull requests merged). Keep few goals: at most 7, and only goals whose count will move in this session. Add a goal when a new kind of work starts; rename one when its name no longer fits.

## Live numbers

- At each report, read every number again from its source: the task list, the job and helper list, `git`, `gh pr list` and `gh pr view`, the board, the files. Never copy a number from an earlier report, the state file or a helper's own words.
- A source that cannot be read gives `unread` in place of its number: `Docs Updated: unread · ETA unknown`. Never guess a number.
- When a count moves back, read its source once more before you send it.

## Goal row

At the start and at each change of a count, call `mcp__mission-status__goals` with the same goals as the report: each with `name`, `about` (one short sentence on what it delivers), `left`, `of` when a total exists, and `active` on the goal the work is on now. Send no time: the row works out each ETA and gives it back in its reply. When a count is `unread`, skip the call for that report: the row keeps its last numbers and shows their age. When the session has no such tool, send the report alone.

## When to report

- Every 2 minutes by default: create one recurring `CronCreate` job with the schedule `*/2 * * * *` and keep its id in the state file. If `CronCreate` is missing, use `ScheduleWakeup` with 120 seconds and set it again at each tick. The prompt of the timer names this skill, and its one step is: read every number again and send the report.
- At once, outside the timer, when a goal is met or a new goal starts.
- A user who asks for another cadence (for example, only when a number moves) gets it for this session; the next start uses the default again.
- When every goal is met, send the last report and leave the timer on until the user stops the reports or gives new work.

## State file

Keep one JSON file in the session's scratch folder, never in the repository: `mission-reports-state.json`, with the timer id and the goals of the last report (`name`, `left`, `of`). Read it at each report only to find what changed; write it after the report is sent. When it is missing or cannot be read, build the goals again from the session.
