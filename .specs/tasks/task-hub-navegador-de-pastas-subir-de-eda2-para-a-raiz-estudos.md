# Task: Hub: navegador de pastas (subir de EDA2 para a raiz Estudos)

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test hub/tests/*.test.mjs

## Orchestration
- **Environment:** company
- **Agent:** unassigned
- **Priority:** P0
- **Labels:** hub, workspaces, backend
- **Parent:** none
- **Depends on:** none
- **Next in chain:** s5: Hub: implementar visual novo (shell, quadro, detalhe, navegador)

## Problem
Seletor só lista filhos do diretório atual; não dá para subir até a raiz de projetos.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] GET browse e POST open confinados à raiz home — evidence: node --test hub/tests/workspaces.test.mjs (browse/open/base confinados a homeRootDir; 403 PATH_TRAVERSAL) + security-auditor PoC matrix PASSED (.specs/docs/security-hub-redesign.md)
- [x] Teste de traversal e symlink — evidence: workspaces.test.mjs: `..`, caminho absoluto fora, sibling-prefix, UNC, junction escape -> 403; auditor confirmou 8.3, ADS, \?\, NUL
- [x] Subir nível funciona via API — evidence: browser :7333 — navegador abre em Estudos, Subir desabilitado na raiz; @designer: EDA2 -> Subir -> raiz -> abrir projeto (.specs/logs/ui-redesign/switcher-*.png)

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
Implementar alterações diretas nos arquivos declarados e validar com o oráculo definido.

## Files
- `hub/lib/workspaces.mjs`
- `hub/server.mjs`
- `hub/tests/workspaces.test.mjs`

## Test scope
Run: node --test
Do not run: full suite (that is the @committer gate)

## Security notes
Lista pastas do disco e abre projetos: confinado a homeRootDir (pai do repo do harness) com realpath; auditado (0 BLOCKER/MAJOR). Risco aceito: openPath cria .specs/tasks na pasta aberta (decisão do usuário pendente).

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->
- homeRootDir = pai do repo do harness (C:\Estudos); pastas abertas ficam em pinnedRoots em memória

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->

## Log
<!-- date — agent — what happened -->
- 2026-12-05 — maestro — tarefa criada
- 2026-12-06 — maestro — implementado; code-reviewer APPROVED (re-check), security-auditor PASSED_WITH_NOTES; gates verdes → READY_TO_COMMIT

- Commit: a16e0d2 feat(hub): redesenho visual, navegador de pastas e reconciliação com git (merged into master)
