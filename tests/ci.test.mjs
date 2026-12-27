// Tests that CI runs each plugin test file once, in one of two legs, restores the engine from a cache keyed on its
// version, limits the test step's time, and refuses an engine of 2.1.337 or later with no passing run recorded.
// usage: node --test tests/ci.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ciVersion, engineProblem, passingVersions } from '../scripts/check-engine.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(join(root, path), 'utf8')
const ci = read('.github/workflows/ci.yml')

/** The text of one job of ci.yml, from its key to the next job. */
const job = name => ci.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`))?.[1] ?? ''

/** The test files of each leg of the test job, as listed under `tests: >-`. */
const legs = () => [...job('test').matchAll(/tests: >-\n((?:\s+plugins\/\S+\n)+)/g)].map(m => m[1].trim().split(/\s+/))

const pluginTests = () => readdirSync(join(root, 'plugins'), { withFileTypes: true }).filter(d => d.isDirectory())
  .flatMap(d => readdirSync(join(root, 'plugins', d.name), { recursive: true }).map(f => `plugins/${d.name}/${f}`))
  .filter(f => /\.test\.tsx?$/.test(f)).sort()

test('the plugin tests run in two legs, and each test file is in exactly one', () => {
  const all = legs()
  assert.equal(all.length, 2, 'the test job has not two legs')
  assert.ok(all.every(l => l.length > 0), 'a leg has no test file')
  assert.deepEqual(all.flat().sort(), pluginTests())
  assert.ok(all[0].some(f => f.endsWith('/readers.test.tsx')) && all[1].some(f => f.endsWith('/lifecycle.test.tsx')))
})

test('the gate needs the test job, which succeeds only when both legs do', () => {
  assert.match(job('ci'), /needs: \[checks, test\]/)
  assert.match(job('test'), /fail-fast: false/)
})

test('the engine is restored from a cache whose key holds CLAUDE_CODE_VERSION, and installed only on a miss', () => {
  const t = job('test')
  assert.match(t, /uses: actions\/cache@[0-9a-f]{40} # v[\d.]+\n\s+with:\n\s+path: ~\/\.claude-engine\n\s+key: .*\$\{\{ env\.CLAUDE_CODE_VERSION \}\}/)
  assert.match(t, /name: install the engine\n\s+if: \$\{\{ steps\.engine\.outputs\.cache-hit != 'true' \}\}/)
})

test('the plugin test step has a time limit of a few minutes', () => {
  const step = job('test').match(/- name: test\n([\s\S]*?)(?=\n\s+- |$)/)?.[1] ?? ''
  const minutes = Number(step.match(/timeout-minutes: (\d+)/)?.[1])
  assert.ok(minutes >= 2 && minutes <= 6, `the test step's time limit is ${minutes} minutes`)
})

test('the engine guard refuses 2.1.337 and later with no passing run recorded, and allows a recorded one', () => {
  assert.equal(engineProblem('2.1.326', ['2.1.326']), null)
  assert.equal(engineProblem('2.1.336', []), null)
  assert.match(engineProblem('2.1.337', ['2.1.326']), /2\.1\.337 is 2\.1\.337 or later/)
  assert.match(engineProblem('2.2.0', ['2.1.326']), /no passing run/)
  assert.match(engineProblem('2.1.400', ['2.1.337']), /no passing run/)
  assert.equal(engineProblem('2.1.337', ['2.1.326', '2.1.337']), null)
})

test('the engine guard reads the version from ci.yml and the passing runs from docs/engine.md', () => {
  assert.equal(ciVersion('env:\n  CLAUDE_CODE_VERSION: 2.1.337\n'), '2.1.337')
  assert.deepEqual(passingVersions('## Passing runs\n\n| Version | Evidence |\n|---|---|\n| 2.1.326 | a run |\n\n## Next\n| 9.9.9 | no |\n'), ['2.1.326'])
  const out = execFileSync(process.execPath, [join(root, 'scripts/check-engine.mjs')], { encoding: 'utf8' })
  assert.match(out, new RegExp(`engine ${ciVersion(ci).replaceAll('.', '\\.')}: allowed`))
})

