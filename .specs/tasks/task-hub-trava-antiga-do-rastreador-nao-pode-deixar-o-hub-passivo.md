# Task: hub trava antiga do rastreador nao pode deixar o Hub passivo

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
- [x] Trava de um PID vivo que parou de ser reescrita e assumida, e o dono atual a mantem renovada — evidence: node --test hub/tests/tracker.test.mjs hub/tests/live.test.mjs: 49 ok, 0 falhas; causa vista em uso: PID da trava de 27/12 reaproveitado por outro programa, fila de inicio/fim de agentes parada

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/tracker.mjs`
- `hub/tests/tracker.test.mjs`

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
- 2026-12-28 — user — tarefa criada
- 2026-12-28 — user — PLANNING → IN_PROGRESS
- 2026-12-28 — user — IN_PROGRESS → IN_REVIEW
- 2026-12-28 — user — IN_REVIEW → READY_TO_COMMIT
- 2026-12-28 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @3290fc0 and pushed
