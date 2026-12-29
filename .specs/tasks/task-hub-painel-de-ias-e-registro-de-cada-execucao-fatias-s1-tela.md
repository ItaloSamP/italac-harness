# Task: hub painel de IAs e registro de cada execucao (fatias S1 tela e S2)

## Status: IN_REVIEW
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
O Hub reconhece as IAs por dentro, mas o dono nao ve quais estao instaladas, a cota nem a trava, e nenhuma execucao fica registrada. Nada roda IA de verdade nesta fatia.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [ ] Painel mostra IAs instaladas, cota quando houver e a trava de cada uma — evidence: 
- [ ] Cada execucao fica registrada com IA, modelo, cartao e resultado, com ambiente limpo — evidence: 

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/engines/`
- `hub/lib/runner.mjs`
- `hub/lib/run-history.mjs`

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
- 2026-12-26 — @developer — PLANNING → IN_PROGRESS
- 2026-12-26 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-26 — @security-auditor — IN_REVIEW → IN_PROGRESS
- 2026-12-26 — @developer — IN_PROGRESS → IN_REVIEW
