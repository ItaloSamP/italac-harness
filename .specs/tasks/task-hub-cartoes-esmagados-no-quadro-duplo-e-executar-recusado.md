# Task: hub cartoes esmagados no quadro duplo e executar recusado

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
Em Dois Quadros os cartoes encolhem a 28 px e o titulo some; a fila oferece Executar em cartao Claude e sempre recusa; cartao nao aceita o ambiente Estudo.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Titulos visiveis em Dois Quadros com o quadro cheio — evidence: Chromium 1440x900, 36 cartoes em Dois Quadros: antes 30 px e 36 titulos cortados; depois 153 px e 0 cortados
- [x] Executar desativado com o motivo quando a IA esta travada — evidence: board-usability.test.mjs (fila, motor padrao e gaveta); Chromium: 18 de 36 botoes da fila desativados (os 18 cartoes claude), motivo visivel na linha e na gaveta
- [x] Cartao e agenda usam os mesmos ambientes, com Estudo — evidence: board-usability.test.mjs (lista unica, valores work/company/personal/study lidos); Chromium: filtros Todos, Trabalho, Empresa, Estudo, Pessoal
- [x] Gravar o quadro nao falha quando o servidor esta lendo o arquivo no Windows — evidence: teste com outro processo segurando o arquivo falhava com EPERM antes e passa depois; node --test hub/tests/*.test.mjs 330/330

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/web/styles.css`
- `hub/web/app.js`
- `hub/web/components.js`
- `hub/lib/calendar.mjs`
- `hub/lib/state-machine.mjs`
- `hub/lib/store.mjs`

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
- 2026-12-26 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-26 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @4ad18f6 and pushed
