// The gallery: every catalog component drawn from its fixture, once in light and once in dark, side by side. Each is
// drawn the way the page draws it: an A2UI surface in the page runtime with the catalog registered over the fallbacks.
// usage: node live/catalog/gallery.mjs > gallery.html   (then open gallery.html in a browser)

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRegistry } from '../page/registry.mjs'
import { createRuntime, toHtml } from '../page/render.mjs'
import { CATALOG_ID, COMPONENTS, registerCatalog } from './index.mjs'
import { fixtures } from './fixtures.mjs'

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const esc = s => String(s).replace(/[&<>"]/g, ch => ESC[ch])
const css = name => readFileSync(new URL(name, import.meta.url), 'utf8')

// The drawn markup of one component's fixture surface.
export function drawFixture(name, now) {
  const registry = createRegistry()
  registerCatalog(registry.register)
  const runtime = createRuntime(registry.draws)
  const f = fixtures(now)[name]
  const id = `gallery:${name}`
  runtime.apply({ version: 'v1.0', createSurface: { surfaceId: id, catalogId: CATALOG_ID } })
  runtime.apply({ version: 'v1.0', updateComponents: { surfaceId: id, components: f.components } })
  if (f.data) runtime.apply({ version: 'v1.0', updateDataModel: { surfaceId: id, path: '/', value: f.data } })
  return toHtml(runtime.draw(id))
}

function theme(scheme, now) {
  const items = COMPONENTS.map(e => `<figure class="g-item" data-component="${e.name}">
<figcaption><strong>${e.name}</strong> <span class="g-level">${e.level}</span><br><span class="g-purpose">${esc(e.purpose)}</span></figcaption>
${drawFixture(e.name, now)}
</figure>`).join('\n')
  return `<section class="g-theme" data-theme="${scheme}" style="color-scheme:${scheme}" aria-label="${scheme}"><h2>${scheme === 'light' ? 'Light' : 'Dark'}</h2>\n${items}\n</section>`
}

export function galleryHtml(now = Date.now()) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>mission-status catalog gallery</title>
<style>
${css('../page/shell.css')}
${css('./catalog.css')}
body { background: #8a8799; }
.g-head { padding: 12px 18px; color: #fff; }
.g-head h1 { margin: 0; font-size: 18px; font-weight: 500; }
.g-themes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(380px, 100%), 1fr)); }
.g-theme { background: var(--bg); color: var(--fg); padding: 12px 18px; min-width: 0; overflow-wrap: anywhere; }
.g-theme h2 { margin: 0 0 8px; font-size: 16px; }
.g-item { margin: 0; padding: 12px 0; border-top: 1px solid var(--line); }
.g-item figcaption { margin-bottom: 8px; }
.g-level { color: var(--tone-accent); font-size: 12px; }
.g-purpose { color: var(--muted); font-size: 12px; }
</style>
</head>
<body>
<header class="g-head"><h1>Catalog ${CATALOG_ID}: ${COMPONENTS.length} components, made-up data</h1></header>
<main class="g-themes">
${theme('light', now)}
${theme('dark', now)}
</main>
<script>
// Timers tick from their start times, as in the page shell.
function tick() {
  const now = Date.now()
  for (const el of document.querySelectorAll('time[data-since]')) {
    const s = Math.max(0, Math.floor((now - Number(el.dataset.since)) / 1000))
    el.textContent = s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'
  }
}
tick(); setInterval(tick, 1000)
</script>
</body>
</html>
`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(galleryHtml())
