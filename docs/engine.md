# The engine version in CI

CI installs the Claude Code engine at the version in `CLAUDE_CODE_VERSION` (`.github/workflows/ci.yml`) to validate and test the plugins. The install is cached under a key that holds that version, so a new version installs once and later runs restore it.

`node scripts/check-engine.mjs` (run by `tests/ci.test.mjs`) fails when that version is 2.1.337 or later and the table below has no row for it.

## Why 2.1.337 is held back

On 2.1.337 the plugin tests can hang or time out; on 2.1.326 they pass.

Cause: 2.1.337 gives each hook call a budget of 10 seconds. The tests in `plugins/mission-status/tests/readers.test.tsx` that advance many minutes of virtual time run `clock.every` hooks for many ticks. When the machine is busy, as when `claude plugin test` runs one child per test file on a small CI runner, one such call takes more than 10 seconds. The engine then skips the hook and reports `test's clock.every hook was skipped: test: exceeded 10000ms budget`, and the test waits until its own time limit (`timeoutMs`) ends with `timed out after 20000 ms`. A run of many such waits looks like a hang.

Reproduction, on one machine with engine 2.1.337 (measured 2026-12-09):

- `readers.test.tsx` alone, one run at a time: 6 of 7 runs passed in about 14 s; 1 run gave no output for more than 50 s and was stopped.
- Six runs of `readers.test.tsx` at the same time: 5 of 6 failed, each with the error above on the 15-minute stale tests (for example `state: fresh within 15 minutes shows no stale line`), and took 37 to 77 s.
- Each other test file, alone, passed in 1 to 11 s. The whole plugin passed 3 of 3 runs in 18 to 24 s on an idle machine.

The test step has a time limit of 5 minutes, so a hang fails the job in minutes, not at the job's limit.

## Passing runs

A row says that the plugin tests passed in CI on that version. Add one only after such a run.

| Version | Evidence |
|---|---|
| 2.1.326 | CI on main, commit c60ae70 |
