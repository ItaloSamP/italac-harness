# Task: Sincronizar adaptadores Multi-AI e validar gates do Hub

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node scripts/gate.mjs

## Orchestration
- **Environment:** work
- **Agent:** @guardian
- **Priority:** P1
- **Labels:** harness, agents, guardian, adapters, gates
- **Parent:** task-agente-guardian-monitor-de-execucao-e-reparo-continuo
- **Depends on:** task-definir-guardian-evals-e-integrar-regras-do-harness
- **Next in chain:** none

## Problem
Entregar "Sincronizar adaptadores Multi-AI e validar gates do Hub" com escopo fechado e verificação automatizada.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Projeções Multi-AI sincronizadas com paridade 4/4 via /api/adapters/sync — evidence: POST /api/adapters/sync -> 4/4 synced; sync-adapters.mjs --check PASS
- [x] Gates harness, selftest e hub executados com PASS via /api/gates/run — evidence: POST /api/gates/run -> PASS harness (exit 0), PASS selftest (exit 0), PASS hub (exit 0)

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `scripts/validate-harness.mjs`
- `hub/lib/runner.mjs`
- `hub/tests/store.test.mjs`
- `.agents/rules/harness.md`
- `.cursor/rules/harness.mdc`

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
- 2026-12-04 — @guardian — PLANNING → IN_PROGRESS
- 2026-12-04 — @guardian — IN_PROGRESS → IN_REVIEW
- 2026-12-04 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-04 — @committer — READY_TO_COMMIT → COMMITTED
