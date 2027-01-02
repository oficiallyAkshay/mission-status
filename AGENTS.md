# AGENTS.md

Guidance for coding agents that work in this repository.

## What this is

A Claude Code mod: a live progress pane beside the chat in the Claude desktop app. The repository holds two plugins, each with its own version:

- `plugins/mission-status/`: the pane. Its code is one hooks module in `hooks/`, started from `register.tsx`. This is the only plugin that is released: the release workflow tags each new version.
- `plugins/mission-status-live/`: the live HTML view. Its `live/` folder is a copy of the repository's `live/`, made by `node live/service/vendor.mjs`. It has no release.

## Engine rules that bite

- `register.tsx` is the only module in `hooks/hooks.json`; each part exposes a `registerX(on)` function that it calls.
- `$` may be passed only to function declarations across files, never to an arrow function bound to a const.
- Each file declares the stored values (atoms) it reads, with the same plugin and key; atoms are not imported.
- Two hooks on one event need different matchers.
- A variable named `h` hides the JSX factory.
- Drawings get ids from a hash of their input, so an unchanged drawing does not flicker.

## What the desktop app does

Read this before the first look change: a headless browser shows none of it. A test named below fails on the form. A desktop observation was seen in the app and has no test.

| Fact | Source |
|---|---|
| An `Svg` with an empty or blank `alt` is dropped. | Test `desktop forms: an empty description, ...` in `plugins/mission-status/tests/pane.test.tsx` |
| A drawing whose source has a fixed pixel width is stretched to its column, so a badge turns oval. Give the drawing the same `width` in pixels. `alignItems="stretch"` on a box is fine. | Commit 7bf9e4c; tests `desktop forms: ...` and `badges and trunk lines draw at a fixed 16 px width, ...` |
| A tall drawing (more than 100 px) grows its row. Put it out of the flow, in a box with `overflow="hidden"`. | Commit a50c493, reverted by 4b8f429; comment on `Trunk` in `hooks/blocks.tsx`; test `desktop forms: ...` |
| The scroll range is measured in text rows, and a drawing can be taller than its rows. Scroll a long pane to its end. | Desktop observation, 2026-11-24 (commit 4f194b5); the bottom space it added was removed the same day, as the pane then scrolled to its end (commit 72c6267) |
| A border is a hairline, not a cell, and is not animated. An empty box with a border draws a box, not a line. | Comments on `Card` and `Tabs` in `hooks/blocks.tsx`; no animation: desktop observation, 2026-11-25 |
| A rule or divider cannot pass the pane's side padding: what is drawn past the content is clipped at about 8 px. | Comment in `Tabs` in `hooks/blocks.tsx` (commit c6a3fe0): a margin of -4 and one of -20 stop at the same place |
| A button has no shape or padding setting. The app's hover is a see-through layer on top, so no square color hides it. The nearest accepted look is a square drawn under the button. | Comments in `Tabs` in `hooks/blocks.tsx` (commit c6a3fe0); accepted look: desktop observation, 2026-11-26 |
| Only a `Button` is clickable (a `Link` only opens its address). | Desktop observation, 2026-11-26 |
| The pane title label is drawn by the app and is outside this repository. | Desktop observation, 2026-11-26 |
| A grey or size read from one theme's screenshot must be a theme token, or the other theme breaks. | Desktop observation, 2026-11-26 |

## Checks

