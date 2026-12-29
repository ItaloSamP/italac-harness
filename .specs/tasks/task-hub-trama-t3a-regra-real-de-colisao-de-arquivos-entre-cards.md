# Task: hub trama t3a regra real de colisao de arquivos entre cards

## Status: SHIPPED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
TBD: ainda não foi escrito

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P0
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
TBD: ainda não foi escrito

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Pasta e padrao amplo colidem com o que esta dentro; na duvida colide; card sem arquivos nunca entra; cada card de fora diz o que o segura (secao 6 T3 do plano) — evidence: parallel.test.mjs cobre os itens; suite do Hub 415 ok, 0 falhas; falta revisao

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/scope.mjs`
- `hub/lib/state-machine.mjs`
- `hub/lib/store.mjs`
- `hub/lib/parallel.mjs`
- `hub/tests/parallel.test.mjs`
- `hub/lib/keeper.mjs`
- `hub/tests/committer.test.mjs`

## Test scope
TBD: ainda não foi escrito

## Security notes
none

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-29 — user — tarefa criada
- 2026-12-29 — user — PLANNING → IN_PROGRESS
- 2026-12-29 — user — IN_PROGRESS → IN_REVIEW
- 2026-12-29 — user — IN_REVIEW → READY_TO_COMMIT
- 2026-12-29 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @c5db5bb and pushed
