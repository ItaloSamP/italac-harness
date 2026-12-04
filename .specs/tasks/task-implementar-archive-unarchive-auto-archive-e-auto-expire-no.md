# Task: Implementar archive, unarchive, auto-archive e auto-expire no Hub (Store, API e CLI)

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test hub/tests/store.test.mjs hub/tests/server.test.mjs

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** hub, archive, ttl, harness, backend, cli
- **Parent:** task-arquivamento-auto-expiracao-ttl-de-cards-e-padrao-hub-first
- **Depends on:** none
- **Next in chain:** @developer (S2: Adicionar UI de arquivados/TTL no Hub, regra Hub-First e testes)

## Problem
Entregar "Implementar archive, unarchive, auto-archive e auto-expire no Hub (Store, API e CLI)" com escopo fechado e verificação automatizada.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] computeQueue ignora cards arquivados e store expõe archiveTask, unarchiveTask e pruneTasks com autoArchiveDays/autoExpireDays configuráveis — evidence: state-machine.mjs + store.mjs: archiveTask/unarchiveTask/pruneTasks + autoArchiveDays/autoExpireDays (store.test.mjs PASS)
- [x] API HTTP (/archive, /unarchive, /prune, ?archived=) e CLI (archive, unarchive, prune) respondem e persistem corretamente — evidence: server.mjs + scripts/hub.mjs: /archive, /unarchive, /prune, ?archived= & CLI (server.test.mjs PASS)

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/lib/state-machine.mjs`
- `hub/lib/store.mjs`
- `hub/server.mjs`
- `scripts/hub.mjs`
- `hub/lib/adapters.mjs`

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
- 2026-12-04 — @developer — PLANNING → IN_PROGRESS
- 2026-12-04 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-04 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-04 — @committer — READY_TO_COMMIT → COMMITTED
