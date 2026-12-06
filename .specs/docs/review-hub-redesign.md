# Review: Hub redesign (uncommitted diff) — CHANGES_REQUIRED

Gates re-run by reviewer: `node --test hub/tests/*.test.mjs` 112 pass (per brief; not re-counted here after the rate-limit cut). Issue-template.js vs spec JSON: section ids and required flags match for feature/bug/spike/docs (scripted comparison, no drift found).

## Findings

- hub/lib/reconcile.mjs:359-364 — MAJOR — `appendLog` builds the replacement as a template string and passes it to `text.replace(re, string)`. `$&`, `$1`, `$'`, `` $` `` and `$$` in the EXISTING `## Log` body are interpreted as replacement patterns. PROVEN with a log line `- cost $& and $1`: output became `"## Log\n- cost ## Log\n- a\n\n and ## Log\n\n- new\n## Next\n"` (log duplicated, header injected, content lost). Task logs with `$env:`, `R$1`, `$1` are realistic in this repo (rule 60 #12 recipes). Both apply and undo call it, so the card file is corrupted after the status move already happened. Fix: use a function replacer `text.replace(re, () => ...)` (or slice by `m.index`), and add a test with `$&`/`$1`/`$$` in the existing Log.

- hub/web/app.js:914 (+ 922-940) — MAJOR (PLAUSIBLE, not measured) — every `fetchState` (each SSE `state:changed`, 160 ms debounce, plus each run/log activity that triggers state refresh) now also fires `loadReconcile()`, which makes the server spawn two `git` processes (`rev-parse`, `log -200 --name-only`) and then calls `renderView()` a second time. Result: git spawn per refresh, a second full re-render (focus/scroll/open menus can be lost in kanban/mission), and a feedback path (apply -> SSE -> fetchState -> loadReconcile). Fix: server-side cache keyed on `git rev-parse HEAD` + task mtimes (or short TTL), and in the client only refetch when `reason` is a git-relevant change or at most every N seconds; re-render only if `data` actually changed (compare JSON).

- hub/lib/reconcile.mjs:224,455 — MINOR — `ignoreDependencies: true` on both planning and apply bypasses the dependsOn gate (state-machine.mjs:602, PLANNING->IN_PROGRESS). The proposal can be `low` confidence (a single shared file or keyword), so a card whose dependency is unmet can be pushed to IN_PROGRESS on weak evidence, and the reason text does not tell the user a dependency was ignored. Fix: only ignore dependencies for `high`/`medium`, or keep the gate and surface it in `blocked[]`; at minimum add the unmet dependency ids to the proposal `reason`. No test covers this path.

- hub/lib/reconcile.mjs:159,163-170,189 — MINOR — `id` or `title` match yields `high` -> COMMITTED without the `afterCreation` check that file/label signals get. A card re-created or re-opened with the same title as an old commit subject (title prefix >= 12 chars) is proposed straight to COMMITTED. PLAUSIBLE. Fix: require `commit.ts >= createdMs - SLACK_MS` for the `title` signal (keep it optional for explicit `id`).

- hub/lib/reconcile.mjs:452-486 — MINOR — if `appendLog` (or `toggleAc` outside try) throws for item N, earlier items are already moved but `saveUndoRecord` is never reached and the route returns 500: those moves cannot be undone and the UI shows an error while the board changed. Fix: wrap `appendLog` in try/catch (log is best-effort like the evidence) or write the undo record incrementally.

- hub/lib/workspaces.mjs:706-736, 739-753 — MINOR — `pinnedRoots` is mutable and unbounded (every `openPath` outside the base adds an entry for the process lifetime) and ids are resolved against live filesystem state: `taken()` checks `existsSync(join(resolvedWorkspacesDir, c))` only at pin time, so after `setBase` a new base containing a child with the same name as a pinned id makes `selectWorkspace` (line ~497, `pinnedRoots.has(id) && !existsSync(candidate)`) resolve to the child instead of the pinned folder, and `listWorkspaces` hides the pinned entry (`!discovered.has(id)`). `setBase` also does `pinnedRoots.set(activeId, ...)` which can overwrite an existing pinned id that points elsewhere. PLAUSIBLE (needs two same-named folders). Fix: key pinned entries by normalized path, derive ids from a stable hash/suffix, and refuse to overwrite on `set`.

- hub/lib/workspaces.mjs:739-753 — MINOR — `setBase` only mutates in-memory `resolvedWorkspacesDir`; restart reverts to the original base while the UI may have persisted its own state. Also `getOrCreateContext` (line ~426) tears down runs (`stopAll`) when an id's path changes, which `setBase` can trigger silently for a running workspace. Fix: document as session-only in the response/UI and refuse (409) while `activeRunCount > 0` for the affected id.

- hub/web/app.js:1642-1651 — MINOR — `jump-gates` action handler is dead: the only emitter (`data-action="jump-gates"` KPI card) was removed from components.js. `select-workspace`, `refresh-workspaces`, `set-ws-filter`, `clear-ws-filters` handlers are also orphaned (emitters removed). Fix: delete the dead cases or restore the controls if the feature (workspace filters, refresh) was meant to survive; the task card does not list their removal as intended.

