// Tests that the agent guide and the product plan state only true things.
// usage: node --test tests/docs.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')

test('each test file the agent guide names exists at that path from the repository root', () => {
  const paths = [...read('AGENTS.md').matchAll(/`(?:bash |node --test )?([\w./-]+\.test\.[a-z]+)`/g)].map(m => m[1])
  assert.ok(paths.length > 0, 'AGENTS.md names no test file')
  assert.deepEqual(paths.filter(p => !existsSync(new URL(p, root))), [])
})

test('the product plan asks for no test of the unbuilt subsessions and lists no open decision', () => {
  const plan = read('docs/product-plan.md')
  const done = plan.match(/## Done when\n([\s\S]*?)\n## /)?.[1]
  assert.ok(done, 'no "Done when" section in docs/product-plan.md')
  assert.doesNotMatch(done, /child/)
  assert.doesNotMatch(plan, /## Open decision/)
})

test('the Mission Reports skill starts and stops on its phrases, keeps the report form, and feeds the goal row by its real tool name', () => {
  const skill = read('plugins/mission-status/skills/mission-reports/SKILL.md')
  assert.match(skill, /^---\nname: mission-reports\ndescription: .+\n---\n/)
  for (const phrase of ['"start mission reports"', '"stop mission reports"', '<Goal>: <x> of <y> left · ETA <time or unknown>', 'Helpers Running: <n>', 'every 2 minutes', '`unread`'])
    assert.ok(skill.includes(phrase), `the skill does not say ${phrase}`)
  const tool = read('plugins/mission-status/hooks/band.tsx').match(/GOALS_TOOL = '([^']+)'/)?.[1]
  assert.ok(tool, 'no GOALS_TOOL in band.tsx')
  assert.ok(skill.includes(`\`${tool}\``), `the skill does not name the goal row tool ${tool}`)
  assert.ok(skill.includes('`[]`'), 'the skill does not hide the goal row with [] on stop')
})
