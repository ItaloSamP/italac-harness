# Task: Data science & banking security pack + MCP Hub & CLI integration

## Status: COMMITTED
Base: 3531777dadd2da10c5465ab04094e9a7e2c2eb2d (master)

## Source
User (2026-12-01): incorporate the Power BI skills from `CaseEmbrapii/.opencode/skills`, make the workflow rigid and comprehensive for a senior Data Scientist at BRB / Nação BRB FLA (pandas, scikit-learn, gradient boosting, statistics/experimentation, time series/drift, visualization, FastAPI, SQL, Power BI), enforce strict banking security & secret/PII non-leakage (LC 105/2001, LGPD, CMN 4.893) with safe-handoff recipes whenever blocked, integrate MCPs (Power BI, n8n, Supabase, Figma, Postgres/SQL, DuckDB, Microsoft Learn, etc.) both in code/CLI and visually in Harness Hub, and enforce adversarial multi-agent review on every task.

## Proof
`node scripts/validate-harness.mjs` (0 errors) · `node scripts/validate-task.mjs .specs/tasks/task-data-science-pack.md` (0 errors, 0 warnings) · `node evals/scripts/selftest.mjs` (0 failed) · `node --test hub/tests/*.test.mjs` (0 failed) · `node scripts/sync-adapters.mjs --check` (0 drift) · independent `@code-reviewer` and `@security-auditor` verdicts with 0 BLOCKER/MAJOR findings.

## Problem
The harness had 14 software-engineering agents and 0 specialist agents or stack skills for data science, banking privacy/compliance, or Power BI, and no first-class MCP management in either CLI or Harness Hub. The user is joining BRB (Nação BRB FLA — ~4M digital banking customers, cards, Pix, credit, investments, loyalty) where leaking a single customer row or credential violates LC 105/2001 (bank secrecy), LGPD and BCB Resolution CMN 4.893/2021, and where analytical mistakes (join fan-out, temporal leakage, uncalibrated probabilities, unvalidated DAX) silently corrupt business decisions. Meanwhile, core always-loaded token budgets sit at their ceilings, requiring opt-in pack loading rather than dumping domain skills into every web project.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Core agent `@data-scientist` exists in `.claude/agents/data-scientist.md` (15 agents total), covering framing, baselines, SQL grain, pandas/Polars/DuckDB, tabular ML + gradient boosting, causal/A-B stats, time series/drift, Power BI, LGPD/LC 105/CMN 4.893 zero-PII boundary, and safe-handoff recipes, wired into `AGENTS.md`, `CLAUDE.md`, `10-orchestration.md` and `20-delegation.md` — evidence: `node scripts/validate-harness.mjs` → `15 agents · 33 skills · 12 rules · PASS (0 errors, 0 warnings)`; `hub/tests/store.test.mjs` asserts 15 agents including `@data-scientist`
- [x] Banking security & adversarial review rules hardened across `.claude/rules/10-orchestration.md`, `.claude/rules/60-security.md`, `.claude/agents/code-reviewer.md`, `.claude/agents/security-auditor.md`, `.claude/skills/audit/SKILL.md`, `.claude/settings.json` and `.claude/templates/settings.harness.json` (0 permission-syntax warnings, dataset `Read` gated under `ask`, secrets/raw-data paths under `deny`) — evidence: `node scripts/validate-harness.mjs` → `0 warnings`; `@security-auditor` round-2 `PASSED_WITH_NOTES` (0 BLOCKER, 0 MAJOR)
- [x] Opt-in pack `optional/packs/data/` ships 13 validated skills: 4 vendored Power BI skills (`pbi-modelo-review`, `pbi-doc`, `pbi-dax-create`, `powerbi-modeling`) + 9 authored skills (`banking-data-security`, `pandas-data-wrangling`, `sklearn-modeling`, `gradient-boosting-and-tuning`, `stats-and-experimentation`, `timeseries-and-drift`, `data-viz-and-storytelling`, `sql-analytics`, `fastapi-service`) — evidence: `node scripts/validate-harness.mjs` → `optional packs: 1 (13 skills) · PASS (0 errors, 0 warnings)`
- [x] Installers (`install.ps1 -Pack data -Mcp ...` and `install.sh --pack data --mcp ...`) and `scripts/validate-harness.mjs` install and validate packs and MCPs, granting pack `descBudget` only when `.claude/packs/data.json` is present — evidence: `node evals/scripts/selftest.mjs` → `ok install.ps1 -Pack data -Mcp preset:bi installs cleanly and passes validate-harness.mjs` + `Selftest: PASS (0 failed)`
- [x] MCP catalog (`optional/mcp/catalog.json`), backend (`hub/lib/mcp.mjs`), CLI (`scripts/mcp.mjs` with `list`, `enable`, `disable`, `preset`) and Harness Hub (`GET/POST /api/mcp/*`, `GET/POST /api/packs/*` + sidebar view `MCPs & Packs` + New Workspace pack/MCP options) manage 10+ MCP servers (Power BI, Microsoft Learn, n8n, Supabase, Postgres/SQL, DuckDB, Figma, GitHub, Playwright, Context7) storing 0 literal secret values — evidence: `node --test hub/tests/*.test.mjs` → `76/76 pass (0 fail)`, including literal-secret 422 rejection, CSRF 403/415, and CLI E2E
- [x] Automated test suites pass (`validate-harness.mjs`, `selftest.mjs`, `hub/tests/*.test.mjs` including new `mcp.test.mjs`, `sync-adapters.mjs --check`) and independent `@code-reviewer` + `@security-auditor` sign off with 0 BLOCKER/MAJOR issues — evidence: all 5 commands exit 0; `@code-reviewer` round-2 `APPROVED` (0B/0M/0m/0N); `@security-auditor` round-2 `PASSED_WITH_NOTES` (0B/0M/1m)

