# live view

A live HTML view of a coding session, drawn from A2UI messages. Work in progress; the pane in
`plugins/mission-status/` is unchanged and still the installed product.

| Folder | What it holds |
|---|---|
| `protocol/` | The contracts every part works to: events, the service's HTTP surface, the view model, the catalog and the writers. |
| `page/` | The page shell (`shell.html`, `shell.mjs`, `shell.css`), the runtime that applies A2UI messages and draws surfaces (`render.mjs`), the component registry (`registry.mjs`), the glue from the view model to surfaces (`glue.mjs`) and the template store (`templates.mjs`). |
| `catalog/` | The component catalog `mission-status/v1`: 5 atoms, 5 molecules and 10 organisms, each a schema and a drawing the page registers in place of its fallback (`registerCatalog`), the basic components it re-exports, and `componentCheck` for the writer check. `node live/catalog/gallery.mjs > gallery.html` writes a gallery of all 20 in light and dark from made-up data. |
| `service/` | The live service: one per machine on 127.0.0.1 from port 47800. It takes the hooks' events, redacts them, keeps them 7 days, folds them into each session's view and streams A2UI messages to the page. `start.mjs` is the plugin's SessionStart hook; `vendor.mjs` copies what the service runs into the plugin. |
| `writer/` | The model writers: prompts, the Decider, the CLI runner that runs with `MS_LIVE_WRITER=1`, and the check of every writer answer. |

The page shell knows only the five tabs. A writer adds a card (a new outcome), a column (a new entry in an
outcome's `columns`) or a composed part (a saved template) as data, and the page draws it with no new HTML.

Every writer runs the app's own CLI with `MS_LIVE_WRITER=1`. Every hook calls `isWriterRun()` from
`writer/guard.mjs` first and returns at once when it is true, so a writer never starts a view or another writer.

The plugin `plugins/mission-status-live/` is the route in Claude Code: its SessionStart command hook starts the service
and writes a flag that keeps the pane from opening by itself, its http hooks (each with a 1 second timeout) post every
other event, and its mod opens the session's page in the desktop app's browser pane once per session. The http hooks
post to port 47800 only, so the service must win that port; it reads its token from `MS_LIVE_TOKEN`, which the mod
sets. It carries a copy of the service, the protocol and the page: after a change to them, run
`node live/service/vendor.mjs` (CI fails on a stale copy). It needs Node 22.18 or later.

Tests: `node --test live/page/page.test.mjs live/writer/writer.test.mjs live/catalog/catalog.test.mjs live/service/service.test.mjs` (Node 22.18 or later, which runs the
protocol's TypeScript files directly).
