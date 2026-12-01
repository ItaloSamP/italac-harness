# Handoff — Evolução Data Science (BRB / Nação BRB FLA), Segurança Bancária & Integração MCP (CLI + Hub)

> **Status:** `READY_TO_COMMIT` — 100% implementado, testado e aprovado pelo painel independente (`@code-reviewer` `APPROVED`, `@security-auditor` `PASSED_WITH_NOTES`).
> **Task file canônico:** `.specs/tasks/task-data-science-pack.md`

## Resumo do que foi concluído e provado

1. **Agente `@data-scientist` no Core (15 agentes):** `.claude/agents/data-scientist.md`, `AGENTS.md`, `CLAUDE.md`, `.claude/rules/10-orchestration.md`, `.claude/rules/20-delegation.md`, `evals/agents/data-scientist.md`.
2. **Segurança Bancária (LC 105/2001, LGPD, CMN 4.893) & Revisão Adversarial:** `.claude/rules/60-security.md`, `.claude/agents/code-reviewer.md`, `.claude/agents/security-auditor.md`, `.claude/skills/audit/SKILL.md`, `.claude/settings.json`, `.claude/templates/settings.harness.json` (`Read`/`Grep` `deny` em `.env*`, chaves/certificados, `secrets/**`, `data/raw/**`, `dados/**` e `ask` em `*.csv`/`*.tsv`/`*.xlsx`/`*.parquet`).
3. **Pack `optional/packs/data/` (13 skills validadas):**
   - 4 Power BI (vendored de `CaseEmbrapii/.opencode/skills`): `pbi-modelo-review`, `pbi-doc`, `pbi-dax-create`, `powerbi-modeling`.
   - 9 Data Science & Segurança Bancária: `banking-data-security`, `pandas-data-wrangling`, `sklearn-modeling`, `gradient-boosting-and-tuning`, `stats-and-experimentation`, `timeseries-and-drift`, `data-viz-and-storytelling`, `sql-analytics`, `fastapi-service`.
4. **Integração MCP & Packs (CLI + Instaladores + Harness Hub Visual):**
   - `optional/mcp/catalog.json` (10 MCPs: Power BI Modeling, Microsoft Learn, SQL Read-Only DBHub, DuckDB, Supabase Read-Only, n8n, Figma, GitHub, Playwright, Context7 + 5 presets).
   - `hub/lib/mcp.mjs`, `scripts/mcp.mjs`, `install.ps1` (`-Pack`, `-Mcp`), `install.sh` (`--pack`, `--mcp`), `hub/lib/workspaces.mjs`, `hub/server.mjs` (`/api/mcp/*`, `/api/packs/*` com proteção CSRF `Origin`/`Content-Type`), `hub/web/*` (aba **MCPs & Packs** + opções no modal **Novo Projeto**).
   - Zero segredos literais em `.mcp.json` / `.cursor/mcp.json` (rejeição HTTP 422 `LITERAL_SECRET_FORBIDDEN`).

## Provas executadas (todas exit 0)
- `node scripts/validate-harness.mjs` → `PASS (0 errors, 0 warnings)`
- `node scripts/validate-task.mjs .specs/tasks/task-data-science-pack.md` → `PASS (0 errors, 0 warnings)`
- `node scripts/sync-adapters.mjs --check` → `4/4 synced`
- `node evals/scripts/selftest.mjs` → `PASS (0 failed)` (inclui `install.ps1 -Pack data -Mcp preset:bi`)
- `node --test hub/tests/*.test.mjs` → `76/76 pass (0 fail)`
- `@code-reviewer` (round 2): `APPROVED` (0B/0M/0m/0N)
- `@security-auditor` (round 2): `PASSED_WITH_NOTES` (0B/0M/1m residual: pacotes `@latest` em `optional/mcp/catalog.json` — considerar pin de versão em ambiente corporativo)

## Pendências opcionais (decisão do usuário)
1. Commitar as alterações localmente via `@committer` (e decidir sobre push).
2. Decidir se deseja remover/trocar o footer Xperiun nos templates HTML das 3 skills `pbi-*` antes de gerar relatórios no BRB.
3. Opcionalmente pinar versões exatas nos pacotes `npx`/`uvx` de `optional/mcp/catalog.json` para máxima rigidez de supply-chain no banco.
