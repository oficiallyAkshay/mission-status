# Current and Timeline: hand-over (2026-11-28)

This file lets a new session, in any account, pick up the Current and Timeline work. It holds the owner's intent, his words, the rulings, the drafts and what is left. The host question (pane or live page) that grew out of this work has its own hand-over: [`live-view-handover.md`](live-view-handover.md), with the plan in [`../live-view-plan.md`](../live-view-plan.md).

## Intent, in one paragraph
The Progress tab stops being useful in open-ended sessions: the end state is known, but the path is not, so the stage cards fill with detours and lag the real state. The fix is to split Progress into two tabs. **Timeline** is an append-only log of what the agent did, one standardized verb per entry, each entry expandable to its items. **Current** shows only the outcomes that are still open. Its outcomes are not standardized: a model with spare tokens infers them and rewrites the tab, and it draws each outcome with the block that fits (checklist, cell grid, live table, chart and so on).

## The owner's words, in order
1. "I just realized something that I've been struggling to articulate for a while. What happens is in my sessions … they're not so much towards a fixed goal. Like the end state is known, but the path getting there is very, very unknown because like I'm learning, the system is learning, we're trying to build something new … So what happens is basically the mission statements progress tab becomes useless because I keep stop referring … this was now so messy that I can't read it and I don't know which section to pay attention to. Additionally, because mission status still lags status and is not 100% accurate most of the times … calling it progress adds a lot of opinion to it, but if you split it into two, right? If you split it into timeline and current. So timeline is like every step that you did, you researched, you planned, you built, you deployed, you investigated, you reproduced … And it's just a append only sort of timeline of things that the agent did. So you can sort of trace the overall history and then you can expand within each to see what the items were. But then current is only going to show the currently open outcomes, and this is not standardized outcomes, right? This can be outcomes of like update the memory file in 14 places and then it shows you, the list of the 14 places, or do something in a series or do something in parallel … this needs to be more outcomes or milestones or stages centric … this is where we have the benefit of this being inside the desktop app, where we can just use some more tokens to like make that inference and rewrite it. And then within this current one, right, is where we use all the dashboards and charts and tables and cells and all that other fancy stuff we added. And the system can dynamically choose which one to use … Ask me questions till you have clarity. And show me sketches of what this pane's current tab would look like for some of our own known outcome shapes, and an example of the timeline built from 3 real transcripts that have been archived."
2. Question dialog, round 1: Current is written by a separate model; Timeline by a script plus Haiku; his own messages are their own Timeline entries; the stage templates are "TBD".
3. Question dialog, round 2: Current opens first; Current is rewritten at each turn end and every 2 minutes; an outcome leaves Current on evidence; the main agent sends nothing.
4. "Start in new subsession: I'm also honestly beginning to wonder if we should be using the Claude mod pane at all … or if we should just like build an artifact or an HTML that we can update with like real-time data and animations every second … without it needing to author HTML code every time … what if we could just like author building blocks, which it could quickly put together, and data updates are instant, but like schema updates are also instant, but only UI and UX edits or new generation of HTML elements is like HTML coding … that is the bar that we need to meet … and if thats even feasible to begin with." (This became the live view work.)
5. "As for the UI review, I really like all the interactions. I think, for example, like review waves until a stop roll holds, the conductors on the board, that box. It feels like a regular active current box, but it needs to be in a minified sort of coming up next and dependent on the first box state. Yeah, timeline also looks fine, honestly. See if you can make those investigate measure brief labels a stack above the timestamp and be consistent with so that the log lines line up."
6. "cool ui looks good. Now wait for the decision for the pane versus HTML and the generative UI thing from the child session … only then can you like resume your work here."
7. "put everything (session transcript, my words, plan drafts, intent etc) into the repo so I can pick it up in a new account" and "Do not run a learning pass. do not run wrap up."

## Rulings (2026-11-26)
| Question | Ruling |
|---|---|
| Who writes Current | A separate mid-size model (Sonnet), at each turn end and every 2 minutes |
| Who writes Timeline | A script, with Haiku for the one-line labels |
| What the main agent sends | Nothing. The update tool and its standing rule go away |
| The owner's own messages | Their own Timeline entries (Brief, Correction, Ruling) |
| Which tab opens first | Current |
| When an outcome leaves Current | On evidence (a merged pull request, a passing check, a closed list), never on the agent's word |
| The 10 stage templates and stage cards | Not decided (TBD) |
| A box that waits on another box | Drawn as a small "up next" strip under the box it waits on, naming the condition ("after 2 clean") |
| Timeline layout | The verb sits above the time in one fixed-width column, so every log line starts at the same place |

## Timeline verbs (draft vocabulary, 18)
- **Owner entries** (drawn in purple): Brief, Correction, Ruling.
- **Work entries:** Research, Investigate, Reproduce, Measure, Plan, Review, Build, Fix, File, Merge, Monitor, Learn, Detour, Result, Wrap up.

Each entry is one line: verb, time, a short label. It expands to its items (commands, files, findings). Entries only append; a later entry corrects an earlier one, never an edit.

## Current block kinds (draft)
| Block | Outcome shape it draws |
|---|---|
| Checklist | "Change N places": each place is a row, ticked on evidence (for example 9 of 14) |
| Cell grid | Many items × one state each (for example CI checks per repository) |
| Live table | Rows with live numbers (for example CI run time per repository) |
| Chart | A number over time (for example disk use a day) |
| Hypotheses | A cause hunt: each cause open, testing, ruled out or confirmed |
| Review waves | Repeated review rounds until one holds clean |
| Decision rows | Questions that wait on the owner, each with its recommendation |
| Series | One thing done N times in order (for example ticket 18 of 24) |
| Up next strip | A box that starts only after another box's condition holds |

The live view plan carries these as the A2UI catalog "mission-status/v1".

## Drafts made
- A sketch page with five Current examples (CI cells and live table; review waves with an up-next strip and four decisions; disk hypotheses with a chart; a memory checklist; a ticket series) and three Timelines rebuilt from three archived sessions. It compared them with the old pane, which drew 28 updates on 4 stages for one of those sessions. The page holds other projects' session content, so it stays out of this public repository (see below).
- Product plan revision 7 (Current and Timeline, the block catalog, the host) was outlined but not written. The live view plan now covers the catalog and the host, so revision 7 only needs the Current and Timeline rulings above and a link to that plan.

## What is left
| Item | Waits on |
|---|---|
| Write product plan revision 7: the rulings above, the verb list, and a link to the live view plan | The owner's yes |
| Decide the stage templates (keep, fold into Current, or drop) | The owner |
| Build Current and Timeline as tabs of the live view | The live view workstreams (live-tabs), which wait on the conductor-of-conductors ticket |
| Delete the private probe artifact the feasibility study published | The owner's yes |

## Kept outside this repository
The repository is public. The raw and cleaned session transcripts and the sketch page hold local paths, an email address and other projects' session content, so they are kept in a private folder on the owner's dev MacBook, next to the live view's private bundle.
