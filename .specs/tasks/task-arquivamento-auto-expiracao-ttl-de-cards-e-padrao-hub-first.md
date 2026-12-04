# Task: Arquivamento, Auto-expiração (TTL) de Cards e Padrão Hub-First

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node scripts/gate.mjs

## Orchestration
- **Environment:** work
- **Agent:** @tech-lead
- **Priority:** P1
- **Labels:** hub, archive, ttl, harness
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
Com o uso contínuo do Hub, cards finalizados acumulam no board. Falta arquivamento manual, auto-arquivamento/expiração por TTL e padrão obrigatório de rastreamento ao vivo no Hub.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Archive/unarchive manual e auto-archive/auto-expire (TTL) funcionando no Store, API, CLI e UI — evidence: archiveTask/unarchiveTask/pruneTasks + HTTP/CLI + UI Arquivadas & TTL selects validados
- [x] Regra Hub-First registrada no harness e validada por todos os gates — evidence: 10-orchestration.md + 80-prompt-amplifier.md + CLAUDE.md; PASS harness/selftest/hub + 4/4 adapters synced

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `CLAUDE.md`

## Test scope
Run: node --test
Do not run: full suite (that is the @committer gate)

## Security notes
none

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-04 — maestro — tarefa criada
- 2026-12-04 — @tech-lead — PLANNING → IN_PROGRESS
- 2026-12-04 — @tech-lead — IN_PROGRESS → IN_REVIEW
- 2026-12-04 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-04 — @committer — READY_TO_COMMIT → COMMITTED
