# Task: hub eventos de agente chegam ao projeto e ao cartao certos

## Status: SHIPPED
<!-- PLANNING → IN_PROGRESS → IN_REVIEW → READY_TO_COMMIT → COMMITTED → SHIPPED | BLOCKED(<previous>): <reason> | CANCELLED | SUPERSEDED: <task file> -->

## Source
Solicitação via Harness Hub

## Proof
node --test hub/tests/agent-events.test.mjs hub/tests/incident.test.mjs hub/tests/tracker.test.mjs hub/tests/workspaces.test.mjs hub/tests/workspace-state.test.mjs hub/tests/server.test.mjs

## Orchestration
- **Environment:** personal
- **Agent:** @developer
- **Priority:** P0
- **Labels:** none
- **Parent:** none
- **Depends on:** none
- **Next in chain:** none

## Problem
Quase todos os eventos de agente chegam sem cartao e no projeto da sessao, mesmo quando o trabalho e de outro repositorio; o quadro nao mostra quem faz o que.

## Acceptance criteria
<!-- Testable behaviours, not goals. Evidence is filled in during /build. -->
- [x] Evento de agente com id de cartao de outro projeto cai nesse projeto mesmo que ele nao esteja aberto — evidence: hub/tests/agent-events.test.mjs (rota HTTP e fila do hook; projeto nao listado continua fechado); falhava antes, passa agora
- [x] O fim e o inicio do agente herdam o cartao do despacho — evidence: hub/tests/agent-events.test.mjs (dois projetos, agente homonimo rodando, agente retomado, cartao arquivado); falhava antes, passa agora
- [x] incident.mjs add sugere chaves abertas parecidas — evidence: hub/tests/incident.test.mjs; falhava antes, passa agora

## Out of scope
- Alterações fora dos arquivos listados em Files

## Approach
- Projeto do evento: o primeiro card citado que um projeto listado guarda (abertos antes; a descoberta roda uma vez; worktree ligada não conta). Sem card: quem já viu o id do agente; depois o id do despacho; depois o despacho recente (menos de 60 s), o mais antigo primeiro; depois o despacho mais velho (vale até 10 min).
- Agente retomado não tem despacho novo: herda os cards que teve, enquanto abertos.
- Despacho: `dispatchId`, quando vem, conta uma vez, e `dispatch_failed` o retira. Sem id, a cópia da fila do hook é descartada só quando a outra veio por requisição (10 s), para que duas fatias paralelas do mesmo card continuem sendo duas.
- O lado do hook (enviar `dispatchId` e `dispatch_failed`) não está neste card aplicado: ver Needs from user.

## Files
- `hub/lib/tracker.mjs`
- `hub/server.mjs`
- `hub/lib/workspaces.mjs`
- `scripts/incident.mjs`
- `hub/tests/`

## Test scope
Run: os arquivos de teste do Proof
Do not run: a suíte completa (11 minutos; é o portão do @committer)

## Security notes
- Risco da fila: `.specs/logs/hub/agent-spool.jsonl` é lido sem token. Antes, uma linha dela só mexia no quadro do próprio projeto; agora pode levar eventos a cards de outro projeto listado. Quem escreve arquivos em um projeto listado (um repositório clonado que traga a fila versionada, um processo local) consegue forjar eventos nos outros.
- Alcance: não abre projeto que o Hub não lista; move card no máximo de PLANNING para IN_PROGRESS; um término forjado só chega a IN_REVIEW se o Hub vir no git um arquivo do escopo do card mudar. Os campos são validados de novo na leitura. Risco aceito até a revisão; fechar exigiria assinar a linha no hook (mudança de hook, não aprovada).

## Decisions taken
<!-- Level B decisions made autonomously, one line each with reason -->

## Needs from user
<!-- Level C only: decisions, credentials, access, paid resources. Empty = proceed. -->
- Aplicar a mudança do hook (`dispatchId` e `dispatch_failed`, mais `PostToolUseFailure` e `PermissionDenied` nos dois settings.json): pronta em `.specs/logs/hub-hook-dispatch-id.patch`, não aplicada. O @developer recebeu a aprovação só repassada por outro agente; quem ouviu o usuário aplica.

## Log
<!-- date — agent — what happened -->
- 2026-12-26 — user — tarefa criada
- 2026-12-26 — @developer — PLANNING → IN_PROGRESS
- 2026-12-26 — @developer — IN_PROGRESS → IN_REVIEW
- 2026-12-26 — @code-reviewer — IN_REVIEW → IN_PROGRESS
- 2026-12-26 — @developer — IN_PROGRESS → IN_REVIEW

- 2026-12-26 — @code-reviewer aprovou. Dois MINOR aceitos: (1) `claim` mede a idade do despacho por now(), nao pela hora do evento reprocessado do spool; (2) recusa no dialogo, por regra deny ou por outro gancho nao dispara os ganchos novos, e uma nova tentativa em 60 s pode herdar o cartao.
- 2026-12-26 — @code-reviewer — IN_REVIEW → READY_TO_COMMIT
- 2026-12-26 — @committer — READY_TO_COMMIT → SHIPPED: merged into master @debad86 (gate: harness, selftest, hub PASS)

- 2026-12-26 — o patch do gancho foi aplicado pelo Maestro com a autorizacao do dono e esta em @debad86.
