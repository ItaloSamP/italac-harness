# Spec: Hub that tracks, explains and executes its own cards

Date: 2026-12-24. Branch `fix/hub-live-tracking`. First real use that motivated it: the StreamGate rebuild (about 45 cards).

## What works today (measured, mock engine)

| Claim in the UI | Reality |
|---|---|
| Queue delegates to agents | Display only. An eligible card sat in the queue and nothing started |
| Moving a card to "Em execução" runs an agent | Starts one run. When it finishes, the card stays in `IN_PROGRESS`, no AC, evidence or log is written, no reviewer is called, the next card does not start |
| "Execução concluída (mock)" | The mock engine only validates the card file. No work happens |
| Gate status | Guessed from the log text: an empty log reads "never run", any other text without `FAIL` reads "pass" |

## Principles

1. **Observed is not claimed.** A fact the hub saw (git, file on disk, recorded exit code) is `verified`. What an agent said is `claim`.
2. **Facts move cards only up to `IN_REVIEW`.** `READY_TO_COMMIT` and later keep the current gates, plus recorded gate and review evidence.
3. **When attribution is ambiguous, do not move.** Record the fact and say which cards were candidates.
4. Every automatic change records source, time and previous state, and can be undone. An undone fact is not applied again.
5. The status vocabulary of `validate-task.mjs` does not change. Finer stages are labels.

## Slice 1: self-tracking

`hub/lib/tracker.mjs`, one instance per opened workspace, every 15 s and on file events. One hub process per workspace (`.specs/logs/hub/tracker.lock`, recovered when the pid is dead). A linked worktree is not tracked as its own board when its main checkout has cards.

| Source | Fact | Effect |
|---|---|---|
| `git worktree list`, `git status` in each worktree | changed files since the last scan | attributed to a card by its `## Files` |
| New commits on any checked-out branch | hash, subject, files | card id or title in the message: `IN_REVIEW`; files only: like a changed file |
| `.specs/logs/gate-results.jsonl`, written by `gate.mjs` | gate, command, exit code, time | evidence on the active cards of that worktree |
| `POST /api/agent-events` and its offline spool | dispatch (and its failure), start and finish, status, files | a failed dispatch stops waiting; start: `IN_PROGRESS`; finish `DONE`: stays a claim. The next scan moves the card to `IN_REVIEW` only if the hub saw a listed file, inside the card's `## Files`, change since that agent started |

**Attribution of a file:** active cards (`IN_PROGRESS`, `IN_REVIEW`) win over planned ones; the most specific pattern wins; two equal candidates mean no move. The first scan is a baseline and moves nothing.

**Work with no card:** changed files no card declares create one draft per worktree (label `rascunho`), updated instead of repeated.

**Stale:** `IN_PROGRESS` or `IN_REVIEW` with no fact for `staleAfterHours` (24).

**Storage:** `.specs/logs/hub/events.jsonl` and `tracker-state.json`. That folder is git-ignored, because events hold local paths.

**API:** `GET /api/tasks/:id/timeline`, `GET /api/timeline`, `POST /api/events/:id/undo`, `POST /api/agent-events`. `/api/state` gains `task.tracking`, `task.project` and `task.origin`.

**Hook** (`.claude/hooks/hub-events.mjs`): written and tested, not enabled. Localhost only, 300 ms limit, always exits 0; hub down means one line in the spool file. It sends structured fields only (event, agent, agent id, dispatch id, hashed session, project folder, card ids, STATUS, file paths, needed agents), never free text. `PostToolUseFailure` and `PermissionDenied` on `Task|Agent` report a dispatch that will not start, by its id; a refusal in the permission dialog, by a `deny` rule or by another hook fires neither, so that dispatch expires on its own.

**Who may report:** `POST /api/agent-events` needs the token in `~/.harness-hub/agent-token` (override: `HARNESS_HUB_TOKEN_FILE`), created by the hub at start, and refuses any request with an `Origin` header. The token is outside every project, so it cannot be committed, and no route returns it. It stops web pages, not a program running as the same user, which can also read the token, write the spool or edit the cards.

