# Plano: um cartão principal guarda as subtarefas (2026-12-29)

**Entrada:** `feature-requirement-hub-subtarefas.md` (D1 a D9, CA1 a CA15, decisão do dono de 29/12), protótipo rodada cinco (`Familia`, `Quadro`, `Janelas`), `spec-hub-trama-implementacao.md` (regras de fatia da seção 4 valem aqui).
**Base:** leitura do código no commit `0c76db1`; teste em pasta temporária (seção 2); `store`, `parallel` e `ui-contract`: 44 testes, 0 falhas. O repositório é público: aqui os cartões aparecem só pelo código.

## 1. Resultado

1. **Primeira entrega (F0 e F1):** o quadro mostra um cartão por família e os dois quadros reais são reagrupados. De 89 cartões à vista para 21. Nada no ciclo de vida muda ainda.
2. **Depois:** regras e estado gravado (F2), arquivar em família (F3), janela completa (F4), recusa de cartão solto (F5).

**Fora:** terceiro nível, família entre projetos, issues ligadas no GitHub, etapa nova no ciclo. Tela "Agrupar cartões", D8.5 e "Virar critério" vêm depois da F5, com plano próprio.

## 2. O que existe hoje

| Fato | Onde | Consequência |
|---|---|---|
| Três níveis travam: com a avó em andamento, a neta que usa os mesmos arquivos recebe `FILE_CONFLICT` (testado) | `findFileOverlaps` só isenta mãe e filha diretas | Terceiro nível recusado na gravação |
| Mãe reaberta não volta: a filha voltou a "Em andamento", a mãe ficou "Em revisão" (testado) | `syncParentStatus` | Precisa calcular nos dois sentidos |
| Mãe sem arquivos definidos nunca anda, e o erro é engolido (testado) | `validateTaskContent` recusa `TBD` fora de PLANNING | Definir o que a mãe escreve em `## Files` |
| Mãe inexistente é aceita (testado) | `normalizeParentTaskId` só confere o formato | Conferir antes de gravar |
| Mãe em revisão entra na fila pedindo revisor (testado) | `computeQueue` só a exclui em PLANNING | Excluir sempre |
| Limpeza trata cada cartão sozinho e **apaga o arquivo** 30 dias após arquivar | `pruneTasks` | Família junta. Quem depende de um cartão apagado fica travado como "não existe" |
| `updateTask` grava uma linha de atividade por cartão, e a lista guarda 200. O rastreador lê nela os commits recentes | `pushActivity`, `recordCommits` | Reagrupar 70 cartões um a um expulsaria esse registro: gravar em lote |
| No StreamGate, cartões e `board.json` estão fora do git | `.gitignore` de lá | Não há volta pelo git: o reagrupamento guarda a própria cópia |
| Página do Hub sempre manda `Origin` em POST; terminal não manda | `server.mjs`, rota de eventos | Dá para saber se quem cria é pessoa ou agente sem confiar no corpo |

Contagem de hoje: Hub 19 à vista (18 no requisito, mais o cartão desta função); StreamGate 70, um deles em uso por agente.

## 3. Decisões

**E1. O estado do principal é calculado e também gravado.**
- *Só calcular na leitura:* nunca fica velho, mas o arquivo diria PLANNING, e agentes leem o arquivo.
- *Só gravar a cada mudança:* edição feita à mão deixa o principal errado.
- **Escolhida:** uma função pura calcula; a tela usa sempre o cálculo; a F2 grava o resultado no arquivo a cada mudança e a cada leitura do rastreador. Mantém a ADR-002.

**E2. O principal conclui sem commit, usando o estado `COMMITTED` que já existe.**
- *Estado novo "ACEITO":* mais claro, mas muda validador, tela, fila e projetos instalados.
- *Commit vazio ou só do arquivo do cartão:* suja o histórico, e no StreamGate o arquivo nem está no git.
- **Escolhida:** `IN_REVIEW → COMMITTED` direto, só para principal e só pelo aceite da pessoa. O log diz `entrega aceita; gravada nas subtarefas`. A tela escreve "Concluído". Dependência de um principal inteiro passa a valer sem código novo, porque ela já procura `COMMITTED`. O principal nunca passa por `READY_TO_COMMIT` nem vai a `SHIPPED`.

