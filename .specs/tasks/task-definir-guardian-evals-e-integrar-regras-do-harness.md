# Task: Definir @guardian, evals e integrar regras do harness

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node scripts/validate-harness.mjs

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** harness, agents, guardian, rules, evals
- **Parent:** task-agente-guardian-monitor-de-execucao-e-reparo-continuo
- **Depends on:** none
- **Next in chain:** @guardian (S2: Sincronizar adaptadores Multi-AI e validar gates do Hub)

## Problem
Entregar "Definir @guardian, evals e integrar regras do harness" com escopo fechado e verificação automatizada.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Perfil .claude/agents/guardian.md criado com modos WATCH/REPAIR e handoff canônico — evidence: .claude/agents/guardian.md (WATCH/REPAIR, 7 Hard rules, ## Handoff)
- [x] Cenários de eval em evals/agents/guardian.md e registro completo nas regras, CLAUDE.md e README.md — evidence: evals/agents/guardian.md + AGENTS.md + CLAUDE.md + rules 10/20/80 + build/SKILL.md + README.md

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `.claude/agents/guardian.md`
- `evals/agents/guardian.md`
- `CLAUDE.md`
- `.claude/rules/10-orchestration.md`
- `.claude/rules/20-delegation.md`
- `.claude/rules/80-prompt-amplifier.md`
- `.claude/skills/build/SKILL.md`
- `README.md`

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
