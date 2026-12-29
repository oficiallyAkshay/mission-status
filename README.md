<p align="center"><img src="site/mark.png" alt="" width="96" height="96"></p>

<h1 align="center">mission-status</h1>

<p align="center"><b>Know where your agent stands, without reading through its work.</b></p>

<p align="center"><img src="docs/assets/progress-tab.png" alt="A Claude desktop window with the mission-status pane open beside the chat, on its Progress tab: the goal, the stages, what each stage needs to be done, and the work running now" width="800"></p>

<p align="center"><a href="https://oficiallyakshay.github.io/mission-status/"><b>Website</b></a> · <a href="#install">Install</a> · <a href="docs/telemetry.md">Usage counts</a></p>

<p align="center">
  <a href="https://github.com/oficiallyAkshay/mission-status/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/oficiallyAkshay/mission-status/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/oficiallyAkshay/mission-status/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/oficiallyAkshay/mission-status/actions/workflows/codeql.yml/badge.svg?branch=main"></a>
  <a href="https://www.bestpractices.dev/projects/17127"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/17127/badge"></a>
  <a href="https://github.com/oficiallyAkshay/mission-status/releases/latest"><img alt="latest release" src="https://img.shields.io/github/v/release/oficiallyAkshay/mission-status?color=8B7CF6"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/license-MIT-2f6f4e?logo=opensourceinitiative&logoColor=white"></a>
  <a href="https://github.com/oficiallyAkshay/clonometer"><img alt="clones of this repository, last seven days and all time" src="https://img.shields.io/badge/dynamic/json?url=https://raw.githubusercontent.com/oficiallyAkshay/mission-status/badges/clones.json&query=$.badge&label=clones&logo=github&logoColor=white"></a>
</p>

<p align="center">Works with<br>
  <a href="https://github.com/anthropics/claude-code"><img alt="Claude Code" src="https://img.shields.io/badge/Claude%20Code-1e1b4b?logo=claude&logoColor=white"></a>
</p>

## Features

mission-status shows the progress of a Claude Code session in the Claude desktop app. It has two modes.

- **Goal row** (the default, always on): a small table above the chat box. Each goal of the session has one line with a progress bar, the items left and an ETA. A short line under the goal says what it delivers. Under the goal in work, one word says what the session and its helpers do now (Thinking, Coding, Testing) and for how long, counted each second. Under the goals, each counter, progress bar, table and status board of the Dashboard tab shows as its own block with its title and the same figures; a counter and a board go two to a line, a progress bar and a table take the full width. The widgets draw at most about 14 lines: a widget that does not fit collapses to one line with its title and one figure, so all twelve widgets show their title. Below 60 cells the widgets stack one to a line and a table turns into short blocks, one per row, with every column beside its figure. The last line says how fresh the counts are. The ETA comes from how fast the goal's items close.
- **Pane** (on your start only): a live progress pane beside the chat that shows the goal, the stages, what done means for each stage, and where the work is right now.

The pane has four levels: a **card** for each stage, **steps** inside a card, **sub-steps** under a step, and **sub-sub-steps** on one line under a sub-step (they pulse together when they run side by side). A step that waits on you shows an amber badge and "Needs you", and one Needs you line at the top of every tab counts and names those steps; press a name to go to its step.

<p align="center">👀<br><b>Read in a glance</b><br>The goal, the current stage and its gate show on one screen, so you never ask "where are we?" again.</p>

<p align="center">🧭<br><b>Fits any work</b><br>Features, bug fixes, incidents, research or your own saved stages: the pane changes shape with the work.</p>

<p align="center">🔁<br><b>Stays current</b><br>One state machine shows only what runs now and ends work from facts; a small model in Claude Code keeps the steps current between agent updates.</p>

<p align="center">🤫<br><b>A quiet chat</b><br>The chat holds only what needs you: a decision, an approval, or a step only you can do.</p>

