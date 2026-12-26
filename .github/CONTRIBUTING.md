# Contributing

Thank you for helping. mission-status is a Claude Code mod, tested with the engine that the Claude desktop app ships. The repository holds two plugins: `mission-status`, the pane, and `mission-status-live`, the live HTML view. Each has its own version. Only `mission-status` is released. Back to the [README](../README.md).

## Install and remove

In a Claude Code session in the Claude desktop app:

```
/plugin marketplace add oficiallyAkshay/mission-status
/plugin install mission-status@mission-status
```

The person starts it, with `/mission-status` or a message that says "start mission status" on a line of its own; until then it adds nothing to the session. To remove it:

```
/plugin uninstall mission-status@mission-status
```

## Commands

| Command | What it does |
|---|---|
| `/mission-status` | Starts Mission status in the session and opens the pane; typed again, opens the pane |
| `/mission-status-welcome` | Shows the onboarding again |
| `/pane-metrics on` or `off` | Turns the anonymous usage counts on or off |

## Templates

The pane ships ten templates. The agent picks one, or writes its own stages when none fits. It can add, remove or rename stages at any time, and save a set of stages as a personal template.

| Template | Stages |
|---|---|
| Feature | Plan, Build, Test, Deploy, Learn |
| Product loop | Plan, Build, Review, Deploy, Monitor, Iterate |
| Bug fix | Reproduce, Find cause, Fix, Test, Deploy |
| Incident | Detect, Triage, Mitigate, Root cause, Fix, Review |
| Research | Question, Gather, Analyze, Synthesize, Report |
| Design | Brief, Explore, Pick, Refine, Hand off |
| Board batch | Intake, Plan, Build, Review, Merge |
| Writing | Outline, Draft, Review, Publish |
| Migration | Plan, Dry run, Migrate, Verify, Clean up |
| Plan review | Intake, Draft, Review waves, Your rows, Hand off |

## Updates and cost

The plugin checks this repository's latest release at start and every six hours, and installs a newer one between turns. A copy installed from a folder never updates itself. Most of the pane is read by code and costs no tokens: the task list, helpers, git and timers. Once the person starts it, the agent is asked for its first state, and updates at each stage change. Between updates, the step marker asks Haiku through the session's own model 5 s after the last tool call and at each turn end, which uses a small share of the plan's tokens. A pull request's title and description also go to Haiku through the session's own model, to write its one-line card summary; nothing is sent for it where nonessential traffic is off, in a headless session or before the start. Where nonessential traffic is off, the marker is off, and a reminder when the state is stale, a two-minute check and the hold of a turn end ask the agent to call the update tool instead. A headless session, or one the person has not started, gets no marker, no reminder, no two-minute check and no turn-end hold.

## Workflows

| Workflow | What it does |
|---|---|
| ci | Lints the workflows, scans for secrets, validates and tests the plugin, and checks that the version moved |
| release | Tags and releases each new plugin version on main |
| clonometer | Counts clones and views every hour onto the badges branch; it needs the TRAFFIC_TOKEN secret |
| codeql | Scans the code for security faults on each pull request, each push to main and weekly |
| scorecard | Scores the repository's security practices weekly and on each push to main; findings show in the Security tab |
| pages | Publishes the website in `site/` on each push to main that changes it |

## Before you start

- Open an issue first for a new feature, so the shape is agreed before the work.
- A small fix (a typo, a wrong colour, a clear bug) can go straight to a pull request.

## Set up

1. Install the Claude desktop app. Its engine runs the checks, so the API matches what people use.
2. Clone the repository.
3. Run the checks:

```
scripts/check.sh
```

The script validates the plugin, type-checks it with the engine's types (it fails and lists where it looked when it finds none), and checks the site copy and the drawing code. CI runs the tests on every pull request; `WITH_TESTS=1 scripts/check.sh` runs them on your machine too. It also checks that each changed plugin's version moved up and that no other open pull request claims it, which needs the remote `origin`, and `gh` signed in.

To see the pane while you work, copy the plugin into a session's mods folder with `scripts/sync-dev.sh <folder>`. The desktop app reloads it when the turn ends.

Before you change how the pane looks, read [what the desktop app does](../AGENTS.md#what-the-desktop-app-does): it draws some forms differently from a browser.

## Rules for a pull request

- Raise `version` above main's in the `.claude-plugin/plugin.json` of each plugin you change: `plugins/mission-status/` for the pane, `plugins/mission-status-live/` for the live view. A change to a plugin's tests alone needs no new version. CI fails otherwise. Each merged version of `mission-status` becomes a release; `mission-status-live` has no release.
- A pull request merges as soon as its own `ci` check passes. Its branch does not have to be up to date with main, unless the two conflict.
- Add or change a test for each behaviour you change. The test must fail without your change.
- Never weaken or skip a test to make CI pass.
- Keep text plain: short sentences, active voice, no jargon.
- Metrics stay anonymous. A new event or field needs a matching row in `docs/telemetry.md`, and the privacy tests must still pass.
- No secrets, keys, personal names or local paths in code, tests or docs.

## Layout

| Path | What it holds |
|---|---|
| `plugins/mission-status/hooks/` | The mod: `register.tsx` is the entry, `view.tsx` draws the pane, `model.ts` holds the state rules |
| `plugins/mission-status/types/index.d.ts` | The state contract |
| `plugins/mission-status/tests/` | The tests, run by `claude plugin test` |
| `plugins/mission-status-live/` | The live view plugin, with its copy of `live/` |
| `docs/` | The product plan, the telemetry field list and the README's pictures |
| `site/` | The website, with its copy of the drawing code in `site/vendor/` |
| `scripts/` | Checks, the development copy and the social preview cards (`social-card.mjs`) |

## Licence

By contributing, you agree that your work is released under the MIT licence of this repository.