## Out of scope
- Altering upstream Xperiun branding inside the 3 vendored `pbi-*` HTML templates without explicit user instruction.
- Installing Python packages, Power BI Desktop or external MCP npm/uvx binaries globally on the host machine.

## Approach
1. Keep core lean: `@data-scientist` + tightened `10-orchestration.md`, `20-delegation.md`, `60-security.md`, `code-reviewer.md`, `security-auditor.md`, `audit/SKILL.md`, and unified `settings.json` / `settings.harness.json` permission globs.
2. Place all 13 data/BI/security skills in `optional/packs/data/` with `pack.json` (`descBudget`), validated by `scripts/validate-harness.mjs` both in-repo and when installed.
3. Build `optional/mcp/catalog.json` + zero-dependency `hub/lib/mcp.mjs` + `scripts/mcp.mjs` to manage `.mcp.json` and `.cursor/mcp.json` with strict env-placeholder enforcement (rejecting raw secrets) and pack installation/removal per workspace.
4. Expose `/api/mcp` and `/api/packs` routes in `hub/server.mjs` and render the new `MCPs & Packs` view + workspace creation toggles in `hub/web/`.
5. Run all validators/tests and execute independent `@code-reviewer` + `@security-auditor` passes via `task-diff.mjs`.

## Files
- `.claude/agents/data-scientist.md` — new core specialist agent
- `.claude/agents/code-reviewer.md` — add data/statistical integrity review checks
- `.claude/agents/security-auditor.md` — add LC 105/LGPD/CMN 4.893 & MCP secret checks
- `.claude/skills/audit/SKILL.md` — add `@data-scientist` adversarial review rule for data/ML/BI tasks
- `.claude/rules/10-orchestration.md` — route Analysis to `@data-scientist`; add PII/banking data & MCPs to sensitive surfaces
- `.claude/rules/20-delegation.md` — add `@data-scientist` escalation trigger
- `.claude/rules/60-security.md` — add banking/PII boundary & safe-handoff recipe rule
- `.claude/settings.json` — unify permission wildcard syntax and add dataset/secret guards
- `.claude/templates/settings.harness.json` — matching dataset `ask` and secret/raw-data `deny` guards
- `AGENTS.md` — add `@data-scientist` to roster
- `CLAUDE.md` — add `@data-scientist` to team line
- `optional/packs/data/pack.json` — pack manifest (13 skills + `descBudget`)
- `optional/packs/data/README.md` — pack documentation
- `optional/packs/data/skills/**` — 13 skills (4 vendored Power BI + 9 authored DS/banking skills)
- `optional/mcp/catalog.json` — curated MCP server & preset catalog
- `optional/README.md` — document data pack and MCP catalog
- `install.ps1` — add `-Pack` and `-Mcp` flags + banking `.gitignore` entries
- `install.sh` — add `--pack` and `--mcp` flags + banking `.gitignore` entries
- `scripts/validate-harness.mjs` — validate optional packs, installed pack budgets, MCP catalog, ceilings
- `scripts/mcp.mjs` — CLI to list, enable, disable and apply MCP presets without storing secrets
- `hub/lib/mcp.mjs` — zero-dep MCP & optional-pack manager per workspace
- `hub/lib/workspaces.mjs` — support installing packs & MCP presets on workspace creation + banking `.gitignore`
- `hub/server.mjs` — expose `/api/mcp/*` and `/api/packs/*` endpoints and include summary in `/api/state`
- `hub/web/index.html` — add `MCPs & Packs` sidebar item
- `hub/web/api.js` — add MCP and Packs API client methods
- `hub/web/components.js` — render `MCPs & Packs` view and workspace creation options
- `hub/web/app.js` — wire `mcp` view events, toggles, presets and badges
- `hub/web/styles.css` — styles for MCP & Pack cards and status pills
- `hub/tests/store.test.mjs` — update expected roster count from 14 to 15
- `hub/tests/mcp.test.mjs` — unit + HTTP E2E tests for MCP & Pack management and secret rejection
- `evals/scripts/selftest.mjs` — add pack validation & `install.ps1 -Pack data` E2E test
- `evals/agents/data-scientist.md` — happy-path, leakage-trap and bank-secrecy-trap eval scenarios
- `README.md` — document `@data-scientist`, `data` pack and MCP integration
- `CHANGELOG.md` — record changes
- `context/DECISIONS.md` — add ADR-007 (opt-in skill packs, banking boundary & secret-free MCP management)
- `.agents/rules/harness.md` — synced adapter projection
- `.cursor/rules/harness.mdc` — synced adapter projection
- `.gemini/rules/harness.md` — synced adapter projection

