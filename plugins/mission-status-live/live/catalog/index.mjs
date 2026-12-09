// The component catalog "mission-status/v1" (live/protocol/catalog.ts): 5 atoms, 5 molecules and 10 organisms, each
// a schema and a draw function the page runtime draws (live/page/render.mjs), plus the basic components it uses.
//
// A2UI v1.0 catalogs do not import one another, so this catalog re-exports the basic components it uses under its own
// id: their drawings are the page registry's (live/page/registry.mjs).

import { BASIC } from '../protocol/catalog.ts'
import { CATALOG_ID } from '../protocol/view.ts'
import { createRegistry } from '../page/registry.mjs'
import { ATOM_ENTRIES } from './atoms.mjs'
import { MOLECULE_ENTRIES } from './molecules.mjs'
import { ORGANISM_ENTRIES } from './organisms.mjs'

export { CATALOG_ID }

const BASIC_PURPOSE = {
  Text: 'A line of text.', Icon: 'A named icon.', Row: 'Parts side by side.', Column: 'Parts one under another.',
  List: 'A list of parts.', Card: 'A plain card around parts.', Tabs: 'Tabbed parts.', Divider: 'A rule between parts.',
  Modal: 'A part shown over the page.', Button: 'An action.', CheckBox: 'A box that is ticked or not.',
}
const basicDraws = createRegistry().draws

// Every entry: { name, level, purpose, schema, draw } (CatalogEntryMeta plus the schema and the drawing).
export const BASIC_ENTRIES = BASIC.map(name => ({ name, level: 'basic', purpose: BASIC_PURPOSE[name], schema: () => null, draw: basicDraws[name] }))
export const COMPONENTS = [
  ...ATOM_ENTRIES.map(e => ({ ...e, level: 'atom' })),
  ...MOLECULE_ENTRIES.map(e => ({ ...e, level: 'molecule' })),
  ...ORGANISM_ENTRIES.map(e => ({ ...e, level: 'organism' })),
]
const byName = new Map([...BASIC_ENTRIES, ...COMPONENTS].map(e => [e.name, e]))
export const entry = name => byName.get(name) ?? null

// Puts the catalog's drawings in a page registry in place of its fallbacks: `register` is the registry's register()
// (or the shell's globalThis.missionStatus.register).
export function registerCatalog(register) {
  for (const e of COMPONENTS) register(e.name, e.draw)
}

// The component check the writer validation takes (live/writer/validate.mjs, checkTemplate): null, or what is wrong.
export function componentCheck(component) {
  const e = byName.get(component?.component)
  return e ? e.schema(component) : `${JSON.stringify(component?.component)} is not in the catalog`
}
