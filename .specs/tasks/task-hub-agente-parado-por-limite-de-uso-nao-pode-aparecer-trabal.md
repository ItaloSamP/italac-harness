# Task: hub agente parado por limite de uso nao pode aparecer trabalhando

## Status: SHIPPED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
TBD: ainda não foi escrito

## Orchestration
- **Environment:** personal
- **Agent:** @developer
- **Priority:** P1
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
Agente encerrado por limite de uso ou queda nao envia o fim e segue como trabalhando por horas, porque mudancas de outros na mesma pasta contam como sinal.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Agente sem ferramenta usada ha mais que o limite aparece como sem sinal, mesmo com outros mexendo na pasta — evidence: node --test hub/tests/live.test.mjs hub/tests/activity.test.mjs: 20 ok, 0 falhas; teste novo falhou antes da correcao. Inclui agente retomado dias depois, que sumia da lista

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/live.mjs`
- `hub/lib/activity.mjs`
- `hub/tests/live.test.mjs`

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
- 2026-12-26 — user — tarefa criada
- 2026-12-26 — hub — PLANNING → IN_PROGRESS
- 2026-12-28 — user — IN_PROGRESS → IN_REVIEW
- 2026-12-28 — user — IN_REVIEW → READY_TO_COMMIT
- 2026-12-28 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @3290fc0 and pushed
