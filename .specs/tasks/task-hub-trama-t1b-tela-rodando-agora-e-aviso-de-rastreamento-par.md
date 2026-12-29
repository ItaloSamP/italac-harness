# Task: hub trama t1b tela rodando agora e aviso de rastreamento parado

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
- [x] Tela Execucoes lista quem roda agora e quem esta sem sinal, com aviso em toda tela quando o rastreio para (criterios da secao 5.3 do plano) — evidence: node --test web-rodando e ui-contract: 18 ok; navegador com dois Hubs de teste 27/27 a 1440 e 390; falta revisao independente

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/web/trama/base.css`
- `hub/web/trama/marcas.js`
- `hub/web/trama/rodando.js`
- `hub/web/index.html`
- `hub/web/app.js`
- `hub/web/api.js`
- `hub/web/components.js`
- `hub/tests/web-rodando.test.mjs`
- `hub/tests/ui-contract.test.mjs`
- `hub/web/fonts/`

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
- 2026-12-29 — user — IN_PROGRESS → IN_REVIEW
- 2026-12-29 — user — IN_REVIEW → READY_TO_COMMIT
- 2026-12-29 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @5904804 and pushed
