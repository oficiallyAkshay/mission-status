// The page shell's script. It reads A2UI messages from the service's stream, applies them to the runtime and draws
// each tab's surface into its panel. All it knows is the five tabs; every card, column and part comes as a message.

import { createRuntime, toDom } from './render.mjs'
import { createRegistry } from './registry.mjs'

const TABS = ['current', 'timeline', 'prs', 'watches', 'runbook']
const session = decodeURIComponent(location.pathname.split('/').pop() ?? '')
const registry = createRegistry()
const runtime = createRuntime(registry.draws)

// The catalog's own elements register here by name when they load; until then the fallback drawings show.
globalThis.missionStatus = { register: (name, draw) => { registry.register(name, draw); redrawAll() } }
import('./catalog/index.mjs').then(catalog => { catalog.registerCatalog(registry.register); redrawAll() }, () => {})

function panelFor(surfaceId) {
  const tab = surfaceId.slice(surfaceId.lastIndexOf(':') + 1)
  return TABS.includes(tab) ? document.getElementById(`tab-${tab}`) : null
}

function redraw(surfaceId) {
  const panel = panelFor(surfaceId)
  if (!panel) return
  const node = runtime.draw(surfaceId)
  panel.replaceChildren(...(node ? [toDom(node, document)] : []))
  tick()
}

function redrawAll() {
  for (const id of runtime.surfaces.keys()) redraw(id)
}

// Timers tick here from their start times; the service sends nothing each second.
function tick() {
  const now = Date.now()
  for (const el of document.querySelectorAll('time[data-since]')) {
    const s = Math.max(0, Math.floor((now - Number(el.dataset.since)) / 1000))
    el.textContent = s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  }
}

for (const button of document.querySelectorAll('[role="tab"]')) {
  button.addEventListener('click', () => {
    for (const b of document.querySelectorAll('[role="tab"]')) b.setAttribute('aria-selected', String(b === button))
    for (const tab of TABS) document.getElementById(`tab-${tab}`).hidden = button.dataset.tab !== tab
  })
}

// Loading until the first message; "not connected" when the stream fails or stays silent for 10 s. The last good
// drawing stays on screen under the message.
const state = document.getElementById('state')
let loaded = false
const say = (text, offline = false) => {
  state.textContent = text
  state.hidden = !text
  state.classList.toggle('ms-state-offline', offline)
}
const silent = setTimeout(() => { if (!loaded) say('Not connected: the live service sent nothing in 10 seconds.', true) }, 10_000)

const stream = new EventSource(`/v1/stream/${encodeURIComponent(session)}`)
stream.onopen = () => { if (loaded) say('') }
stream.onerror = () => say(loaded ? 'Not connected to the live service. Showing the last view; it retries by itself.' : 'Not connected: the live service does not answer.', true)
stream.onmessage = e => {
  let message
  try { message = JSON.parse(e.data) } catch { return }
  const id = runtime.apply(message)
  if (!id) return
  if (!loaded) { loaded = true; clearTimeout(silent); say('') }
  redraw(id)
}
setInterval(tick, 1000)
