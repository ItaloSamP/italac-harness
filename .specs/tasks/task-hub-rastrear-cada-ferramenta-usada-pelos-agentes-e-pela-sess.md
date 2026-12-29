# Task: hub rastrear cada ferramenta usada pelos agentes e pela sessao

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
O Hub mostra inicio e fim de agente, mas nao o que esta sendo feito; os comandos da sessao principal nao aparecem.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] O gancho envia so nome da ferramenta, caminho do arquivo dentro do projeto e identificadores, nunca conteudo nem texto de comando — evidence: hub/tests/activity.test.mjs 9/9 com o gancho aplicado; auditoria de seguranca aprovada
- [x] O Hub mostra a ultima atividade por agente e pela sessao principal, sem inchar o historico — evidence: hub/tests/activity.test.mjs: 500 agentes viram 200 entradas e 30 recentes; historico nao cresce

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/activity.mjs`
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
- 2026-12-26 — user — tarefa criada
- 2026-12-26 — @developer — PLANNING → IN_PROGRESS
- 2026-12-26 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-26 — @security-auditor — IN_REVIEW → READY_TO_COMMIT
- 2026-12-26 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @4ad18f6 and pushed