**E3. Dois níveis, recusados na gravação e tolerados na leitura.** Se a mãe não tem mãe e a filha não tem filhas, círculo de mães é impossível. Ligação ruim escrita à mão vira cartão simples com aviso; nunca some.

**E4. Principal não segura arquivos nem é executado.** Em `## Files` ele cita o próprio arquivo (`.specs/tasks/<id>.md`): passa nos dois validadores, não colide e o rastreador já ignora essa pasta. Se tinha `TBD`, a troca acontece ao receber a primeira filha e se desfaz ao perder a última.

**E5. A justificativa de cartão solto é exigida nas portas, não no `store`.** Rotas `POST /api/tasks` e `/api/tasks/chain`, e os comandos `create` e `plan`. O `store` também atende rascunho do rastreador, melhorias, GitHub e agenda, que não passam por essa pergunta.

**E6. O reagrupamento é um comando com ensaio, não uma tela.** A tela viria semanas depois. O comando lê um plano em JSON, só mostra por padrão e grava com `--apply`.

**Registro:** E1 a E4 viram a **ADR-009** em `context/DECISIONS.md`, escrita na F2 (a 008 está reservada pela T2 do Trama).

## 4. Contratos congelados

### 4.1 `hub/lib/families.mjs` (F0, funções puras, sem importar outro módulo do Hub)

```js
indexFamilies(tasks)            // { mains: Map<id, Task[]>, parentOf: Map<id, id>, problems: Map<id, code> }
familyStatus(main, children)    // { status, blockedReason, done, total, allCancelled }
parentProblem(child, parentId, tasks) // null | { code, message, statusCode }
waitCycle(tasks)                // ids em círculo, ou []
describeFamily(main, children, { running, index }) // o objeto de 4.2
```

- `indexFamilies` conta arquivadas como filhas. Mãe ausente (`PARENT_MISSING`), mãe que tem mãe (`PARENT_IS_SUBTASK`) ou a própria tarefa (`SELF_PARENT`) vão para `problems`, e o cartão fica solto.
- `child` pode ser um rascunho ainda sem `id`.

**`familyStatus`: vale a primeira linha verdadeira.** Canceladas e substituídas saem da conta; "gravada" é `COMMITTED` ou `SHIPPED`.

| Situação das que contam | Resultado |
|---|---|
| Nenhuma conta | Mantém o estado e marca `allCancelled` |
| Todas gravadas, principal já `COMMITTED` e critérios dele com prova | `COMMITTED` |
| Todas em `IN_REVIEW`, `READY_TO_COMMIT` ou gravadas | `IN_REVIEW` |
| Todas as não gravadas estão `BLOCKED` | `BLOCKED`, com os motivos |
| Alguma saiu de PLANNING (bloqueada que veio de PLANNING não conta) | `IN_PROGRESS` |
| Nenhuma começou | `PLANNING` |

Reabrir ou criar filha derruba a segunda linha: o aceite anterior deixa de valer e será pedido de novo.

### 4.2 `families` em `/api/state` e, por projeto, em `/api/board`

```json
{
  "families": {
    "task-main": {
      "status": "IN_PROGRESS", "lane": "in_progress", "blockedReason": null,
      "done": 3, "total": 8, "allCancelled": false,
      "children": [{ "id": "task-a", "title": "A", "status": "COMMITTED", "assignee": "@developer", "archived": false, "counted": true, "fill": "full" }],
      "ownAcs": { "done": 0, "total": 1, "missing": ["texto"] },
      "agents": [{ "agent": "@developer", "taskId": "task-b", "startedAt": "2026-12-29T12:00:00.000Z" }],
      "notice": { "kind": "waiting_user", "taskId": "task-b", "reason": "pergunta" },
      "moreNotices": 2,
      "waitsFor": [{ "id": "task-other", "title": "Outra", "count": 2 }]
    }
  },
  "familyProblems": { "task-x": "PARENT_MISSING" }
}
```

