// An installed plugin gets only its own folder, so the live plugin carries a copy of the service and what it runs:
// the protocol, the page, the catalog, the tabs and the writer runner with its guard. This writes that copy; CI fails when the copy differs from a fresh one.
// usage: node live/service/vendor.mjs

import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const TARGET = join(ROOT, 'plugins/mission-status-live/live')

// Each folder and the files of it the service needs; test files stay out.
export const PARTS = {
  protocol: name => name.endsWith('.ts'),
  service: name => name.endsWith('.mjs') && !name.endsWith('.test.mjs') && !['vendor.mjs', 'latency.mjs'].includes(name),
  catalog: name => /^[a-z]+\.(mjs|css)$/.test(name) && !['gallery.mjs', 'fixtures.mjs'].includes(name),
  page: name => ['glue.mjs', 'render.mjs', 'registry.mjs', 'shell.html', 'shell.css', 'shell.mjs'].includes(name),
  writer: name => ['guard.mjs', 'runner.mjs', 'prompts.mjs', 'validate.mjs'].includes(name),
  'tabs/current': name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'),
  'tabs/runbook': name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'),
  'tabs/timeline': name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'),
  'tabs/prs': name => name === 'prs.mjs',
  'tabs/watches': name => name === 'watches.mjs',
  port: name => name === 'update.mjs',
}

export function vendor(target = TARGET) {
  rmSync(target, { recursive: true, force: true })
  for (const [part, keep] of Object.entries(PARTS)) {
    mkdirSync(join(target, part), { recursive: true })
    for (const name of readdirSync(join(ROOT, 'live', part)).filter(keep)) cpSync(join(ROOT, 'live', part, name), join(target, part, name))
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) vendor()
