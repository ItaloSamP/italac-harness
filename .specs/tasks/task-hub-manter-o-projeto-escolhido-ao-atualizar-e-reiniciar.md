# Task: hub manter o projeto escolhido ao atualizar e reiniciar

## Status: SHIPPED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test

## Orchestration
- **Environment:** personal
- **Agent:** @developer
- **Priority:** P2
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
O projeto selecionado vive so na memoria do servidor; reinicio volta para o harness.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Depois de reiniciar o servidor, o projeto escolhido continua ativo — evidence: hub/tests/workspace-state.test.mjs; reinicio real em 2026-12-25 voltou no StreamGate

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/lib/workspaces.mjs`
- `hub/server.mjs`
- `scripts/hub.mjs`
- `hub/tests/workspace-state.test.mjs`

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
- 2026-12-25 — user — tarefa criada
- 2026-12-25 — @developer — PLANNING → IN_PROGRESS
- 2026-12-25 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-25 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-26 — @committer — READY_TO_COMMIT → COMMITTED: gate PASS (harness, selftest, hub 304/304)
- 2026-12-26 — @committer — COMMITTED → SHIPPED: merged into master @d5b6112, pushed to origin
