# Review: Hub used for real on the StreamGate rebuild

- **Date:** 2026-12-24. **Branch:** `fix/hub-live-tracking` (worktree `C:\Estudos\italac-harness-hub`), nothing committed.
- **How it was tested:** the live hub on 7331 (old code) was used only through its API. The new code ran on port 7441 over a copy of the StreamGate cards, in headless Chrome at 1440 and 390 px. Screenshots: `.specs/logs/hub-review/` (`before-*` is the old hub, the rest is the new one; not versioned).
- **Gates:** hub tests 162 of 162; selftest PASS; validator PASS; `install.sh` and `install.ps1` into empty folders, both validate.

## Worked before

Card files as the source of truth, claim and release with conflict refusal, dependency order, board filters, SSE refresh, commit through the committer only.

## Failed, by impact

| # | Impact | Defect | State |
|---|---|---|---|
| 1 | High | Nothing starts a queued card, although "Auto-executar" is on. A mock run ends as "concluída" with no evidence and the card stays in progress | **Open**, slice 4 (orchestrator) |
| 2 | High | Work done outside the hub never reached the board: about 20 dispatches, no status move | Fixed (agent events need the hook, still off): tracker reads git, files, gate runs and agent events; every fact is on a timeline and can be undone |
| 3 | High | The committer could mark a card COMMITTED with nothing delivered, or take files another agent had staged | Fixed |
| 4 | High | `cursor --force` and `antigravity accept-edits` skip permission checks (`hub/lib/runner.mjs:287`, `:297`) | Fixed: `--force` removed, antigravity runs with `--sandbox`. Cursor flags not verified, its CLI is not installed here |
| 5 | High | Gate status was guessed from log text, so any text without FAIL read as pass | Fixed: recorded result, or "sem registro" |
| 6 | High | "Não elegíveis" listed 36 cards with a red tag and no way out | Fixed: each says why, what is missing, who acts and the action. Safe repairs are applied; the rest is asked |
| 7 | High | Invalid cards: the API could create them, and a card with no files silently received `hub/lib/store.mjs` | Fixed: refused at the source; "falta detalhar os arquivos" is a planned state that cannot start |
| 8 | High | No project on the cards | Fixed: project, front or parent, and milestone on board, queue, agenda, calendar and detail; filter; view of all projects |
| 9 | High | A harness fix had no way to reach the projects, and nobody could see that it had not | Fixed: drift per project, sync command, card closes only with proof on both sides |
| 10 | Medium | First 6 seconds showed zeros as if they were real | Fixed: loading state |
| 11 | Medium | `/api/state` took 1.5 to 2.5 s | Fixed: about 0.3 s after the first call (first call 1.9 to 2.6 s) |
| 12 | Medium | A syntax error in `hub/web/api.js` passed all tests | Fixed: every page module is parsed in a test |
| 13 | Medium | Installers glued the first pattern to a `.gitignore` without final newline | Fixed |
| 14 | Medium | Agent, priority, labels and dependencies written in the card were ignored | Fixed |
| 15 | Medium | An agent at work was not shown on the card, and the roster said idle | Fixed |
| 16 | Medium | Folders created after start were not watched; a status line without `##` read as planned | Fixed |
| 17 | Low | Log dates in UTC show tomorrow at night | Fixed, except the lines written by reconcile |

## Remains

- Orchestrator, autopilot switch and GitHub mirror: designed in `spec-hub-self-tracking.md`, not built.
- Usability reports are not read: `prototypes/comporta/usability/runs/` is empty, so the format is unknown.
- `@product-manager` cannot claim a review, and read-only agents cannot own the report they write.
- Documentation cards always require `@code-reviewer`.
- READY_TO_COMMIT does not require a recorded gate result.
- The API acts only on the open project; a linked worktree is listed as a separate project.
- Releasing a card before moving it sends it back to planned.
- First load of a large project still takes about 2 s.
- The filter shows only the first three waiting cards per column until expanded (existing behaviour).

## Harness copies (read-only check on the real folders)

StreamGate and StreamGate-v2: both pending, 128 files equal, none changed in the project. `scripts/gate.mjs` and `scripts/validate-task.mjs` are older versions and `.claude/hooks/hub-events.mjs` is missing. `AGENTS.md` is compared by hand.
