// The page runtime: holds A2UI surfaces, applies A2UI messages to them and draws each surface from its component
// list and data model. It runs in the page and in Node (tests, a server-side first draw), so it touches no DOM:
// it draws plain nodes, { tag, attrs, children }, that toHtml or the shell turns into markup.
//
// A new card, column or composed part reaches the page as data (updateDataModel) or as components
// (updateComponents); the page shell never changes.

// ── Surfaces and messages ──

export function createRuntime(registry) {
  const surfaces = new Map()
  return {
    surfaces,
    apply(message) {
      const [kind, body] = Object.entries(message).find(([k]) => k !== 'version') ?? []
      if (!body || typeof body.surfaceId !== 'string') return null
      const id = body.surfaceId
      if (kind === 'createSurface') {
        surfaces.set(id, { id, catalogId: body.catalogId ?? null, components: new Map(), data: {} })
      } else if (kind === 'deleteSurface') {
        surfaces.delete(id)
      } else {
        const s = surfaces.get(id)
        if (!s) return null
        if (kind === 'updateComponents') for (const c of body.components ?? []) s.components.set(c.id, c)
        else if (kind === 'updateDataModel') s.data = setAt(s.data, body.path ?? '/', body.value)
        else return null
      }
      return id
    },
    draw(surfaceId) {
      const s = surfaces.get(surfaceId)
      if (!s || !s.components.has('root')) return null
      return drawComponent({ registry, surface: s, templates: templatesOf(s.data) }, s.components, 'root', s.data, 0)
    },
  }
}

// ── JSON Pointer (RFC 6901), absolute ("/a/b") or relative to the current scope ("b") ──

const unescape = t => t.replaceAll('~1', '/').replaceAll('~0', '~')
const tokens = p => (p === '' || p === '/' ? [] : p.replace(/^\//, '').split('/').map(unescape))

export function getAt(root, scope, path) {
  let v = path.startsWith('/') ? root : scope
  for (const t of tokens(path)) {
    if (v == null || typeof v !== 'object') return undefined
    v = v[t]
  }
  return v
}

export function setAt(root, path, value) {
  const ts = tokens(path)
  if (ts.length === 0) return value ?? {}
  const out = Array.isArray(root) ? [...root] : { ...(root ?? {}) }
  let cur = out
  for (let i = 0; i < ts.length - 1; i++) {
    const next = cur[ts[i]]
    cur[ts[i]] = Array.isArray(next) ? [...next] : { ...(next ?? {}) }
    cur = cur[ts[i]]
  }
  const last = ts.at(-1)
  if (value === undefined) delete cur[last]
  else cur[last] = value
  return out
}

// ── Drawing ──

const MAX_DEPTH = 40

// A prop is a literal, or { path } bound to the data model. A prop the component leaves out falls back to the field
// of the same name in the current scope, so an organism drawn for an outcome reads that outcome's own fields.
function propsOf(c, root, scope) {
  const props = {}
  for (const [k, v] of Object.entries(c)) {
    if (k === 'id' || k === 'component' || k === 'children' || k === 'child') continue
    props[k] = v && typeof v === 'object' && typeof v.path === 'string' ? getAt(root, scope, v.path) : v
  }
  return new Proxy(props, {
    get: (t, k) => (k in t ? t[k] : scope && typeof scope === 'object' && typeof k === 'string' ? scope[k] : undefined),
  })
}

function drawComponent(ctx, components, id, scope, depth) {
  const c = components.get(id)
  if (!c || depth > MAX_DEPTH) return null
  const draw = ctx.registry[c.component]
  if (!draw) return null
  const props = propsOf(c, ctx.surface.data, scope)
  const children = () => childrenOf(ctx, components, c, scope, depth)
  const kit = {
    children,
    // Draws a saved template for one scope; its relative paths resolve against that scope.
    template(name, s) {
      const t = ctx.templates[name]
      if (!t || !Array.isArray(t.components)) return null
      return drawComponent(ctx, new Map(t.components.map(x => [x.id, x])), t.rootId, s, depth + 1)
    },
    // Draws another registry component for a scope, with no component object of its own.
    part(component, s, extra = {}) {
      return drawComponent(ctx, new Map([['_', { id: '_', component, ...extra }]]), '_', s, depth + 1)
    },
  }
  const node = draw(props, kit, scope)
  if (node && typeof node === 'object') node.attrs = { ...node.attrs, 'data-id': id, 'data-c': c.component }
  return node
}

// children: a list of ids, or a template { componentId, path } drawn once per item of the array or map at path.
function childrenOf(ctx, components, c, scope, depth) {
  const spec = c.children ?? (c.child ? [c.child] : [])
  if (Array.isArray(spec)) return spec.map(id => drawComponent(ctx, components, id, scope, depth + 1)).filter(Boolean)
  if (spec && typeof spec.componentId === 'string' && typeof spec.path === 'string') {
    const items = getAt(ctx.surface.data, scope, spec.path)
    const list = Array.isArray(items) ? items : items && typeof items === 'object' ? Object.values(items) : []
    return list.map(item => drawComponent(ctx, components, spec.componentId, item, depth + 1)).filter(Boolean)
  }
  return []
}

function templatesOf(data) {
  const t = data && typeof data === 'object' ? data.templates : null
  return t && typeof t === 'object' ? t : {}
}

// ── Markup ──

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = s => String(s).replace(/[&<>"']/g, ch => ESC[ch])

export function toHtml(node) {
  if (node == null || node === false) return ''
  if (typeof node !== 'object') return esc(node)
  const attrs = Object.entries(node.attrs ?? {})
    .filter(([, v]) => v != null && v !== false)
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join('')
  return `<${node.tag}${attrs}>${(node.children ?? []).map(toHtml).join('')}</${node.tag}>`
}

// The same node tree as DOM nodes, for the shell. `doc` is the page's document.
export function toDom(node, doc) {
  if (node == null || node === false) return doc.createTextNode('')
  if (typeof node !== 'object') return doc.createTextNode(String(node))
  const el = doc.createElement(node.tag)
  for (const [k, v] of Object.entries(node.attrs ?? {})) if (v != null && v !== false) el.setAttribute(k, String(v))
  for (const child of node.children ?? []) el.appendChild(toDom(child, doc))
  return el
}
