// Lists the copies jscpd found, as Markdown for the run summary, the new ones first.
// usage: node scripts/jscpd-summary.mjs <head report.json> [<base report.json>]
// A copy is new when no copy of the base holds the same code. It only reports: it always exits 0.
import { readFileSync } from 'node:fs'

const read = path => JSON.parse(readFileSync(path, 'utf8')).duplicates ?? []
const where = f => `${f.name}:${f.start}-${f.end}`
const [headPath, basePath] = process.argv.slice(2)
const head = read(headPath)
const known = new Set(basePath ? read(basePath).map(d => d.fragment) : [])
const fresh = head.filter(d => !known.has(d.fragment))
const old = head.filter(d => known.has(d.fragment))
const row = d => `- ${where(d.firstFile)} and ${where(d.secondFile)} (${d.lines} lines)`
const out = [`### jscpd: ${head.length} copies, ${fresh.length} new`]
if (!basePath) out.push('The base report is missing, so no copy is told apart as new.')
out.push('', fresh.length ? '**New in this pull request**' : 'No new copy.', ...fresh.map(row))
if (old.length) out.push('', '**Already on the base branch**', ...old.map(row))
console.log(out.join('\n'))