## Slices (T3 only)
| ID | Scope (files) | Depends on | Owner |
|----|---------------|-----------|-------|
| S1 | `optional/packs/data/skills/{fastapi-service,pandas-data-wrangling,sklearn-modeling,sql-analytics}/**` | – (parallel) | workflow agents |
| S2 | `optional/packs/data/skills/{banking-data-security,gradient-boosting-and-tuning,stats-and-experimentation,timeseries-and-drift,data-viz-and-storytelling}/**` | – (parallel) | workflow agents |
| S3 | core rules/agents/settings, `scripts/validate-harness.mjs`, `scripts/mcp.mjs`, `optional/mcp/catalog.json`, `install.*`, `hub/**`, tests, docs | – | Maestro |

## Test scope
Run: `node scripts/validate-harness.mjs`, `node scripts/validate-task.mjs .specs/tasks/task-data-science-pack.md`, `node evals/scripts/selftest.mjs`, `node --test hub/tests/*.test.mjs`, `node scripts/sync-adapters.mjs --check`
Do not run: external paid APIs or external MCP child processes requiring network credentials

## Security notes
Touches `.claude/rules/60-security.md`, `.claude/settings.json`, `.claude/templates/settings.harness.json`, `hub/lib/mcp.mjs`, and `hub/server.mjs`. `hub/lib/mcp.mjs` must strictly validate MCP server IDs, restrict file writes to active workspace `.mcp.json` / `.cursor/mcp.json`, forbid shell execution, never expose `process.env` secret values over `/api/*` (boolean presence only), and reject literal tokens/passwords in `.mcp.json` payloads.

## Decisions taken
- Agent `@data-scientist` + security/review upgrades live in core; 13 domain skills live in `optional/packs/data/` so non-data projects pay 0 extra skill-description tokens.
- Raw dataset reads (`*.csv`, `*.xlsx`, `*.parquet`) are gated with `ask` and credential/raw-folder reads with `deny` in `settings.harness.json` to prevent accidental LC 105/2001 bank-secrecy exfiltration to cloud LLMs.
- MCP configs store `${ENV_VAR}` placeholders only; literal credentials in `.mcp.json` are rejected with a 422 error and a PowerShell `$env:` setup snippet.

## Needs from user

## Log
- 2026-12-01 — Maestro — expanded scope with banking security (BRB / Nação BRB FLA), 5 additional specialist DS/security skills, adversarial data review rules, and full CLI + Hub MCP/Packs integration.
- 2026-12-01 — `@code-reviewer` (r1) — `CHANGES_REQUIRED` (1B/2M/3m/2N: undefined `renderAll()`, `syncCursor: false` ignored, malformed `.mcp.json` overwrite, missing `GET /api/packs`, customServers UI, installer E2E test).
- 2026-12-01 — `@security-auditor` (r1) — `FAILED` (0B/4M/3m: Hub CSRF Origin/Content-Type, missing `.claude/settings.json` on Hub-created workspaces, `Grep`/nested `.env` permission bypass, `findLiteralSecretIssues` header/arg bypasses).
- 2026-12-01 — Maestro — fixed all r1 findings with regression tests; re-ran full suite (`validate-harness`, `validate-task`, `sync-adapters --check`, `selftest`, `76/76` Hub tests).
- 2026-12-01 — `@code-reviewer` (r2) — `APPROVED` (0B/0M/0m/0N, 6/6 ACs).
- 2026-12-01 — `@security-auditor` (r2) — `PASSED_WITH_NOTES` (0B/0M/1m residual: unpinned `@latest` packages in `optional/mcp/catalog.json`, recorded as accepted risk until pinned for corporate workstation).
