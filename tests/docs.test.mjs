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
