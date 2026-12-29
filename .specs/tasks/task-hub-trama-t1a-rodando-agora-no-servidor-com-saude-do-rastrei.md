# Task: hub trama t1a rodando agora no servidor com saude do rastreio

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
- [x] api live informa saude do rastreio por projeto e quando um agente voltou, sem abrir projeto nem expor caminho, PID ou sessao (criterios da secao 5.2 do plano) — evidence: node --test tracker, live, activity: 71 ok, 0 falhas; servidor/eventos: 41 ok; falta revisao independente e conferencia no Hub ligado

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/tracker.mjs`
- `hub/lib/live.mjs`
- `hub/lib/activity.mjs`
- `hub/server.mjs`
- `hub/tests/tracker.test.mjs`
- `hub/tests/live.test.mjs`
- `hub/tests/activity.test.mjs`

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
- 2026-12-29 — user — IN_REVIEW → READY_TO_COMMIT
- 2026-12-29 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @5904804 and pushed
