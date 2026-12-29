# Task: hub rodando agora de todos os projetos lado de leitura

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
Nao ha uma lista unica do que esta rodando em todos os projetos da maquina.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Uma rota devolve o que esta rodando em todos os projetos conhecidos, com cartao, agente, inicio e o que falta — evidence: GET /api/live; node --test hub/tests/live.test.mjs: 6 passaram, 0 falharam; agent-events e tracker: 50 passaram, 0 falharam; leitura dos dados reais de italac-harness e StreamGate: 9 agentes em 97 ms, sem caminho nem sessão na resposta

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/server.mjs`
- `hub/lib/tracker.mjs`
- `hub/lib/live.mjs`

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
- 2026-12-26 — hub — IN_PROGRESS → IN_REVIEW
- 2026-12-26 — @code-reviewer — IN_REVIEW → IN_PROGRESS
- 2026-12-26 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-26 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-26 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @4ad18f6 and pushed