- `fill`: `full` gravada, `half` começada, `empty` falta.
- `kind`, do mais grave ao menos: `waiting_user`, `accept` (falta só o aceite), `blocked`, `no_signal`, `proof_missing`, `idle` (em andamento e ninguém trabalhando), `all_cancelled`. O servidor diz o tipo; a tela escreve a frase.
- `agents` e `no_signal` vêm de `listLive`, só do projeto aberto. Em `/api/board` ficam vazios, e `idle` não é informado.

### 4.3 Recusas novas (F2)

| Código | Quando | Saída oferecida |
|---|---|---|
| `PARENT_NOT_FOUND`, `SELF_PARENT` | Mãe não existe, ou é a própria | Escolher outra |
| `PARENT_IS_SUBTASK`, `HAS_SUBTASKS` | Criaria terceiro nível, por cima ou por baixo | "Virar principal" ou "Criar ao lado" |
| `PARENT_CLOSED`, `PARENT_ARCHIVED` | Mãe `SHIPPED`, cancelada, substituída ou arquivada. `COMMITTED` aceita e reabre | Outro principal, ou desarquivar |
| `PARENT_HAS_OWN_WORK` | Cartão simples com trava, execução, ou em andamento, revisão ou pronto: há trabalho sem commit que ficaria sem dono | Criar um principal acima dos dois |
| `FAMILY_DEPENDENCY` | Mãe e filha dependem uma da outra, ou o principal teria dependência própria | Passar para a subtarefa |
| `DEPENDENCY_CYCLE` | Espera em círculo, contando "o principal espera as filhas" | Tirar uma dependência |
| `MAIN_IS_COMPUTED` | Mover, bloquear, reivindicar ou executar um principal | Agir na subtarefa |
| `OPEN_SUBTASKS` | Cancelar ou substituir principal com filha aberta | Fechar ou tirar as filhas |

O círculo entre famílias precisa da conta completa: a filha A1 espera o principal B, e a filha B1 espera o principal A. Olhando só `dependsOn`, não aparece.

## 5. Fatias

### F0. Regras puras — um agente, primeiro
- **Arquivos:** `hub/lib/families.mjs` e `hub/tests/families.test.mjs`, novos.
- **Aceite:** um teste por linha da tabela de 4.1; 3 de 8 vira 3 de 7 ao cancelar; arquivada continua na conta; mães em círculo (A↔B), ausente e terceiro nível viram cartões soltos com aviso; `waitCycle` acha A1→B→B1→A.
- **Teste:** `node --test hub/tests/families.test.mjs`

### F1a. Servidor, só leitura — paralela
- **Arquivos:** `hub/server.mjs`, `hub/lib/state-machine.mjs`, `hub/lib/keeper.mjs`, `hub/tests/parallel.test.mjs`, `hub/tests/family-api.test.mjs` novo.
- **Faz:** campos de 4.2; `computeQueue` ignora principal em qualquer estado; `findFileOverlaps` ignora principal dos dois lados; `keeper` diz só "Agrupa outros cards".
- **Aceite:** principal em revisão fora da fila; principal não segura arquivo de outra família; irmãs continuam se segurando; nenhum caminho absoluto na resposta; `/api/state` com o quadro real do StreamGate cresce no máximo 100 ms, medido.

### F1b. Quadro com famílias — paralela, com objeto de exemplo
- **Arquivos:** `hub/web/trama/familia.js` e `familia.css` novos, `hub/web/components.js`, `hub/web/app.js`, `hub/web/index.html`, `hub/tests/web-familia.test.mjs` novo.
- **Faz:**
  1. `groupBoard(tasks, matched, families)`: troca filhas pelo principal, já com o estado calculado, antes de distribuir nas colunas. Vale nos três modos do quadro e em "todos os projetos".
  2. Cartão do principal conforme D4: faixa por subtarefa, "3 de 8 gravadas", até três marcas de agente, um aviso. Não se arrasta.
  3. Janela central com as subtarefas em cartões pequenos, agrupadas por situação, e os critérios do conjunto. Sem gaveta nem lista como opção.
  4. "Mostrar subtarefas soltas", lembrado por projeto. É também a volta atrás imediata.
