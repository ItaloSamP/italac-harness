# Task: Auto-commit local (@committer) ao atingir READY_TO_COMMIT e ação Comitar no Hub

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test hub/tests/*.test.mjs

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** hub, committer, automation
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
Cards em READY_TO_COMMIT permaneciam na fila de demanda sem acionar @committer automaticamente, e o botão Executar na fila disparava runner de implementação em vez de comitar.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] hub/lib/committer.mjs executa gate.mjs, faz stage por path e comita localmente movendo o card para COMMITTED — evidence: hub/lib/committer.mjs: commitTask executa gate.mjs, faz stage por path e comita localmente
- [x] autoCommitOnReady, POST /api/tasks/:id/commit, CLI commit e botão Comitar na UI funcionam e passam nos testes E2E — evidence: store.mjs, server.mjs, scripts/hub.mjs, web/{api,components,app}.js + server.test.mjs PASS

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/lib/committer.mjs`
- `hub/lib/store.mjs`
- `hub/server.mjs`
- `scripts/hub.mjs`
- `hub/web/api.js`
- `hub/web/components.js`
- `hub/web/app.js`
- `CLAUDE.md`
- `.claude/rules/10-orchestration.md`
- `hub/tests/server.test.mjs`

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
