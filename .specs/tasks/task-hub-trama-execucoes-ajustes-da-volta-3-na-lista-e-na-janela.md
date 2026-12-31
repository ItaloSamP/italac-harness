# Task: Hub Trama Execucoes ajustes da volta 3 na lista e na janela (E15, E20 a E25)

## Status: COMMITTED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
`node --test hub/tests/web-rodando.test.mjs hub/tests/ui-contract.test.mjs`, e a tela real no Chrome a 390 px (2026-12-31): nada passa da largura, critérios e hora ficam em linha própria.

**E15, celular: feito, em parte pelo resumo.** A linha traz só quem e há quanto tempo ("@developer nº 7 · há 3 min"); a parte e o último passo ficam na janela, então a hora não cola mais na parte. "Só lendo há 20 min" aparece a 390 px, conferido com resposta simulada de `/api/live`, porque nenhum agente real estava só lendo na hora.

**E20, unidade do progresso: feito.** A lista diz "2 de 5 critérios" ("0 de 1 critério" no singular). É critério, e não subtarefa como na proposta, porque é isso que o número conta.

**E21, "Pediu @developer": feito.** A linha não existe na janela. "Pediu ajuda de" só aparece no resultado, quando o próprio agente pediu ajuda.

**E22, rótulo "O trabalho": feito.** O bloco da janela se chama "Para quê".

**E23, só leitura: feito em parte.** "Parar" fica desligado e diz o motivo; a lista e a janela não têm "Delegar". "Tirar daqui" continua, ao contrário da proposta: a escolha é guardada no navegador e não grava no Hub (há teste para isso). As ações dentro do cartão não são destas telas e não foram conferidas aqui.

**E24, segunda sessão: feito em parte.** Diz "Outra sessão aberta em <projeto>" e a última ação. "Sem agentes" não é dito porque o Hub não sabe quais agentes cada sessão chamou; "vista desde" ficou fora do resumo.

**E25, linha de "Terminou": substituído pelo resumo.** Linha 1 é o título do trabalho; linha 2, apagada, o resultado e o projeto; a hora fica à parte. Agente só aparece quando dois títulos se repetem; parte, duração e resumo ficam na janela.

## Orchestration
- **Environment:** work
- **Agent:** @developer
- **Priority:** P1
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
TBD: ainda não foi escrito

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Cada item da devolutiva aplicado ou justificado — evidence: seção Proof, item a item (E15, E20 a E25); E23 e E24 feitos em parte, com o motivo
- [x] No celular a hora nao cola na parte do agente e o aviso so lendo aparece — evidence: seção Proof, E15, tela real no Chrome a 390 px em 2026-12-31; o aviso, com resposta simulada de `/api/live`
- [x] Testes da tela verdes — evidence: commit c615863; hub/tests/web-rodando.test.mjs verde; gate hub exit 0

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
TBD: ainda não foi escrito

## Files
- `hub/web/trama/rodando.js`
- `hub/web/trama/janela-agente.js`
- `hub/web/trama/trabalho.js`
- `hub/tests/web-rodando.test.mjs`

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
- 2026-12-30 — user — tarefa criada
- 2026-12-30 — hub — PLANNING → IN_PROGRESS
- 2026-12-30 — hub — IN_PROGRESS → IN_REVIEW
- 2026-12-30 — @committer — código no commit c615863; segue IN_REVIEW: a lista ainda diz "2 de 5" sem a unidade (E20) e falta conferir a tela real no celular
- 2026-12-31 — @committer — unidade do progresso (E20) gravada junto com este cartão; gate harness, selftest e hub PASS. Segue IN_REVIEW: não há revisão independente registrada aqui
- 2026-12-31 — @committer — revisão de código da tela Execuções aprovada, sem BLOCKER nem MAJOR, informada pelo coordenador; IN_REVIEW → COMMITTED (commits c615863 e dd44350)
