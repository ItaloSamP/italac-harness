# Research: visual and UX inspirations for the Harness Hub

Date: 2026-12-01. Scope: evolve the current dark blue-grey look (no re-theme, no serif/warm palette).
Method: raw READMEs and docs fetched with node `fetch`; two README screenshots viewed (vibe-kanban, CrewView). Anything marked "not opened" was not read.

## A. Open-source agent / AI-coding dashboards

| # | Name | URL | Evidence | Borrow | Avoid |
|---|------|-----|----------|--------|-------|
| 1 | CrewView | https://github.com/ovsec/crewview | README + screenshot `screenshots/03-kanban.png` viewed. Dark, near-black. | Sidebar with small uppercase section labels (MONITOR, SOURCES) and count chips on items (Sessions 19, Live 1); 2px active bar on the left of the active item; one status dot per source; kanban columns whose identity is a thin colored top edge plus dot plus count; dashed "Empty" placeholders; a single "1 running" pill in the top bar; sub-agents nested under the parent. | Columns fixed at four equal widths clip on narrow screens; very low text contrast on secondary labels. |
| 2 | Kanban Code (langwatch) | https://github.com/langwatch/kanban-code | README read (columns table, CLI). Screenshot not viewed. | Columns named by real signal, not manual state: Backlog, In Progress, Waiting (agent needs you), In Review (PR open). One card bundles session + worktree + PR + terminal, so the card is the single place for context. `status` summary of cards, terminals, tokens, cost. | Native macOS app, so no web layout to copy directly. |
| 3 | Vibe Kanban (BloopAI) | https://github.com/BloopAI/vibe-kanban | README + `vibe-kanban-screenshot-overview.png` viewed. README says the project is sunsetting. | Board on the left, issue/workspace detail as a right-hand panel that keeps the board visible (master-detail without a blocking modal); status dots color-coded per column; filter tabs (Active / All / Backlog / Cancelled) plus Team/Personal segmented control plus search in one toolbar row; ID like `STU-3` in mono above the title; live "just now" micro-status inside the card. | Light theme with a burnt-orange accent used on several buttons (competes for attention); empty columns are plain whitespace. |
| 4 | Claude Squad | https://github.com/smtg-ai/claude-squad | README read. Screenshot `assets/screenshot.png` not viewed. | Two-pane model: list of sessions left, preview/diff tabs right (`tab` switches). Keyboard-first: `n` new, `j/k` navigate, `o` open. Pause/resume as explicit states. | TUI constraints (no hover, no drag). |
| 5 | claude-code-kanban (NikiforovAll) | https://github.com/NikiforovAll/claude-code-kanban | README read. Screenshots are linked as webp, not viewed. | Board + session list + agents log + session log (tool calls in order) as distinct panes; task panel shows "waits on / blocks"; runs as a tab beside Cost, Marketplace, Memory in a "hub" at localhost:3540 (same IA idea as the Hub); keyboard shortcuts per view. | Ships its own themes (ember); not needed. |
| 6 | OpenHands | https://github.com/OpenHands/OpenHands | README only skimmed: "Agent Canvas" with switchable backends (local, remote, cloud). UI not viewed. | Backend/environment switcher as a first-class, always-visible control (maps to Hub Multi-AI). | Not verified beyond README; do not rely on layout claims. |

Also seen in search results, not opened: epatel/claude-agents-dashboard, dlupiak/claude-session-dashboard, appaquet/ccmon, claudedash (yunusemrgrl.github.io/claudedash). Not searched: opencode/Crush web UIs, Cline/Roo kanban, Conductor (closed source).

## B. Polished developer dashboards / design systems

| # | Name | URL | Evidence | Borrow | Avoid |
|---|------|-----|----------|--------|-------|
| 7 | Linear refresh | https://linear.app/now/behind-the-latest-design-refresh and https://linear.app/now/how-we-redesigned-the-linear-ui | Read. | Navigation chrome should recede: the sidebar was made "a few notches dimmer" so the work area wins. Not every element carries equal weight. Borders were softened (rounded ends, lower contrast) after they "quietly proliferated". Stated goal: reduce visual noise, keep alignment, raise hierarchy and density. Alignment of labels, icons and buttons in sidebar/tabs is felt rather than seen. | Linear moved toward warmer grey; the user wants to stay blue-grey. Copy the restraint, not the hue. |
| 8 | Vercel Geist | https://vercel.com/geist/colors and https://vercel.com/geist/introduction | Read (colors page). | 10 scales with defined roles: Background 1 for pages and components, Background 2 "sparingly"; colors 1-3 are component bg default/hover/active; 4-6 border default/hover/active; solid gray borders by default, gray-alpha only when edge must blend; "keep the divider inside the border"; overlapping alpha borders show seams. Mono typeface sits next to Sans. | Geist is near-monochrome; the Hub still needs its blue accent. |
| 9 | GitHub Primer | https://primer.style/product/ui-patterns/navigation , .../empty-states , .../progressive-disclosure | Read. | Parent-detail navigation: sidebar stays while detail changes; PageHeader says where you are and carries breadcrumb / "up a level"; section headings reflect hierarchy; empty state = primary text states purpose, secondary text explains, one primary action, optional secondary link; progressive disclosure must not disorient initial focus, pair icons with text. | GitHub density is table-heavy; not needed for the planner. |
| 10 | Grafana dashboard best practices | https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/ | Read. | "A dashboard should tell a story or answer a question"; if it has no goal, question whether it should exist (direct answer to "each section needs a purpose"). Large-to-small, general-to-specific ordering; hierarchical dashboards with drill-down; one row per service in data-flow order; RED (rate/errors/duration) for symptoms vs USE for causes; panel description on hover "i". | Grafana's panel grid is too dense for kanban/planner. |
| 11 | Railway docs (Dashboard > Project > Service > Deployment) | https://docs.railway.com/overview/the-basics | Read text (concept hierarchy only, UI not viewed). | Clear object hierarchy with one name per level; each level has its own Metrics/Settings. Useful as a naming model: Project > Agent run > Task. | Do not infer Railway's visual style from this page. |
| 12 | Zed command palette | https://zed.dev/docs/command-palette | Read. | Single entry (`ctrl-shift-p`) that narrows actions by typing, namespaced actions (`workspace: new file`). | Docs only; Zed's look not examined. |