- Run `scripts/check.sh` before a pull request; it is the only type-check, as CI cannot get the engine's types. It finds them beside a loaded dev copy, or in the dev-mods copy when `DEV_MODS` names the dev-mods session folder, or set `CC_TYPES` to the engine's `claude-code.d.ts`; with none found it fails and lists where it looked. It exits non-zero when any step fails; `bash tests/check.test.sh` tests that. Run that test also after adding a stored value: it names each key an atom uses that `PluginState` does not declare, which the plugin's tests do not catch and CI refuses. The check fails on unused locals, on a parameter or local named `h`, and on a code comment that draws as text. It runs the version rule of CI against the newest main and fails when another open pull request claims the new version; that needs the remote `origin`, and `gh` signed in.
- Run no full test suite on your machine: CI runs it on every pull request. `scripts/check.sh` leaves the plugin's tests out unless `WITH_TESTS=1` is set. For the test file you are writing, use `bash scripts/plugin-test-leg.sh <test file>`.
- `bash tests/plugin.test.sh` runs all the plugin's tests, as `WITH_TESTS=1 scripts/check.sh` does. It shows the counts and each failure; the full output is in `.test-log/plugin-test.log`, which the next run replaces. Never move or rename a test file to read a failure.
- `scripts/sync-dev.sh <dev-mods session folder>` copies the plugin into a session, once. It refuses a commit that is not the head of a branch on the remote, a changed plugin folder, a wrong target and a failing `scripts/check.sh` (set `CC_TYPES` for the first copy to a session). `bash tests/sync-dev.test.sh` tests it. Never wrap it in a loop.
- A change is "live" or "ready to test" only when `scripts/sync-dev.sh --read-back <dev-mods session folder>` exits zero. A test session runs it at its start, and again after each copy in a later turn, as the app reloads the copy when the turn ends. The copied pane shows its version and commit; a release shows no stamp.
- Dev copy: turn the installed copy off first (`scripts/sync-dev.sh <dev-mods session folder>` refuses while it is on and prints the commands), load the plugin-authoring skill in the session, and confirm the dev folder is watched: the pane reloads after the copy. `bash tests/sync-dev.test.sh` tests the refusal.
- `ui.find` ignores `alt` and `href`: use `findAll` and filter in the test.
- The plugin's test files share the mounted pane (`PANE`, `pane()`) and the update call (`send`, `sendWith()`) from `plugins/mission-status/tests/fixtures.ts`.
- A pane rule copied by hand into `live/` or `site/` is listed in `tests/parity.test.mjs`, which fails when a copy differs from the pane. Add a row there for each new copy.
- A test that waits minutes of virtual time calls `stillClocks(on)` before its mock clock and `wait(clock, ms)` from `plugins/mission-status/tests/fixtures.ts`: the pane's 1 s and 5 s clocks stay off, so the clock jumps at once. A test that needs those clocks to run for minutes sets `timeoutMs`.
- CI runs the plugin test files in two legs of the `test` job in `.github/workflows/ci.yml`. Add a new test file to one leg; `node --test tests/ci.test.mjs` fails when a file is in no leg or in two. `bash scripts/plugin-test-leg.sh <test files>` runs some files alone.
- `.github/workflows/repo-checks.yml` runs on every pull request: zizmor, actionlint, spillproof, osv-scanner, lychee, jscpd, knip and shellcheck, one step each. Its tools are pinned in `package.json`, `.github/repo-checks/` and the action versions, and Dependabot raises them. A false alarm of knip goes in `knip.jsonc` with its reason. Do not add these tools to `ci.yml`; they run once.
- Raise `CLAUDE_CODE_VERSION` only as `docs/engine.md` says: 2.1.337 can hang the plugin tests, and `node scripts/check-engine.mjs` refuses it and later versions until a passing run is recorded there.

## Pull requests

- Raise the `version` of each plugin you change above its version on main, except for a change to its tests alone. Each plugin has its own version in its own `.claude-plugin/plugin.json`. CI checks both plugins, and `scripts/check.sh` also fails when another open pull request claims the same version of a plugin. A branch does not have to be up to date with main to merge, so look at the version on main again before you merge.
- One behaviour change, one named test that fails without it.
- Keep `docs/telemetry.md` in step with every metrics field.
- Write plain English. Put no secrets, personal names or local paths in the repository.
- A change to how the pane draws is checked in the desktop app before the pull request, and the body says what was seen. A layout fix is measured from the rendered tree, not guessed.
- A change meant to make the pane look different opens as a draft with the label `needs owner look` (create it when it is missing), and auto-merge is not armed while the label is on. Only the owner, or a session acting on the owner's stated yes after the look, removes the label and marks the pull request ready; this holds also when a closing routine tells a session to merge its open work. A later push that changes what the owner sees makes it a draft with the label again.
- A change meant to look the same does not wait for the owner; before and after pictures prove it.
- A revert ships as its own pull request that gives its reason.