**Trust:** opening a project makes the hub run `git status` in it every 15 s. Hooks, fsmonitor and external diffs are disabled; `filter` commands of its `.git/config` are not. Open only projects you trust.

**Commit from a card:** the hub expands `## Files` into the concrete changed files and commits only those. Refused: the whole repository or a wildcard as first folder, and a card with no changed file. Key files are left out.

## Slice 2: projects and board keeper

- `task.project` comes from the workspace; `task.origin` from the parent, or from the id and title prefix (`CORE-01` is front `CORE`), or from the milestone label. Filter by both; view of all projects at `GET /api/board`, read-only for the projects that are not open.
- The keeper gives every card in the queue and in "não elegíveis" one line: why, what is missing, who acts, proposed action. Safe actions are applied (fill metadata the card file already states, drop a dependency that was superseded, archive a cancelled card). Anything else is a question to the user.
- **Files not known yet:** `- TBD: <who defines it>` under `## Files`, or the sentence people write by hand ("A definir no /blueprint."). The hub shows it as "falta detalhar", never as an error, only while the card is planned, and refuses to start it. `validate-task.mjs` reports it as an error, because it is the check that runs before /build. The API refuses to create an invalid card.

## Slice 3: improvement loop

Two sources, one loop: hub use, and harness problems met while building a project (its own `incidents.jsonl`; usability observer reports later, when a first one exists to define the format).

**Routing.** A flaw in the hub, a rule, agent, skill or script becomes a card in the harness project. A flaw in the product becomes a card in that project, decided by its PM agent; the loop never edits product code or screens. A fix that loosens a rule is a proposal for the user.

**Improvement card:** labels `harness` and `melhoria`; the incident key in `## Source`; the harness change in `## Files`; state per target (pending, in sync, conflict) computed from disk, never typed.

**Drift** (`hub/lib/drift.mjs`) covers only what the installers copy: `.claude/{rules,agents,skills,templates,hooks}`, five scripts and the installed packs. Line endings are ignored. Direction comes from the git history of the harness: if the content of the target is an older version of that file, the harness is ahead; if it was never in the history, the target changed it, which is a conflict. Nothing extra is stored in the target. `CLAUDE.md` and `AGENTS.md` are reported as manual, because the installer keeps them.

**Sync** (`scripts/sync-harness.mjs --target <dir>`) stops on: harness-owned files not committed in the harness; fixes not ported upstream; a file changed in the target. Then it runs the existing installer, checks that project-owned files are intact, runs `validate-harness.mjs` in the target and records the result. `--check` only reports.

**Closed** (`SHIPPED`) needs the harness gates green and, in every target, no drift and a passing validator after the last sync.

## Slice 4: orchestrator (mock engine only)

`hub/lib/orchestrator.mjs`, one loop per workspace, switch off by default.

- **Route:** tier and type map to steps from `10-orchestration.md`. T2: build (`@assignee`, `/build`), review (`@code-reviewer`, plus security and QA when required), commit waits for the user's switch. Prototype: one step. Each step has agent, skill, expected evidence and a label.
- **Pick:** eligible queue order; no shared file scope, matching patterns and not only equal strings; at most one writer per worktree; at most 4 runs.
- **After a run:** parse the handoff; check the files; re-run only commands declared as gates; the rest stays a claim. `NEEDS` starts the named agent. Failure: one retry with a tighter brief, then `BLOCKED`. Review findings return to the implementer, 3 rounds at most.
- **Limits:** parallel runs, runs per hour, minutes per run; stop all and stop per card; no flag that skips permission checks (today's `cursor --force` and `antigravity accept-edits` are refused in autopilot). Push, PR, deploy, deletion, spending or credentials stop the card with a question.
- **Restart:** each step is written before the run starts. A step found "running" with a dead pid is resumed once, never duplicated.

## Slice 5: UI and GitHub

- Autopilot switch, current step and agent on the card, timeline, claimed against verified.
- Issue mirror on `github.mjs`: dry run by default. Excluded: labels `seguranca` and `security`, sensitive surface, text that cites a vulnerability. Removed from the text: local paths, e-mails, secrets.

## Decisions the user owns

1. Enabling the hook in `settings.json`.
2. The first real run of an agent (pilot).
3. The first real GitHub issue.