- **Provisório até a F4:** clicar numa subtarefa fecha a janela e abre o detalhe atual, com "Voltar a <principal>".
- **Aceite:** CA1, CA2 (contada uma vez), CA3, CA14; filtro que acha só a filha mostra o principal com "dentro: nome"; clique no aviso abre a subtarefa que espera; arquivados seguem listados um a um; título com HTML aparece como texto; sem `families` na resposta, o quadro é o de hoje; classes novas começam com `t-`; 1440 e 390 px, claro e escuro, só teclado.
- **Teste:** `node --test hub/tests/web-familia.test.mjs hub/tests/ui-contract.test.mjs`

### F1c. Comando de reagrupar — paralela
- **Arquivos:** `hub/lib/regroup.mjs` e `hub/tests/regroup.test.mjs` novos, `scripts/hub.mjs`, `hub/lib/store.mjs` (só o método em lote `assignFamily(mainId, ids)`: uma gravação, uma linha de atividade).
- **Detalhe:** seção 6.

### F1d. Planos de família — paralela, @product-manager
- **Arquivos:** `.specs/hub/regroup.json` em cada projeto. O do Hub é público: só códigos e títulos já publicados.
- **Conteúdo:** as famílias da seção 6 do requisito, com problema, prova e ao menos um critério próprio por principal, que prove o conjunto. O cartão desta função entra em "Levar o Trama ao produto".

**Integração da F1:** controle completo, reiniciar o Hub, ensaio nos dois projetos, aplicar, @qa-engineer no navegador.

### F2. Regras e estado gravado — depois da F1
- **Arquivos:** `hub/lib/store.mjs`, `hub/lib/state-machine.mjs`, `hub/lib/tracker.mjs`, `hub/lib/reconcile.mjs`, `hub/server.mjs`, `hub/tests/family-store.test.mjs` novo, `hub/tests/store.test.mjs`, `context/DECISIONS.md`.
- **Faz:**
  1. Recusas de 4.3 em criar, criar em cadeia e editar. A cadeia confere tudo antes de gravar o primeiro arquivo.
  2. `settleFamily(mainId)` substitui `syncParentStatus`: grava o calculado nos dois sentidos. Chamada ao mover, criar, trocar de mãe (a antiga e a nova) e mudar critério do principal. `settleFamilies()` roda em cada leitura do rastreador, para edições à mão.
  3. A gravação interna usa um `Symbol`, como `USER_APPROVAL`: nenhum JSON de fora consegue pedi-la.
  4. `approveTask` num principal exige `IN_REVIEW`, todas gravadas e critérios com prova; grava `COMMITTED`. A rota só aceita da página (`Origin`).
  5. Falha ao gravar o principal vira atividade visível, não silêncio. A mudança da filha permanece.
  6. `reconcile` não propõe nada para principal; `run` e `claim` recusam.
- **Muda de propósito:** o teste de `store.test.mjs` em que a filha depende da mãe passa a esperar `FAMILY_DEPENDENCY`.
- **Aceite:** CA4 a CA7 e CA10; um teste por código de 4.3; aceite sem commit novo (`git log` igual) e sem prova recusado dizendo qual falta; segunda chamada seguida de `settleFamily` não grava nada; edição à mão corrigida na leitura seguinte; `validate-task.mjs` passa no principal em cada estado.
- **Teste:** `node --test hub/tests/family-store.test.mjs hub/tests/store.test.mjs hub/tests/tracker.test.mjs hub/tests/reconcile.test.mjs`

### F3. Arquivar em família — depois da F2; entregar antes de 31/01
- **Arquivos:** `hub/lib/store.mjs`, `hub/tests/family-archive.test.mjs` novo.
- **Faz:**
  1. Limpeza automática: filha de principal aberto não é arquivada nem apagada. A família sai junta quando o principal e todas as filhas terminaram, 7 dias após a **última** mudança em qualquer uma, com o mesmo `expiresAt`.
  2. À mão: arquivar o principal leva todas, numa gravação só. Recusa se alguma tem trava ou está em andamento, revisão ou pronta (`FAMILY_ACTIVE`). Arquivar só uma filha é recusado com o principal aberto (`FAMILY_OPEN`). Desarquivar traz a família.
  3. Ao apagar, filhas primeiro e principal por último: uma interrupção nunca deixa filha órfã.
  4. Cartão de que um aberto depende não é apagado.
  5. Filha já arquivada de principal aberto volta a ter `expiresAt: null`.