Not opened / could not verify: Raycast (https://www.raycast.com/core-features/command-palette returned 404), Supabase Studio (https://supabase.com/design-system returned a shell page with only headings), Warp, Datadog. No claims made about them.

## C. Pattern notes (from the sources above)

- Section purpose without repetition: Grafana (every view answers one question), Linear (recede supporting chrome).
- Status/health strip: CrewView top-bar "1 running" pill and sidebar count chips; Kanban Code column signals (Waiting = needs you).
- Master-detail with navigation: Primer parent-detail and PageHeader up-level; Vibe Kanban right panel keeping the board visible. Prev/next inside a detail view: no primary source found for this exact pattern; treat as unverified, derive from Claude Squad `j/k` list navigation.
- Catalog pages: no dedicated primary source read; Railway object hierarchy and Primer empty states are the nearest.
- Week planner with drag-to-unschedule: no primary source found. Unverified; nearest is Vibe Kanban / CrewView column-to-column cards.

## D. Synthesis: what gives these an identity while staying close to a dark blue-grey developer look

1. Make chrome recede, content lead (Linear): sidebar and header one or two steps dimmer than the work surface; only the active nav item gets full contrast and a 2px left bar (CrewView).
2. One accent, reserved for live or actionable state (Geist roles, CrewView "running"): blue = "you can act / it is running"; everything else grey. Status colors only on dots, thin column top edges and chips, never on card fills.
3. Hairlines over shadows, and a defined border ladder (Geist): bg-1/bg-2, component bg default/hover/active, border default/hover/active as named tokens; softer border contrast than today; no stacked or overlapping borders.
4. Group the sidebar with small uppercase section labels and count chips (CrewView): e.g. WORK (Mission Control, Kanban, Fila, Agenda), SOURCES (GitHub Inbox, Projetos, Calendário), SYSTEM (Agentes & Incidentes, Hub Multi-AI, MCPs & Packs). Counts show only things that need attention.
5. Every page opens with a one-line purpose and one question it answers (Grafana, Primer PageHeader); a fact appears on exactly one page and is linked elsewhere (drill-down), never re-summarized.
6. A single health strip at the top of the shell (CrewView pill, Kanban Code `status`): running / waiting-for-you / blocked / cost, each clickable to its detail. KPI cards on Mission Control then show trends, not the same numbers.
7. Master-detail keeps context: side panel or modal with breadcrumb/"up a level" and keyboard j/k or arrows for prev/next (Primer, Vibe Kanban, Claude Squad); the list stays visible behind it.
8. Name states by who must act, and make empty states instructive (Kanban Code "Waiting", Primer empty states): dashed placeholder + purpose sentence + one action; mono for IDs and paths (Vibe Kanban `STU-3`, Geist Mono) as the only typographic signature, keeping Segoe UI for text.

## E. Avoid list

- Warm "paper" palettes, serif titles, or any re-theme (user rejected).
- A bright accent on multiple buttons at once (Vibe Kanban's orange) or on decorative elements.
- Borders everywhere (Linear admitted they proliferated); alpha borders that overlap.
- Same number or status shown in KPI card, sidebar badge, page header and list (the repetition the user dislikes).
- Fixed-width equal columns that clip (CrewView) and unlabeled whitespace for empty columns (Vibe Kanban).
- Over-low-contrast secondary text (CrewView screenshot) in the dark theme.
- Copying panel-grid density from Grafana into planner/kanban.

## F. Unverified / gaps

- No primary source for week-planner drag-to-unschedule, catalog page layouts, or prev/next modal navigation.
- Screenshots viewed: Vibe Kanban, CrewView only. Others judged from READMEs.
- Raycast, Supabase Studio, Warp, Datadog, opencode, Crush, Cline/Roo not opened.
- Local files (hub/web/styles.css, context/DESIGN.md) were not read in this pass; principles are generic to the stated direction.