test('the leg runner tests a copy of the plugin that holds only the named test files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'leg-'))
  const fake = join(dir, 'claude')
  writeFileSync(fake, '#!/bin/bash\n[ "$1 $2" = "plugin test" ] || exit 9\ncd "$3" && find . -name "*.test.ts*" | sort\n')
  chmodSync(fake, 0o755)
  const run = (...files) => spawnSync('bash', ['scripts/plugin-test-leg.sh', ...files], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_BIN: fake } })
  const ok = run('plugins/mission-status/tests/pane.test.tsx', 'plugins/mission-status/tests/stage.test.ts')
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /\.\/tests\/pane\.test\.tsx\n\.\/tests\/stage\.test\.ts\n$/)
  assert.doesNotMatch(ok.stdout, /readers\.test/)
  assert.equal(run('plugins/mission-status/tests/missing.test.tsx').status, 2)
  assert.equal(run('README.md').status, 2)
})

const checks = read('.github/workflows/repo-checks.yml')

test('repo-checks runs on every pull request, in one job with one step for each tool, each after a failure too', () => {
  assert.match(checks, /\non:\n  pull_request:\n\npermissions: \{\}/, 'it has a path filter or another trigger')
  assert.deepEqual([...checks.matchAll(/^  ([\w-]+):\n    runs-on/gm)].map(m => m[1]), ['repo-checks'])
  const names = [...checks.matchAll(/^      - name: ([\w-]+)$/gm)].map(m => m[1])
  for (const tool of ['zizmor', 'actionlint', 'spillproof', 'osv-scanner', 'lychee', 'lychee-outside', 'jscpd', 'knip', 'shellcheck'])
    assert.ok(names.includes(tool), `no step named ${tool}`)
  const steps = checks.split(/\n      - /).slice(1)
  assert.ok(steps.filter(s => !s.startsWith('uses: actions/checkout')).every(s => s.includes('if: ${{ !cancelled() }}') || s.startsWith('name: zizmor')), 'a step stops after a failure')
  assert.match(checks, /permissions:\n      contents: read\n      # Spillproof reads pull request metadata to report what it finds\.\n      pull-requests: read/)
  assert.doesNotMatch(checks, /secrets\./)
  assert.doesNotMatch(read('.github/workflows/ci.yml'), /uses: .*(zizmor|actionlint|spillproof)/, 'a tool runs twice on a pull request')
})

test('only jscpd and lychee-outside warn: every other tool step can fail the job', () => {
  for (const tool of ['zizmor', 'actionlint', 'spillproof', 'osv-scanner', 'lychee', 'knip', 'shellcheck']) {
    const step = checks.match(new RegExp(`- name: ${tool}\\n([\\s\\S]*?)(?=\\n      - |$)`))?.[1] ?? ''
    assert.ok(step && !step.includes('continue-on-error'), `${tool} cannot fail the job`)
  }
})

test('osv-new fails for a hole the pull request adds, not for one the base has, and not when a scan cannot run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'osv-'))
  const fake = join(dir, 'osv')
  const hole = id => ({ package: { name: 'left-pad', version: '1.0.0' }, vulnerabilities: [{ id }] })
  // The fake prints the holes named in the file `holes` of the folder it runs in; a folder with no `holes` file has no package files.
  writeFileSync(fake, '#!/bin/bash\n[ -f holes ] || exit 128\n[ -f crash ] && exit 3\nprintf \'{"results":[{"packages":%s}]}\' "$(cat holes)"\n')
  chmodSync(fake, 0o755)
  const folder = (name, holes, crash) => {
    const d = join(dir, name)
    mkdirSync(d)
    if (holes) writeFileSync(join(d, 'holes'), JSON.stringify(holes))
    if (crash) writeFileSync(join(d, 'crash'), '')
    return d
  }
  const run = (head, base) => spawnSync(process.execPath, [join(root, 'scripts/osv-new.mjs'), head, base], { encoding: 'utf8', env: { ...process.env, OSV_BIN: fake } })
  const old = folder('base', [hole('GHSA-old')])
  assert.equal(run(folder('same', [hole('GHSA-old')]), old).status, 0)
  const added = run(folder('more', [hole('GHSA-old'), hole('GHSA-new')]), old)
  assert.equal(added.status, 1)
  assert.match(added.stdout, /added by this pull request: left-pad@1\.0\.0 GHSA-new/)
  assert.equal(run(folder('first', [hole('GHSA-new')]), folder('nobase')).status, 1)
  assert.equal(run(folder('nofiles'), old).status, 2)
  assert.equal(run(folder('crashed', [], true), old).status, 2)
})
