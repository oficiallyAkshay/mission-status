// Fails only for a known security hole that this pull request adds: the head is scanned, and so is the base, and a hole
// the base already has does not count. A scan that cannot run fails; it never reads as a pass.
// usage: node scripts/osv-new.mjs <head folder> <base folder>
// OSV_BIN: an osv-scanner program to run instead of the pinned container image in .github/repo-checks/Dockerfile.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [head, base] = process.argv.slice(2).map(d => resolve(d))
if (!head || !base) { console.error('usage: node scripts/osv-new.mjs <head folder> <base folder>'); process.exit(2) }

const image = readFileSync(new URL('../.github/repo-checks/Dockerfile', import.meta.url), 'utf8').match(/^FROM (\S+)/m)?.[1]
if (!image && !process.env.OSV_BIN) { console.error('osv-scanner: no image in .github/repo-checks/Dockerfile'); process.exit(2) }

/** The holes of one folder, as "package@version id". Exit 1 is "holes found"; 128 is "no package files". */
function scan(dir, noFilesOk) {
  const args = ['scan', 'source', '--format', 'json', '-r', '.']
  const [cmd, argv, cwd] = process.env.OSV_BIN
    ? [process.env.OSV_BIN, args, dir]
    : ['docker', ['run', '--rm', '-v', `${dir}:/src:ro`, '-w', '/src', image, ...args], undefined]
  const run = spawnSync(cmd, argv, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (run.status === 128 && noFilesOk) return new Set()
  if (run.error || (run.status !== 0 && run.status !== 1)) {
    console.error(`osv-scanner failed on ${dir}: exit ${run.status} ${run.error ?? ''}\n${run.stderr}`)
    process.exit(2)
  }
  const found = new Set()
  for (const r of JSON.parse(run.stdout).results ?? [])
    for (const p of r.packages ?? [])
      for (const v of p.vulnerabilities ?? []) found.add(`${p.package.name}@${p.package.version} ${v.id}`)
  return found
}

const before = scan(base, true)
const after = scan(head, false)
const added = [...after].filter(h => !before.has(h))
const kept = [...after].filter(h => before.has(h))
console.log(`osv-scanner: ${after.size} known holes in the head, ${kept.length} already on the base, ${added.length} added`)
for (const h of kept) console.log(`::warning title=osv-scanner::already on the base: ${h}`)
for (const h of added) console.log(`::error title=osv-scanner::added by this pull request: ${h}`)
process.exit(added.length ? 1 : 0)
