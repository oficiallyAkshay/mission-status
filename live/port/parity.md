# Pane parity: what the live view keeps of the pane

Each row is one thing the pane (`plugins/mission-status/`) shows, and what the live view does for it. Owner: the
workstream that meets the row (WS4: the Current, Timeline and Runbook tabs; WS5: the rest). Status: `met` (the live
view shows it; the test named proves it), `dropped` (the live view leaves it out, for the reason given) or
`does not apply` (the live view has no such step). `node --test live/port/port.test.mjs` checks that every WS5 row
has a status, that each `met` row names a test that exists, and that no row is dropped as not built yet.

Fixed rule 3 of the plan: the main agent sends nothing to the view, so a field only the agent could give is dropped
unless the pane's own update call carries it, which the live view reads as a hint while the pane is installed.

| Area | The pane | The live view | Owner | Status | Test |
|---|---|---|---|---|---|
| PRs | Lists each pull request the session made: the output of `gh pr create` or a Marga job names its address | The same rule, from the session's tool calls | WS5 | met | prs: a call that makes pull requests adds each address it names |
| PRs | Newest first; the newest 30 kept | The same | WS5 | met | prs: newest first, and the newest 30 kept |
| PRs | "This session has made no pull request yet." | The same line | WS5 | met | prs: the empty and stale notes |
| PRs | "GitHub not read since …: these may be out of date" | "GitHub not read: these may be out of date." (no age: an age would need a send each minute, fixed rule 2) | WS5 | met | prs: the empty and stale notes |
| PRs | State word: Open, Draft, Merged, Closed, Conflict | The same words in a chip | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | CI on the first line: running with its count and a ticking time, passed or failed with how long it ran | The same line, with the run's status mark; the time ticks in the page | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | Title, and two sentences of the description as its summary | The same text summary; a model summary is the writers' `summary` result (WS2) | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | Facts: lines added and deleted, files, the review | The same line | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | "Opened 5m ago" or "Merged 5m ago" | Dropped: a relative age needs a send each minute (fixed rule 2); `openedAt` and `mergedAt` are in the data | WS5 | dropped | |
| PRs | Branch into its base | The same line | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | Each check with its state and time | The same list, shown always | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | The newest 10 commits | The same list, shown always | WS5 | met | prs: a gh reply becomes the card's row |
| PRs | A card opens and closes; CI and Commits tabs inside it | Dropped: the page keeps no per-card state; both lists show | WS5 | dropped | |
| PRs | The number links to the pull request | The same: a Text with an https `href` draws as a link that opens in a new tab | WS5 | met | prs: the PRs tab draws a card from the service's view |
| PRs | Read at most once a minute; merged or closed not read again; a failed read keeps the last | The same, in the service, also while no page is open | WS5 | met | prs: each row is read once a minute and a failed read keeps the last |
| PRs | The tab and its cards in the page | Drawn from data with the page's drawings and with the catalog's | WS5 | met | prs: the PRs tab draws a card from the service's view |
| PRs | A pull request found by a branch the session pushed (`gh pr list --head`) | The same rule: the branches the session's shell calls name, and the folder's current branch; `gh pr list` runs in the session's folder at most once a minute | WS5 | met | prs: a pull request found on a branch the session pushed joins the tab |
| PRs | Tab label "PRs 3" | Dropped: the page shell's tab labels are fixed (WS2) | WS5 | dropped | |
| Watches | A Monitor is a watch (stream) | The same | WS5 | met | watches: a Monitor, a waiting shell and a helper are watches; a plain shell is not |
| Watches | A background shell is a watch only when it waits (sleep or until loop, `--watch`, `gh run watch`, `tail -f`) | The same rule | WS5 | met | watches: a Monitor, a waiting shell and a helper are watches; a plain shell is not |
| Watches | A running helper shows, named by its description | The same | WS5 | met | watches: a Monitor, a waiting shell and a helper are watches; a plain shell is not |
| Watches | The output-line protocol: WATCH, HIT, VALUE, PROGRESS, DONE, PANEL | The same, read from each job's output file | WS5 | met | watches: the output-line protocol, read from the job's file |
| Watches | A task notification ends a job, or is one hit | The same, read from the transcript and from prompts | WS5 | met | watches: task notifications end a job or count a hit |
| Watches | A scheduled wakeup is an until watch; it completes when due | The same | WS5 | met | watches: a wakeup ends when it is due |
| Watches | The agent's own watches, from the pane's update call | Read from the call as a hint (fixed rule 3) | WS5 | met | watches: the pane's update call is read as a hint |
| Watches | Running first in start order, then the newest 8 ended | The same | WS5 | met | watches: running first, then the newest 8 ended |
| Watches | Each watch's line: trend sparkline and word, progress, last hit, hits; ended with its time | The same line | WS5 | met | watches: running first, then the newest 8 ended |
| Watches | "No watch" line; the running count | "No watch in this session yet." and "2 running, 1 ended" | WS5 | met | watches: the Watches tab draws each watch |
| Watches | An item named "Watch CI" leaves the cards for the Watches tab | Dropped: items come from the agent (fixed rule 3); outcomes are Current's (WS4) | WS5 | dropped | |
| Watches | A watch folds and opens; ended watches can be removed | Dropped: the page keeps no per-card state and has no actions | WS5 | dropped | |
| Watches | The tab shows only while there is a watch, with its running count | Dropped: the page shell's tabs are fixed (WS2); the note line gives the count | WS5 | dropped | |
| Dashboard | PANEL lines and the update call's panels draw a Dashboard tab | Dropped: not one of the plan's five tabs; a writer can draw such numbers as a Current outcome (Chart, LiveTable) | WS5 | dropped | |
| Update line | "Updated to x.y.z" for a minute after an update | The same, after the service starts on a newer version | WS5 | met | update: "Updated to" shows for a minute after a start on a newer version |
| Update line | "Version x is available" and Update now, when auto-update is off | A newer installed copy restarts an older service at a session start while no page is open; while a page is open, "Version x is installed. It starts at the next session start while no live view is open." | WS5 | met | update: a newer copy restarts an idle service, or the line says it waits |
| Update line | "Update failed. Run: …" | Does not apply: Claude Code's plugin updater installs the live plugin; the live view runs no update | WS5 | does not apply | |
| Onboarding | A Welcome step with a moving demo of the pane | Does not apply: the live view opens beside a session already at work and shows that session | WS5 | does not apply | |
| Onboarding | The usage-counts choice | Does not apply: the live view sends no usage counts | WS5 | does not apply | |
| Onboarding | The auto-update choice | Does not apply: see the update line | WS5 | does not apply | |
| Progress | The goal line and the header | The goal line at the top of Current: the update's `goalLine`, else the first prompt | WS4 | met | tabs: Current carries the pane Progress rows: goal, stages, items, gates and timers |
| Progress | Stage cards, steps, sub-steps and their gates | One Current card per open stage, its steps and sub-steps as rows, its gate line; a finished stage moves to `closed`. An item waiting on `after` and the task list's steps are not read | WS4 | met | tabs: Current carries the pane Progress rows: goal, stages, items, gates and timers |
| Progress | Timers on running stages and steps | The same; both tick in the page | WS4 | met | tabs: Current carries the pane Progress rows: goal, stages, items, gates and timers |
| Progress | The Needs you line | A needs-you state on the stage card and its item, not a separate line | WS4 | met | tabs: Current carries the pane Progress rows: goal, stages, items, gates and timers |
| Runbook | One tab per runbook or skill the session follows | The Runbook tab draws the runbooks the pane update sends, with their steps and waits | WS4 | met | tabs: Runbook draws the runbooks the pane update sends, with their steps and waits; a remove takes one away |
| Progress | Item CI, sub-sub-steps, links, ticket, panels | Dropped from Current: the PRs and Watches tabs carry CI | WS4 | dropped | |

## Checked in a browser on real sessions

The live service from this checkout, fed the hook payloads of three real recorded sessions (their tool calls, tool
results, subagent starts and stops and turn ends, in order), and each session's page opened in headless Chromium at
520 pixels in light and 360 pixels in dark. Every tab drew with no page error:

| Tab | What the page showed |
|---|---|
| Current | The goal line, the tool-calls card with each call's mark, and, after one pane update call, a card per open stage with its gate count, rows, sub-steps and timers |
| Timeline | Three entries (Brief, Review, Result) from the Timeline writer, 12 seconds after a turn end with the page open |
| PRs | The open pull request on the session folder's branch, found with `gh pr list --head`: number as a link, CI line, state chip, checks and commits |
| Watches | A Monitor with its last hit; four background helpers while they ran, gone once their task notifications ended them |
| Runbook | The runbook from the pane update call, with its steps and the wait |

One fault was found and fixed: a row whose label wraps put its status mark alone on a line above the text (Current's
rows, the PRs tab's checks and commits). A row's label now wraps inside the row, beside its mark.
