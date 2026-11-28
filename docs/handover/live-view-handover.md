# Live view: hand-over (2026-11-28)

This file lets a new session, in any account, pick up the live view work. It holds the owner's intent, his words, what was found and decided, and what is left. The plan itself is [`docs/live-view-plan.md`](../live-view-plan.md); the contracts are in [`live/protocol/`](../../live/protocol/).

## Intent, in one paragraph
mission-status becomes a real-time generative UI for coding sessions, and not only a Claude desktop pane. A local service fed by each coding app's own hooks serves one live HTML view. The view is built from atoms, molecules and organisms: a model or a decision model picks the layout and the parts, and composes new molecules and organisms from the atoms on the fly, inside a fixed catalog and schema. The view has the tabs Current, Timeline, PRs, Watches and Runbook. Data and schema changes draw in under 1 s with no new HTML. As much as possible is read without a model. The 0.18 pane is not retired: the live view becomes the default route beside it.

## The owner's words, in order
Background rulings brought in from the parent session (2026-11-26): the Progress tab splits in two. Timeline only appends, and is written by a script plus a small model. Current holds only the open outcomes, rewritten by a mid-size model at each turn end and every 2 minutes. Each outcome is drawn as one block kind (checklist, cell grid, live table, chart, hypotheses, review waves, decision rows, series). The main agent sends nothing to the view. The stage templates are not decided yet. His bar for a page host: a block library the writer composes without HTML; data and schema updates showing at once (under 1 s, able to animate every second); HTML written only for new UI or a new kind of block; reliable and deterministic enough to count as real time.

His messages in this session:

1. "Because what we're essentially actually trying to build is a real-time generative UI framework, right? Which if we build it in HTML, it can have uses beyond Claude Code … ideally without needing to spin up a server or anything. But I guess as long as that is silent without needing elevated permissions, that's fine … maybe with an intake form. … this needs to be atoms and molecules and organism building blocks, with the ability for these organisms and molecules to have their atoms changed on demand on the fly, and for the system to stick these together … We have the current and the timeline and the PRs and the runbook and whatnot tabs. Within that, I think we need to be generative UI. I think even timeline will need generative UI, because some log lines will need expansion, some will not, some will be multi-nesting … does this already exist? … the reasoning will still be like a Jev class model, perhaps. But if there's something that already encodes a Jev class model to build this rapidly, then maybe, yeah, we should just reuse that."
2. "summarize concise answer to key questions"
3. "So the in-app browser can't show an HTML with live data? That sounds strange."
4. "Okay, I mean, but starting localhost is very simple, right? Like Claude can do that natively and all of that stuff."
5. "… the mod will not output to a pane. It will output to HTML and start a local server, right? And then because it's HTML, we can easily extend it to other coding apps as well. So … investigate if we can do this localhost through Claude hooks route without a mod, or if the mod is necessary. And if the mod is necessary, investigate if there's an approach that helps us easily scale from this coding app to all coding apps, like the major ones at least, Codex and whatever Google has."
6. "concise pl"
7. "… the server can just shell out to Claude Code Terminal CLI … Or are there other ways of using the desktop's saved login? This also means that we should try to make as much data as possible deterministically read so that we minimize the things that need model access."
8. "… The only thing we need to verify is like, can it open the HTML tab also automatically within the app with the local server? And it should ensure that if that session is also running other preview local servers or other things, this always maintains distinctness from that and doesn't like accidentally mess up that one. The next thing we need to investigate is what libraries can we string together to get us this generative runtime UI thing for our shape, and what glue code do we need to write and what components do we need to author ourselves."
9. "So I guess what is lit and what is A to UI and what does the writer prompt do? Like basically, is this everything that I described when I described generative UI, where it will pick the layout and the component and the information design, and it can create its own molecules and organisms from the atoms on the fly, but it also follows a schema and building block structure? … And will this benefit from Jev? And yes, test the localhost opening tab in a new session. Go for it."
10. "Okay, I guess we can use A2UI and lit then. … This solves our problem when it comes to a reputable source. I think we can use Jev to rapidly build new atoms or rapidly build new molecules or organisms on the fly rather than relying on reasoning per se. … we have the migration to HTML localhost, the expansion of coverage area to multiple coding harnesses, and the adoption of this generative UI system, and building of the shipping building blocks, and updating the tabs … current, timeline, PRs, watched, etc., and a port over of the existing UI as well. … Set up a subsession for each of these dedicatedly, give it very detailed instructions, but do that after you first finalize the plan strategy and architecture and high level plan. And in all of this, don't retire the current mission status, just build it as an alternate default route for mission status that just always keeps running … so that we can test it locally."
11. "Show the plan first"
12. "Merge the plan to repo for safekeeping. This is a good candidate for another conductor of conductors, the COC system. We will build this after the experiment COC session has built the COC system out after NIR-1183."
13. "Don't file the COC right now. Just save the plan in the repo and wait for the experiment COC session to tell you when it's done so that you can then file your COC ticket."
14. "summarize progress so far, what's left."
15. "put everything (session transcript, my words, plan drafts, intent etc) into the repo so I can pick it up in a new account" and "Do not run a learning pass. do not run wrap up."

