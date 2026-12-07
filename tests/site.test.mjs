// Tests the website copy: the FAQ text for search engines (JSON-LD) must say what readers see.
// usage: node --test tests/site.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8')
const text = s => s.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

test('the FAQ for search engines has the same questions and answers as the visible FAQ', () => {
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1])).find(x => x['@type'] === 'FAQPage')
  assert.ok(ld, 'no FAQPage JSON-LD in site/index.html')
  const hidden = ld.mainEntity.map(q => [q.name, q.acceptedAnswer.text])
  const shown = [...html.matchAll(/<details class="qa"><summary>(.*?)<i[^>]*><\/i><\/summary><div class="qa-a">([\s\S]*?)<\/div><\/details>/g)]
    .map(m => [text(m[1]), text(m[2])])
  assert.ok(shown.length > 0, 'no visible FAQ in site/index.html')
  assert.deepEqual(hidden, shown)
})