- hub/web/app.js:89,1753 — MINOR — new pref key `harness-hub-kanban-mode-v2`: existing users lose their saved mode (falls back to `pipeline`) and the old key is never read or migrated. Fix: read `-v2`, else fall back to the legacy key once, or state the reset in the task card.

- hub/tests/reconcile.test.mjs, hub/tests/workspaces.test.mjs — MINOR — no tests for: `$` sequences in the task log (finding 1), dependsOn bypass, archived cards excluded from proposals, CRLF task files in `appendLog`, apply with a mid-path failure (`partial`), `setBase`/pinned id collisions. `hub/web/*` has no tests for the navigator state (`ui.nav` seq/supersede logic) or `issue-template.js` (drift vs spec is only guarded by hand; add a test that parses the spec's JSON block and compares ids/required).

- hub/web/components.js — NIT — `data-nav-store="${key}"`, `data-tab="${t.id}"`, `data-filter="${f.id}"` interpolate unescaped values, but all are internal constants (verified); no XSS found in folder names, commit subjects, task titles or breadcrumbs (all go through `escapeHtml`, attributes included).

## Checked, no finding

- Reconcile transitions go through `store.moveTask` (state machine, not bypassed except dependsOn above); undo steps back via `BACK_STEP` and verifies `task.status === item.toStatus` before touching anything; git is spawned with an argument array; ids validated with `TASK_ID_RE`; proposals recomputed server-side on apply.
- Browse/open/base: UNC (`\\`) rejected, NUL/length rejected, ceiling checked lexically and after `realpathSync` (symlink/junction escape), hidden/`node_modules` excluded, drive-relative paths fall outside the ceiling and 403.
- Mutating routes sit behind the existing Origin check.
- CSS: sampled only (8 `!important`, 1 `prefers-reduced-motion` block); nothing broken found.

## Out of scope

Origin check lets requests with no Origin header through (pre-existing, curl-able local API).

## Handoff
STATUS: DONE_WITH_CONCERNS
SUMMARY: CHANGES_REQUIRED — 0 BLOCKER, 2 MAJOR, 8 MINOR, 1 NIT.
EVIDENCE: `node --test hub/tests/*.test.mjs` -> 112 pass (from brief); node repro of `String.replace` with `$&`/`$1` in the existing Log reproduces corruption; scripted compare of issue-template.js vs spec JSON -> no drift; scripted data-action emitted-vs-handled diff -> 4 orphan handlers.
FILES: C:\Estudos\italac-harness\.specs\docs\review-hub-redesign.md
CONCERNS: styles.css (2,400 lines) and light theme only sampled; browser behaviour (focus, refetch storm, re-render flicker) not run in a real browser, so the refetch finding is PLAUSIBLE; rate-limit cut the first pass, so app.js/components.js were reviewed by targeted grep and scripts, not line by line.
NEEDS: @developer — fix the appendLog replacer + test; throttle/cache loadReconcile.

## Re-check (fix diff: appendLog replacers + loadReconcile throttle)

Command: `node --test hub/tests/*.test.mjs` -> 115 tests, 115 pass, 0 fail (3 new tests).

- MAJOR 1 (`$` patterns in Log) — CLOSED. reconcile.mjs no longer passes a built string to `.replace`; store.mjs lines 415, 438, 478, 494 use function replacers. Remaining string-replacement at store.mjs:417 (`$1` + `${newStatusValue}`) interpolates a state-machine status constant, not user text; acceptable.
- MAJOR 2 (refetch storm) — CLOSED with one regression below. Throttle key is `state.workspace.path || id`, so a workspace switch is never throttled (key differs) and an in-flight request from the old workspace is dropped by `reconcileSeq`. apply/undo run `loadReconcile({force:true})` after `fetchState`, which bypasses both the throttle and the unchanged-JSON skip, so a post-apply refresh is not hidden.

New findings in the fix:
- hub/web/app.js:936-938,949 — MINOR (must-fix, one line) — after a failed request the catch sets `ui.reconcile.data = null` but leaves `reconcileLast.json` at the previous value. The next successful unforced fetch returning the same payload hits `json === reconcileLast.json` and returns early, so the banner stays hidden until the payload changes. Fix: set `reconcileLast.json = ''` in the catch.
- hub/web/app.js:930 — MINOR (accept) — a task-file change (e.g. a commit by @committer) within 15 s of the last fetch is skipped and nothing re-triggers until the next state change, so the banner can be up to one event stale. Apply recomputes server-side, so this is cosmetic.

Open from the first pass and still worth doing before commit: reconcile.mjs:452-486 (appendLog throw leaves moves without an undo record) — cheap try/catch; the dependsOn-bypass note (reconcile.mjs:224,455) can be accepted if recorded in the task card. Others stay MINOR/accepted.

Updated verdict: APPROVED once the one-line catch reset is applied (no BLOCKER/MAJOR open).
