# Task: Hub Trama Execucoes ajustes da volta 3 na lista e na janela (E15, E20 a E25)

## Status: IN_REVIEW
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
TBD: ainda não foi escrito

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
TBD: ainda não foi escrito

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [ ] Cada item da devolutiva aplicado ou justificado — evidence: 
- [ ] No celular a hora nao cola na parte do agente e o aviso so lendo aparece — evidence: 
- [x] Testes da tela verdes — evidence: commit c615863; hub/tests/web-rodando.test.mjs verde; gate hub exit 0

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/web/trama/rodando.js`
- `hub/web/trama/janela-agente.js`
- `hub/web/trama/trabalho.js`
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
- 2026-12-30 — user — tarefa criada
- 2026-12-30 — hub — PLANNING → IN_PROGRESS
- 2026-12-30 — hub — IN_PROGRESS → IN_REVIEW
- 2026-12-30 — @committer — código no commit c615863; segue IN_REVIEW: a lista ainda diz "2 de 5" sem a unidade (E20) e falta conferir a tela real no celular
