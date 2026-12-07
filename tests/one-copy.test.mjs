// Two rules live once, in plugins/mission-status/hooks/model.ts: the update tool's name (UPDATE_TOOL) and the
// list of the newest 30 pull requests (unionRefs). A copy in another file can drift from it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const HOOKS = new URL('../plugins/mission-status/hooks/', import.meta.url).pathname
const others = readdirSync(HOOKS)
  .filter(f => /\.tsx?$/.test(f) && f !== 'model.ts')
  .map(f => ({ f, text: readFileSync(join(HOOKS, f), 'utf8') }))

test('only model.ts spells the update tool name; the other files import UPDATE_TOOL', () => {
  const copies = others.filter(({ text }) => /['"`]mcp__mission-status__update['"`]/.test(text)).map(({ f }) => f)
  assert.deepEqual(copies, [])
})

test('only model.ts keeps the newest 30 pull requests; the other files import unionRefs', () => {
  const copies = others.filter(({ text }) => /\.filter\(\s*\w+\s*=>\s*!\w+\.includes\(\w+\)\s*\)\s*\]\s*\.slice\(\s*-30\s*\)/.test(text)).map(({ f }) => f)
  assert.deepEqual(copies, [])
})
