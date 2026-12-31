# Task: pente fino do design pelo conselho (hub)

## Status: IN_REVIEW
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
`node scripts/gate.mjs` e as provas do protótipo em `prototypes/hub/provas` (locais).

**Fatia de 2026-12-31, cartão no quadro (commit 40b60f9):** o cartão diz título, quem faz e uma linha de situação, com um botão no máximo. Começar com IA real e gravar no Git pedem confirmação. Gate harness, selftest e hub PASS; revisão de código aprovada, segundo o coordenador (568 de 568 testes).

**Fatia de 2026-12-31, protótipo (junto com este cartão):** V1 a V5 da devolutiva do dono, e "Gravar no Git…" apagado quando uma checagem falha. O dono conferiu o V2 e liberou o commit. Provas relatadas pelo designer, não refeitas no commit: `aprovar.cjs`, `familias.cjs` e `jornadas.cjs` passaram em 1440 e 390; `fluxos.cjs` não terminou (214 certas, 0 falhas) e rodou antes da regra de gravar; `execucoes.cjs`, `telas.cjs` e `canvas.cjs` não rodaram.

**Abertos, da revisão de código (MINOR):**
- "Comitar" no detalhe do cartão continua disponível com o arquivo do cartão inválido; no quadro o botão já some.
- A ordem dos cartões na coluna só muda no redesenho completo do quadro, não quando só a linha de situação é atualizada.

## Orchestration
- **Environment:** work
- **Agent:** @designer
- **Priority:** P0
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
TBD: ainda não foi escrito

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [ ] Rodada 1: dono e designer examinam todas as telas em separado — evidence: 
- [ ] Rodada 2: cada um responde ao outro — evidence: 
- [ ] Decisoes do dono do produto aplicadas no prototipo e conferidas — evidence: parcial: V1 a V5 e gravar aplicados no protótipo (seção Proof); o dono conferiu só o V2

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `.specs/logs/conselho/hub/`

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
- 2026-12-29 — user — tarefa criada
- 2026-12-29 — user — PLANNING → IN_PROGRESS
- 2026-12-29 — user — IN_PROGRESS → IN_REVIEW
- 2026-12-31 — @committer — cartão no quadro no commit 40b60f9 e protótipo V1 a V5 junto com este cartão; segue IN_REVIEW, com dois MINOR abertos
