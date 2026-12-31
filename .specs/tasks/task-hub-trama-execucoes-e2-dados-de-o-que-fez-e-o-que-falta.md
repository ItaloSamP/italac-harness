# Task: Hub Trama Execucoes E2 dados de o que fez e o que falta

## Status: COMMITTED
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
- [x] Criterios com estado, ultimos passos, arquivos e numero fixo por agente — evidence: commit c615863; hub/tests/live.test.mjs (which criteria are proven, only said or open), activity.test.mjs (last 20 steps, 40 files) e tracker.test.mjs (number fixed until the end); gate hub exit 0
- [x] finished completo, inclusive quem terminou sem texto — evidence: commit c615863; hub/tests/live.test.mjs: everyone who ended is told, once and with all its cards, also without any text
- [x] Nenhum dado novo coletado pelo gancho — evidence: commit c615863 nao altera .claude/hooks (ultima mudanca do gancho em a77c756); os dados novos saem do que o Hub ja recebia

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/lib/live.mjs`
- `hub/lib/activity.mjs`
- `hub/lib/tracker.mjs`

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
- 2026-12-30 — @committer — IN_PROGRESS → IN_REVIEW
- 2026-12-30 — @committer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-30 — @committer — READY_TO_COMMIT → COMMITTED
- 2026-12-30 — @committer — código no commit c615863; aprovação da revisão registrada conforme o briefing do Maestro; gates harness, selftest e hub com exit 0
