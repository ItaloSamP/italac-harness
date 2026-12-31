# Task: hub trama tela execucoes mostra o trabalho de cada agente (e1)

## Status: COMMITTED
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
- **Parent:** task-pente-fino-do-design-pelo-conselho-hub
- **Depends on:** none
- **Next in chain:** none

## Problem
TBD: ainda não foi escrito

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Lista por trabalho com espera voce, rodando, sem sinal e terminou; janela com quem esta no cartao, ultimo passo e o que falta; texto de agente sempre escapado — evidence: web-rodando e ui-contract 29 ok; navegador 40 checagens em 1440 e 390; revisao de codigo com 1 MAJOR corrigido

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/web/app.js`
- `hub/web/trama/rodando.js`
- `hub/web/trama/trabalho.js`
- `hub/web/trama/janela-agente.js`
- `hub/web/trama/base.css`
- `hub/tests/web-rodando.test.mjs`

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
- 2026-12-30 — user — IN_REVIEW → READY_TO_COMMIT (correção: quem moveu foi o Maestro, após o APPROVED do revisor; o Hub assinou "user" por padrão)
- 2026-12-30 — @committer — READY_TO_COMMIT → COMMITTED
- 2026-12-30 — @committer — código no commit a9b32c2; gates harness, selftest e hub com exit 0
