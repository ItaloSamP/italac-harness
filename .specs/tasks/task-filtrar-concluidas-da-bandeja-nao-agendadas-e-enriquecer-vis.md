# Task: Filtrar concluídas da bandeja Não agendadas e enriquecer visão/drawer do Elenco de Agentes

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test hub/tests/store.test.mjs hub/tests/ui-contract.test.mjs

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** hub, ui, schedule, agents
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
Tarefas já concluídas (COMMITTED/SHIPPED) e arquivadas apareciam na bandeja Não agendadas da Agenda Semanal e nas tarefas abertas do agente, enquanto a aba e o drawer de Agentes exibiam apenas papel/modelo básicos.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] readRoster expõe description, tools, headline, stance, hardRules, method, filePath, openCount e completedCount a partir de .claude/agents/*.md — evidence: hub/lib/store.mjs: readAgentProfile + readRoster com description, tools, headline, stance, hardRules, method, openCount, completedCount (store.test.mjs PASS)
- [x] Agenda Semanal exclui concluídas/arquivadas de Não agendadas e Elenco/Drawer de Agentes exibem perfil completo passando store.test.mjs e ui-contract.test.mjs — evidence: hub/web/components.js: renderScheduleView filtra concluídas/arquivadas de Não agendadas e renderAgentsView/renderAgentDrawer completos (POST /api/gates/run -> PASS harness, selftest, hub)

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/lib/store.mjs`
- `hub/web/components.js`
- `hub/tests/store.test.mjs`

## Test scope
Run: node --test
Do not run: full suite (that is the @committer gate)

## Security notes
none

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-04 — maestro — tarefa criada
- 2026-12-04 — @developer — PLANNING → IN_PROGRESS
- 2026-12-04 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-04 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-26 — @committer — READY_TO_COMMIT → COMMITTED
