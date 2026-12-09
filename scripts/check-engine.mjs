// Fails when CI's engine (CLAUDE_CODE_VERSION in .github/workflows/ci.yml) is 2.1.337 or later and docs/engine.md
// records no passing run of the plugin tests on that version. 2.1.337 can hang the plugin tests: see docs/engine.md.
// usage: node scripts/check-engine.mjs
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const FIRST_UNPROVEN = '2.1.337'

const parts = v => v.split('.').map(Number)
/** Negative when a < b, zero when equal, positive when a > b. Versions are plain x.y.z. */
export function compareVersions(a, b) {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/** The engine version CI installs. */
export function ciVersion(ciYaml) {
  const m = ciYaml.match(/^\s*CLAUDE_CODE_VERSION:\s*["']?(\d+\.\d+\.\d+)["']?\s*$/m)
  if (!m) throw new Error('no CLAUDE_CODE_VERSION: x.y.z line in ci.yml')
  return m[1]
}

/** The versions in the "Passing runs" table of docs/engine.md. */
export function passingVersions(doc) {
  const section = doc.match(/## Passing runs\n([\s\S]*?)(?:\n## |$)/)?.[1] ?? ''
  return [...section.matchAll(/^\|\s*(\d+\.\d+\.\d+)\s*\|/gm)].map(m => m[1])
}

/** null when the version may run in CI, else the reason it may not. */
export function engineProblem(version, passing) {
  if (compareVersions(version, FIRST_UNPROVEN) < 0 || passing.includes(version)) return null
  return `CLAUDE_CODE_VERSION ${version} is ${FIRST_UNPROVEN} or later and docs/engine.md records no passing run on it. ` +
    `${FIRST_UNPROVEN} can hang the plugin tests. Run the plugin tests on ${version} (bash tests/plugin.test.sh), ` +
    'then add a row to the "Passing runs" table of docs/engine.md.'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url)
  const version = ciVersion(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'))
  const problem = engineProblem(version, passingVersions(readFileSync(new URL('docs/engine.md', root), 'utf8')))
  if (problem) { console.error(problem); process.exit(1) }
  console.log(`engine ${version}: allowed`)
}