<p align="center">🔒<br><b>Private stays private</b><br>Usage counts are anonymous, never hold your words, files or names, and turn off with one command. The step marker sends tool names, step names and a short line per tool call (a Bash description, or the command when there is none, and its last output line; file base names; search patterns and queries; fetched URLs) to your own session's model, never file contents, and stays off when nonessential traffic is off.</p>

<p align="center">📊<br><b>Live numbers</b><br>Git, pull requests, checks and helpers come from their own sources; pull requests stay current even while the pane is closed. A run that fails on main, or a failed site deploy, shows by itself as an amber item until a newer run succeeds. A Dashboard tab shows the counters, progress bars, tables and status boards that the session or a background script feeds; it works out the totals, changes and colors itself. A table can turn its Total row off, or sum only the columns you name, for tables that mix counts with medians.</p>

## Fit

**Use it when**
- your sessions run long, with several stages, helpers and pull requests;
- you want to follow a session without reading the chat;
- you follow a runbook or a checklist and want each step tracked.

**Look elsewhere when**
- you work in the terminal or an editor: the pane shows only in the Claude desktop app;
- you want progress bars above the prompt: [zycck/claude-mods](https://github.com/zycck/claude-mods) draws those.

## Install

Install it from a Claude Code session in the Claude desktop app:

```
/plugin marketplace add oficiallyAkshay/mission-status
/plugin install mission-status@mission-status
```

The goal row needs no start: the session keeps it current, and it hides when there are no goals. You start the pane: type `/mission-status`, or a message that says "start mission status" on a line of its own, at any time in a session. It then opens the pane with the current task list. Until you start it, the plugin shows no pane; it adds only the goal row's tool and one short rule to the session.

Mission Reports gives the same progress as lines in the chat. Say "start mission reports" (or run `/mission-status:mission-reports`): every 2 minutes, and at once when a goal is met or starts, the session sends one line per open goal, such as `Docs Updated: 1 of 2 left · ETA 11:40 AM`, and one line with the count of helpers that run. It reads each number again from its source and writes `unread` for a source it cannot read. The goal row shows the same goals. Say "stop mission reports" to end the reports and hide the goal row.

## How it compares

| | [oficiallyAkshay/mission-status](https://github.com/oficiallyAkshay/mission-status) | [zycck/claude-mods](https://github.com/zycck/claude-mods) |
|---|---|---|
| Place | Above prompt and side pane | Above prompt |
| Stage gates | ✅ | ❌ |
| Merge state | ✅ | ❌ |
| Runbook tabs | ✅ | ❌ |
| Quiet chat | ✅ | ❌ |
| Terminal | ❌ | ✅ |
| Sounds | ❌ | ✅ |

## Security and limits

No credential and no separate account needed. The pane runs inside Claude Code on your machine. Two kinds of text go to a small model (Haiku) through your session's own Claude client:

- the step marker: the names of the open items, and one short line per recent tool call: the tool name with an ok or error result, a Bash description (or the command when there is none) and its last output line, file base names, search patterns and queries, fetched URLs, helper descriptions and skill names; never file contents
- the pull request summaries: each pull request's title and description, to write its one-line card summary

Both stay off when `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set and in a headless session.

- ❎ sends your prompts, goals or file contents anywhere
- ❎ names your account or session in any event
- ❎ installs an update during a turn

The onboarding reads the signed-in account at each session start and when it ends, to show itself once per account; it keeps only a one-way hash of it on your machine and sends nothing about it.

On a Mac, the first save of a session's pane, when you start Mission status, reads the desktop app's own session files on your machine, to remove the saved panes of sessions the app has archived; it never writes to those files and sends nothing from them.

By default anonymous usage counts are on after the onboarding shows them; `/pane-metrics off` stops them, a headless session sends none, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` stops every send. Every event and field is listed in [docs/telemetry.md](docs/telemetry.md). By default the plugin updates itself between turns; the onboarding switch or the pane's Turn on auto-update button sets it.