- **Aceite:** CA13; família com uma trava fica inteira; interrupção simulada no meio da exclusão se completa na limpeza seguinte; família antiga com filhas arquivadas em datas diferentes sai pela última data.
- **Prazo:** os primeiros cartões gravados do StreamGate são arquivados sozinhos a partir de 01/01 e **apagados a partir de 31/01**. Arquivar não perde nada, porque a conta inclui arquivadas; apagar perde. Se a F3 atrasar, pôr `autoExpireDays: 0` nos dois quadros.

### F4. Janela completa — depois da F2, paralela à F3 e à F5
- **Arquivos:** `hub/web/trama/familia.js`, `familia.css`, `hub/web/components.js`, `hub/web/app.js`, `hub/tests/web-familia.test.mjs`.
- **Faz:** subtarefa na mesma janela, com trilha; `Esc` sobe um nível; `←` `→` entre irmãs; endereço próprio (`?cartao=<id>`); "Aceitar entrega"; criar subtarefa dentro; "Mover para dentro de…" e "Virar principal", com Desfazer.
- **Aceite:** CA8, CA9, CA12, CA15; confirmação toma o lugar da janela, nunca abre por cima; o foco volta ao cartão de origem; Desfazer é recusado se a mãe mudou depois.

### F5. Recusa de cartão solto (D8.4) — depois da F3, paralela à F4
- **Arquivos:** `hub/lib/families.mjs`, `hub/lib/store.mjs`, `hub/lib/keeper.mjs`, `hub/server.mjs`, `scripts/hub.mjs`, `hub/tests/family-door.test.mjs` novo, `hub/tests/server.test.mjs`, `hub/tests/workspaces.test.mjs`.
- **Regra:** pedido sem `Origin`, ou vindo do comando, é de agente, diga o corpo o que disser. Sem mãe e sem `mainReason` (comando: `--why "<motivo>"`): `422 MAIN_REASON_REQUIRED`, com até três principais abertos sugeridos (arquivos em comum, depois etiquetas, depois palavras do título) e o comando pronto para repetir. Em `chain`, `parent` novo exige `mainReason` nele; cadeia sem `parent` é recusada.
- **Onde fica:** linha `- **Why main:** …` em `## Orchestration`, no arquivo do cartão.
- **O que não impede:** agente que escreve o `.md` direto, como `/blueprint` faz. O `keeper` marca esse cartão como `loose_card`, com a família sugerida. Um agente também pode fingir ser a página: a regra evita esquecimento, não má-fé.
- **Aceite:** CA11; a página cria solto sem justificar; rascunho do rastreador, melhoria, GitHub e agenda seguem funcionando; a mensagem traz o comando exato. Até 17 chamadas em dois arquivos de teste precisam de `mainReason` ou mãe.

## 6. Reagrupar os quadros reais

```
node scripts/hub.mjs regroup --file .specs/hub/regroup.json --root <projeto>            # ensaio (padrão)
node scripts/hub.mjs regroup --file … --root <projeto> --apply [--family <chave>]
node scripts/hub.mjs regroup --undo <código> --root <projeto>
```

**Plano:** `{ version, families: [{ key, title, problem, proof, acceptanceCriteria, children }], leaveAlone: [ids] }`.

**O ensaio** não grava nada. Mostra por família quantas entram, a coluna que resulta, quem fica de fora e por quê, e "70 → 13". Falha se houver id inexistente ou repetido, cartão à vista fora do plano, mãe que não pode ser mãe, ou critério vazio.

**Ao aplicar, em ordem:**
1. Recusa se outro Hub vivo acompanha o projeto (`tracker.lock`): dois processos gravando `board.json` perdem mudança. Feche o Hub por um minuto; eventos de agente ficam na fila.
2. Copia `board.json` para `.specs/logs/board-before-regroup-<código>.json`.
3. Por família: cria o principal, liga as filhas numa gravação só, relê e confere.
4. Cartão com trava fica de fora e é listado. Rodar de novo inclui o que faltou, sem repetir principal: ele é achado pela etiqueta `familia-<chave>`.
5. Guarda a mãe anterior de cada cartão em `.specs/logs/regroup-undo.json`.

