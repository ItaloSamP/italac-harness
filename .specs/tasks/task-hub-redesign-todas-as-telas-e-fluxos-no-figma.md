# Task: Hub redesign: todas as telas e fluxos no Figma

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
links Figma + screenshots

## Orchestration
- **Environment:** company
- **Agent:** unassigned
- **Priority:** P0
- **Labels:** hub, design, figma
- **Parent:** none
- **Depends on:** task-hub-redesign-fundacoes-e-tokens-figma-css
- **Next in chain:** s4: Hub: reconciliar quadro com o git; s5: Hub: implementar visual novo (shell, quadro, detalhe, navegador)

## Problem
Prototipar visão geral, quadro, detalhe, agentes, agenda, inbox, fila, MCPs, projetos e fluxos.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Todas as telas prototipadas — evidence: Figma página 03 Telas: Quadro, Visão geral + preview, Detalhe (pop-up), Seletor, Projetos, Agentes, Fila, Agenda v3, Nova tarefa v3 (Feature/Bug), Confirmar publicação; refs em .specs/docs/hub-redesign/
- [x] Fluxos de status, reconciliação e navegação de pastas — evidence: Figma página 02 Fluxos: ciclo de vida, reconciliação com git, navegação de pastas

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `.specs/docs/hub-redesign/`
- `.specs/docs/spec-issue-pr-templates.md`

## Test scope
Run: node --test
Do not run: full suite (that is the @committer gate)

## Security notes
none

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->
- GitHub Inbox e MCPs & Packs mantêm a UI atual (pedido do usuário)

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-05 — maestro — tarefa criada
- 2026-12-06 — maestro — implementado; code-reviewer APPROVED (re-check), security-auditor PASSED_WITH_NOTES; gates verdes → READY_TO_COMMIT

- Commit: a16e0d2 feat(hub): redesenho visual, navegador de pastas e reconciliação com git (merged into master)
