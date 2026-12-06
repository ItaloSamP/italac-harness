# Task: Hub redesign: fundações e tokens (Figma + CSS)

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
screenshots Figma + Hub no browser

## Orchestration
- **Environment:** company
- **Agent:** unassigned
- **Priority:** P0
- **Labels:** hub, design
- **Parent:** none
- **Depends on:** none
- **Next in chain:** s2: Hub redesign: todas as telas e fluxos no Figma

## Problem
UI do Hub plana e confusa; Planejado vira fila reta.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Figma com variáveis, estilos e componentes — evidence: Figma 00k2fHM8Fb5YijuGar6uYx: 25 variáveis de cor, espaço/raio, 9 estilos de texto, componente TaskCard
- [x] tokens.css alinhado ao Figma — evidence: hub/web/styles.css bloco v2 com os mesmos tokens (nomes antigos mantidos); hub/tests/ui-contract.test.mjs verde

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/web/styles.css`
- `hub/web/index.html`

## Test scope
Run: node --test
Do not run: full suite (that is the @committer gate)

## Security notes
none

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->
- Fontes com local() e fallback; embutir arquivos de fonte aguarda OK do usuário

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-05 — maestro — tarefa criada
- 2026-12-06 — maestro — implementado; code-reviewer APPROVED (re-check), security-auditor PASSED_WITH_NOTES; gates verdes → READY_TO_COMMIT

- Commit: a16e0d2 feat(hub): redesenho visual, navegador de pastas e reconciliação com git (merged into master)