**Nenhum `.md` existente é tocado ou apagado.** A ligação vive em `board.json`; só nascem arquivos de principal.
**Desfazer** devolve a mãe anterior de quem ainda está no principal criado, e pula quem mudou depois, dizendo quais. O principal criado é arquivado se ficou vazio e ninguém o editou.

**Conta esperada** (o rascunho "trabalho sem card" fica à vista até a D8.5):

| Quadro | Hoje | Principais | Simples | Rascunho | Depois |
|---|---|---|---|---|---|
| StreamGate | 70 | 12 | 0 | 1 | 13 |
| Hub | 19 | 3 | 4 | 1 | 8 |
| Total | 89 | 15 | 4 | 2 | **21** |

`core-10` e `core-11` já têm mãe (`core-01`): o plano troca a mãe dos dois, e os três viram irmãos.

**Aceite da F1c:** em cópia dos dois quadros, ensaio não muda nenhum byte; aplicar mantém o hash de todo `.md` existente; aplicar duas vezes dá o mesmo resultado; aplicar e desfazer devolve o mesmo `parentTaskId` a todos; interrupção entre criar o principal e ligar as filhas se resolve rodando de novo; a atividade cresce duas linhas por família, no máximo.

## 7. O que anda junto

| Leva | Em paralelo | Depende de |
|---|---|---|
| 1 | F0 | nada |
| 2 | F1a, F1b, F1c, F1d | F0 |
| 3 | F2 | F1 integrada e aplicada |
| 4 | F3, F4 | F2 |
| 5 | F5 (a F4 pode seguir) | F3 |

**Com o plano do Trama:** a T2 disputa `server.mjs`, `app.js`, `components.js` e `index.html`; entra entre a F1 e a F4, nunca junto de F1a, F1b, F2 ou F5. A T5a disputa `store.mjs`: depois da F3. A T8 (Quadro) recebe `familia.js` pronto. T4a e T7a não disputam nada.

## 8. Falhas previstas

| Pode dar errado | Defesa |
|---|---|
| Espera escondida dentro do cartão | Aviso no principal já na F1b; faixa "Esperam você" segue por subtarefa; botão de soltar |
| Filha gravada e principal não | A tela usa o cálculo; o rastreador regrava na leitura seguinte |
| Quadro enche de novo antes da F5 | D8 vale como combinado; contar soltos por semana desde a F1 |
| Entre F1 e F2, `syncParentStatus` antigo move o principal só para a frente | Sem efeito na tela, que usa o cálculo; a F2 corrige o arquivo |
| Voltar atrás uma fatia | Reverter o commit; `parentTaskId` já existia, e o código anterior o lê |

**Cada fatia:** testes próprios e @code-reviewer. F1b e F4: @qa-engineer no navegador. F2 e F5: @security-auditor, por mudarem quem pode aceitar e criar.
**Integração:** `node --test hub/tests/*.test.mjs`, `node scripts/validate-harness.mjs`, `node evals/scripts/selftest.mjs`.

## 9. Propostas para o harness (o dono aprova; nada foi mudado)

O texto sempre carregado está em 35.924 de 36.000 bytes: sobram 76. P1 e P2 somam cerca de 30.

- **P1.** `10-orchestration.md`, "Hub-first": trocar `create/chain via` por `chain under one main card via`.
- **P2.** `80-prompt-amplifier.md`, "Materialize cards": depois de `POST /api/tasks/chain`, acrescentar `with parent`.
- **P3.** Modelo de tarefa, `/blueprint` e `/bugfix`: preencher `Parent` ou `Why main`, e procurar o principal aberto antes de criar. Fecha a porta que a F5 não alcança.
- **P4.** `scripts/validate-task.mjs`: aviso, não erro, para cartão sem `Parent` nem `Why main`. Vale em todo projeto instalado.

P1 a P3 pedem `sync-adapters` e o validador. Aplicar junto com a F5: antes, os comandos citados não existem.

## 10. A conferir na construção

- Custo de `listLive` dentro de `/api/state` (limite na F1a). Se passar, buscar os agentes de `/api/live`, que a tela já consulta.
- Critérios próprios dos 15 principais: TBD, escritos na F1d.
