# Task: Agente @guardian — Monitor de Execução e Reparo Contínuo

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node scripts/gate.mjs

## Orchestration
- **Environment:** work
- **Agent:** @tech-lead
- **Priority:** P1
- **Labels:** harness, agents, guardian
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
Falta um agente dedicado para monitorar execuções em andamento, validar qualidade/segurança/docs e reparar erros cirurgicamente antes do /audit.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Agente @guardian criado, registrado nos 16 agentes e validado por validate-harness.mjs — evidence: 16 agentes ativos em AGENTS.md + .claude/agents/guardian.md; validate-harness PASS
- [x] Adaptadores Multi-AI sincronizados e todos os gates (harness, selftest, hub) verdes — evidence: 4/4 adaptadores synced; PASS harness/selftest/hub via /api/gates/run

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `AGENTS.md`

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
- 2026-12-04 — @tech-lead — PLANNING → IN_PROGRESS
- 2026-12-04 — @tech-lead — IN_PROGRESS → IN_REVIEW
- 2026-12-04 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-04 — @committer — READY_TO_COMMIT → COMMITTED