## What was found (all probed or cited; details in the report)
| Question | Answer | Evidence |
|---|---|---|
| Live Artifact as host | Fast, but only the agent's own tool call can write to it (about 3 s a call), so it fails the "agent sends nothing" rule | Probe: store commit to paint 65 to 147 ms; a hidden page got data in 50 ms and drew it when shown |
| Local `file://` page in the in-app browser | Does not update: the pane shows a fixed copy | Probe: 0 updates in about 15 s |
| Localhost page in the in-app browser | Live | Probe: p50 119 ms, p95 299 ms over 30 samples (250 ms poll) |
| Mod needed for the data? | No. Ordinary hooks post events to a URL (`type: "http"`), may start a background server, and ship in a plugin | Claude Code hooks reference |
| Mod needed to open the tab? | Yes, a thin one. `$.tool.call` of the browser tool's `preview_start` from `session.start` opened a live tab | Probe: 319 ms, no prompt, another localhost tab left alone; each call opens a new tab, so reuse your own |
| Other coding apps | Codex, Gemini CLI, Cursor and Copilot CLI all have hooks with session, prompt, tool and stop events plus a session id | Their official hook docs; only Claude Code has the HTTP hook type |
| Model access from the service | Shell out to each app's CLI. On the owner's Mac the terminal `claude` CLI reports "not logged in"; whether `claude -p` works from a hook-started service is unverified | `claude auth status` probe |
| Generative UI prior art | A2UI v1.0 (Google, Apache-2.0) fits best; also json-render, OpenUI, AG-UI, MCP Apps | A2UI spec and repos; A2UI lists decision-model support (such as Jev) as roadmap, not shipped |
| Library stack | `@a2ui/web_core` + `@a2ui/lit` (0.16, pin), basic catalog for base atoms, `@a2ui/agent` for the writer prompt, server-sent events, uPlot, `@lit-labs/motion`, `@lit-labs/virtualizer` | npm registry and A2UI READMEs |

The full report, with every measurement: [`pane-or-page-report.html`](pane-or-page-report.html). The throwaway probes: [`probes/`](probes/).

## Decisions taken
The decisions table in [`docs/live-view-plan.md`](../live-view-plan.md) lists them with a recommendation each. In short: a separate live plugin beside the 0.18 pane; Node 22 for the service in v1; each app's CLI for model calls; a generic decider slot for pick-one choices (a faster decision model can be pointed at it from local config); a store for saved compositions; pinned A2UI versions; no stage templates in the live view. An independent review found 14 problems in the first draft, 5 of them blockers; all are fixed, and the plan lists each one.

## What is left
| Item | Waits on |
|---|---|
| File one conductor-of-conductors (COC) ticket that runs the plan's six workstreams | The experiment COC session reporting that the COC system is built (after NIR-1183) |
| The six workstreams (live-core, live-genui, live-blocks, live-tabs, live-port, live-harnesses) | That COC ticket. Each workstream's brief is drafted in the plan: owner, folder, outcome, dependencies |
| Check that `claude -p` works from a hook-started service | Workstream live-core, first step |
| Check that a mod can bring a hidden browser pane into view | Workstream live-core |

## Kept outside this repository
The repository is public, so these stay out of it: the raw session transcripts (they hold local paths, an email address and other projects' details), the owner's sketch of Current and Timeline (it shows other projects' session content), and the side-session notes. They travel as a private bundle the owner keeps.
