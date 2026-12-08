# live view

A live HTML view of a coding session, drawn from A2UI messages. Work in progress; the pane in
`plugins/mission-status/` is unchanged and still the installed product.

| Folder | What it holds |
|---|---|
| `protocol/` | The contracts every part works to: events, the service's HTTP surface, the view model, the catalog and the writers. |
| `page/` | The page shell (`shell.html`, `shell.mjs`, `shell.css`), the runtime that applies A2UI messages and draws surfaces (`render.mjs`), the component registry (`registry.mjs`), the glue from the view model to surfaces (`glue.mjs`) and the template store (`templates.mjs`). |
| `catalog/` | The component catalog `mission-status/v1`: 5 atoms, 5 molecules and 10 organisms, each a schema and a drawing the page registers in place of its fallback (`registerCatalog`), the basic components it re-exports, and `componentCheck` for the writer check. `node live/catalog/gallery.mjs > gallery.html` writes a gallery of all 20 in light and dark from made-up data. |
| `writer/` | The model writers: prompts, the Decider, the CLI runner that runs with `MS_LIVE_WRITER=1`, and the check of every writer answer. |

The page shell knows only the five tabs. A writer adds a card (a new outcome), a column (a new entry in an
outcome's `columns`) or a composed part (a saved template) as data, and the page draws it with no new HTML.

Every writer runs the app's own CLI with `MS_LIVE_WRITER=1`. Every hook calls `isWriterRun()` from
`writer/guard.mjs` first and returns at once when it is true, so a writer never starts a view or another writer.

Tests: `node --test live/page/page.test.mjs live/writer/writer.test.mjs live/catalog/catalog.test.mjs` (Node 22.18 or later, which runs the
protocol's TypeScript files directly).
