# Task: Hub: implementar visual novo (shell, quadro, detalhe, navegador)

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test hub/tests/*.test.mjs + screenshots

## Orchestration
- **Environment:** company
- **Agent:** unassigned
- **Priority:** P0
- **Labels:** hub, ui
- **Parent:** none
- **Depends on:** task-hub-redesign-todas-as-telas-e-fluxos-no-figma, task-hub-navegador-de-pastas-subir-de-eda2-para-a-raiz-estudos
- **Next in chain:** none

## Problem
Aplicar o design aprovado no front do Hub.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Telas batem com o Figma — evidence: Screenshots vs Figma em .specs/logs/ui-redesign/ (quadro, agenda, projetos, visão geral, detalhe, nova tarefa, confirmação); conferido pelo Maestro no :7333
- [x] ui-contract.test verde — evidence: node --test hub/tests/*.test.mjs -> 115 pass, 0 fail (inclui ui-contract)
- [x] UI gate no browser — evidence: UI gate no browser: 1440/1024/768/390/320 sem scroll horizontal (Quadro, Visão geral, Agenda, Projetos); tema claro e Nova tarefa estreita não verificados

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/web/index.html`
- `hub/web/styles.css`
- `hub/web/app.js`
- `hub/web/components.js`
- `hub/web/api.js`
- `hub/web/issue-template.js`

## Test scope
Run: node --test
Do not run: full suite (that is the @committer gate)

## Security notes
HTML com texto vindo do disco/git: tudo via escapeHtml (revisado por code-reviewer e security-auditor); publicação no GitHub desativada, sem chamada de rede.

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->
- Pipeline entra como novo modo do Quadro; modos antigos mantidos
- Template de issue copiado do JSON do spec (issue-template.js); Spike mapeia para tipo Prototype; Docs usa T2 (não existe T1)

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-05 — maestro — tarefa criada
- 2026-12-06 — maestro — implementado; code-reviewer APPROVED (re-check), security-auditor PASSED_WITH_NOTES; gates verdes → READY_TO_COMMIT

- Commit: a16e0d2 feat(hub): redesenho visual, navegador de pastas e reconciliação com git (merged into master)
