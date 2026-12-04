# Task: Adicionar UI de arquivados/TTL no Hub, regra Hub-First e testes

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node scripts/gate.mjs

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** hub, archive, ttl, harness, ui, rules, tests
- **Parent:** task-arquivamento-auto-expiracao-ttl-de-cards-e-padrao-hub-first
- **Depends on:** task-implementar-archive-unarchive-auto-archive-e-auto-expire-no
- **Next in chain:** none

## Problem
Entregar "Adicionar UI de arquivados/TTL no Hub, regra Hub-First e testes" com escopo fechado e verificação automatizada.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] UI exibe filtro Arquivadas, botões Arquivar/Desarquivar/Limpar expiradas e selects de TTL passando ui-contract.test.mjs — evidence: hub/web/{api,components,app}.js: filtro Arquivadas, Arquivar/Desarquivar/Limpar expiradas, TTL selects (ui-contract PASS)
- [x] Regra Hub-First gravada em 10-orchestration.md, 80-prompt-amplifier.md e CLAUDE.md e suítes store/server/validate-harness/selftest passam — evidence: rules 10/80 + CLAUDE.md + POST /api/gates/run -> PASS harness, selftest, hub (exit 0)

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/web/api.js`
- `hub/web/components.js`
- `hub/web/app.js`
- `.claude/rules/10-orchestration.md`
- `.claude/rules/80-prompt-amplifier.md`
- `hub/tests/store.test.mjs`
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
