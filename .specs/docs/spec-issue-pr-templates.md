# Spec — Templates de Issue e PR do Harness Hub

Status: proposta · Autor: @product-manager · Fontes lidas: `40-quality-gates.md`, `50-git.md` (item 9), `60-security.md`, `70-testing.md`, `.claude/templates/task.md`, `.specs/docs/hub-redesign/v2/nova-tarefa-issue-pr.png`, `hub/lib/reconcile.mjs`, `hub/tests/reconcile.test.mjs`.

## 1. Racional (curto)

- **Problema:** hoje o modal gera um corpo de 5 campos (Problema, Critérios, Fora de escopo, Abordagem, Prova). Funciona para Feature, mas Bug, Spike e Docs precisam de outras perguntas. Sem elas, o card nasce vago (exemplo real: o card "reconciliar quadro com o git" nasceu com Problema de uma linha, `Files` errado e Approach genérico).
- **Princípio 1 — um leitor, zero perguntas:** a issue é escrita para um engenheiro sênior que não participou da conversa. Cada seção responde uma pergunta que ele faria.
- **Princípio 2 — o tipo muda as perguntas, não o formato:** mesma ordem macro (contexto → comportamento esperado → limites → prova → risco) em todos os tipos; o que varia são as seções do meio.
- **Princípio 3 — critério de aceite é o contrato:** observável, um comportamento por item, sem palavras de implementação. Vira a lista de ACs do task file e recebe evidência depois.
- **Princípio 4 — risco é pergunta obrigatória, resposta pode ser "nenhuma":** força o autor a olhar a lista de superfícies sensíveis (60-security) antes de o card sair de Planejado.
- **Princípio 5 — renderizável por dados:** o formulário e o preview saem do JSON do §8; nada hardcoded no front.
- **Idioma:** rótulos e orientações em pt-BR; identificadores técnicos (rotas, arquivos, status, labels) em inglês.
- **Regra de escrita:** comentários `<!-- -->` são orientação de uma linha e não renderizam no GitHub. Seção opcional vazia é omitida do corpo gerado; seção obrigatória vazia bloqueia "Criar no Planejado".

### 1.1 Corpo gerado (todos os tipos)

```
# <Título>                      ← campo Título (convenção: verbo no infinitivo + objeto; sem prefixo de tipo)
<seções do tipo, na ordem do §3>
---
Tipo: <Feature|Bug|Spike|Docs> · Prioridade <P0-P3> · Tier <T1|T2|T3|Hotfix|Prototype> · Agente <@agent> · Ambiente <work|company|personal>
Labels: a, b · Depende de: task-x, task-y · Task file: .specs/tasks/task-<slug>.md
```

O rodapé de metadados é o mesmo texto do preview do Figma ("Prioridade P0 · T2 · @developer"), ampliado com labels, dependências e link do task file.

## 2. Mapa campo do Hub → task file → issue GitHub

| Seção (id) | Campo do Hub | Seção no task file | Seção no corpo da issue |
|---|---|---|---|
| `problem` | Problema | `## Problem` | `## Problema` |
| `impact`, `evidence`, `repro`, `expected_actual`, `runtime`, `suspected_area` (Bug) | **novos** (ver §7) | subtítulos `###` dentro de `## Problem` (proposta; formato final = @tech-lead) | seções homônimas |
| `question`, `timebox`, `method` (Spike) | **novos** | `## Problem` (pergunta) · `## Approach` (método) · `Timebox` em `## Orchestration` | idem |
| `audience`, `sources` (Docs) | **novos** | `## Problem` · `## Approach` | idem |
| `acceptance` | Critérios de aceite (linhas `- [ ]`) | `## Acceptance criteria` (cada linha ganha ` — evidence: `) | `## Critérios de aceite` |
| `out_of_scope` | Fora de escopo | `## Out of scope` | `## Fora de escopo` |
| `approach` | Abordagem | `## Approach` | `## Abordagem` |
| `proof` | Prova (oráculo externo) | `## Proof` | `## Prova` |
| `risks` | **novo** (Riscos e superfícies sensíveis) | `## Security notes` | `## Riscos e superfícies sensíveis` |
| `context` | **novo** (Contexto e links) | `## Source` | `## Contexto` |
| Prioridade, Tier, Agente, Ambiente, Labels, Depende de | metadados | `## Orchestration` (+ tier no cabeçalho/labels) | rodapé §1.1 |

Regra de conversão: o texto de `acceptance` é a fonte única; o Hub não reescreve. `Test scope`, `Files`, `Decisions taken`, `Needs from user` e `Log` pertencem ao task file e são preenchidos por `/blueprint` e `/build`, não pelo modal.

## 3. Templates de issue

Convenções: `[OBRIGATÓRIA]` bloqueia a criação se vazia; `[opcional]` é omitida se vazia. A ordem abaixo é a ordem do corpo.

### 3.1 Feature

```markdown
# <Verbo + objeto: o que passa a existir>

## Problema                                        [OBRIGATÓRIA]
<!-- Quem tem o problema, o que acontece hoje, por que importa, qual o impacto e a evidência (card, log, caso real). 2-5 frases. Sem solução. -->

## Critérios de aceite                             [OBRIGATÓRIA]
<!-- Um comportamento observável por linha: Dado <estado>, quando <ação>, então <resultado verificável>. Sem nome de arquivo, função ou biblioteca. -->
- [ ] Dado ..., quando ..., então ...
- [ ] ...

## Fora de escopo                                  [OBRIGATÓRIA]
<!-- O que alguém poderia assumir que entra e NÃO entra. Mínimo 1 item; "nada relevante" não vale. -->

## Abordagem                                       [opcional]
<!-- Como pretende resolver e por quê; alternativas descartadas. Vazio = o agente propõe em /blueprint. -->

## Prova (oráculo externo)                         [OBRIGATÓRIA]
<!-- O que prova o resultado além de nós: comando de teste, CI, validador, resposta real, aceite do usuário. Comando exato. -->

## Riscos e superfícies sensíveis                  [OBRIGATÓRIA — pode ser "nenhuma"]
<!-- Marque as que se aplicam (ver §6). Para cada marcada: o que pode dar errado e a mitigação pretendida. -->

## Contexto                                        [opcional]
<!-- Links: doc em .specs/docs/, issue relacionada, decisão (ADR), tela do Figma. -->
```

Quality bar:

| Seção | Boa | Fraca |
|---|---|---|
| Problema | Nomeia o ator ("o dev que usa o Hub"), o sintoma observado, o custo ("precisa mover N cards à mão") e uma evidência verificável | "Cards ficam errados." / "Melhorar X" / contém a solução |
| Critérios | 3-8 itens; cada um falsificável por teste ou passo manual; cobrem caminho feliz, erro/vazio e limite; um comportamento por item | "Funciona bem", "rápido", itens compostos com "e", cita função/arquivo |
| Fora de escopo | Itens tentadores e concretos ("não auto-aplica") | "Alterações fora dos arquivos listados" (genérico) |
| Abordagem | Decisão + alternativa descartada + motivo | Repete o título; "implementar conforme necessário" |
| Prova | Comando exato e o que significa passar; ao menos um oráculo que não é o autor | "Testar", "revisar" |
| Riscos | Superfície nomeada + impacto + mitigação, ou "nenhuma — não toca auth, I/O, input externo" | Vazio; "sem riscos" sem justificativa |

### 3.2 Bug

```markdown
# <Sintoma em uma frase: "X faz Y em vez de Z">

## Problema e impacto                              [OBRIGATÓRIA]
<!-- Quem é afetado, com que frequência, o que perde (dado, tempo, bloqueio). Gravidade: P0 = perda de dado/produção parada. -->

## Passos para reproduzir                          [OBRIGATÓRIA]
<!-- Numerados, a partir de um estado conhecido, determinísticos. Quem lê reproduz em < 5 min. Se intermitente: frequência observada. -->
1. ...

## Esperado × Atual                                [OBRIGATÓRIA]
<!-- Duas linhas: "Esperado: ..." e "Atual: ..." com a mensagem/saída exata. -->

## Ambiente                                        [OBRIGATÓRIA]
<!-- SO, versão do Node/navegador, commit (git rev-parse --short HEAD), projeto ativo, ambiente work|company|personal. -->

## Evidência                                       [OBRIGATÓRIA]
<!-- Log, stack trace (sem segredos/PII), print, saída do comando. Colar o texto, não "ver conversa". -->

## Área suspeita                                   [opcional]
<!-- Arquivo/função/commit sob suspeita e por quê. Hipótese, não afirmação. -->

## Critérios de aceite                             [OBRIGATÓRIA]
<!-- Mínimo: (1) os passos de reprodução não produzem mais o Atual; (2) existe teste de regressão que falhava antes do fix (70-testing, item 4); (3) casos vizinhos que não podem quebrar. -->
- [ ] Dado ..., quando ..., então ...

## Fora de escopo                                  [opcional]
<!-- Refatorações e bugs vizinhos que NÃO entram neste fix. -->

## Prova (oráculo externo)                         [OBRIGATÓRIA]
<!-- O teste de regressão (nome/arquivo esperado) e o comando; para UI, o passo manual com resultado esperado. -->

## Riscos e superfícies sensíveis                  [opcional — OBRIGATÓRIA se a Área suspeita toca §6]
<!-- Mesma checklist do §6. -->
```

Quality bar:

| Seção | Boa | Fraca |
|---|---|---|
| Impacto | Quem + frequência + custo | "Quebrado" |
| Passos | Estado inicial explícito, comandos/cliques exatos, resultado em cada passo crítico | "Abrir o Hub e ver o erro" |
| Esperado × Atual | Texto literal de ambos; diferença clara | Só "não funciona" |
| Ambiente | Commit + versões + projeto | Vazio ou "minha máquina" |
| Evidência | Texto colado, redigido (sem PII) | Print sem texto; "ver chat" |
| Critérios | Inclui regressão e vizinhança | Só "bug corrigido" |

### 3.3 Spike

```markdown
# <Pergunta curta: "Dá para X com Y?">

## Pergunta                                        [OBRIGATÓRIA]
<!-- Uma pergunta fechada que a decisão depende de responder. Se tem "e", são dois spikes. -->

## Por que agora                                   [OBRIGATÓRIA]
<!-- Qual decisão fica bloqueada e o custo de decidir no escuro. -->

## Timebox                                         [OBRIGATÓRIA]
<!-- Limite duro (ex.: 2 h ou 1 sessão). Ao estourar: parar e reportar o que se sabe, não estender. -->

## Método e fontes                                 [opcional]
<!-- Onde olhar primeiro (código, docs da versão instalada, dados reais), o que será experimentado. -->

## Saída esperada (critérios de aceite)            [OBRIGATÓRIA]
<!-- O spike termina em decisão, não em código. Exemplos: "doc .specs/docs/research-<slug>.md com recomendação + 2 alternativas + evidência"; "ADR proposto". -->
- [ ] Existe `.specs/docs/<tipo>-<slug>.md` com resposta à Pergunta (sim/não/depende de quê)
- [ ] A recomendação cita a evidência (comando, link, medição)

## Fora de escopo                                  [OBRIGATÓRIA]
<!-- Normalmente: "código de produção", "implementar a opção escolhida". -->

## Prova (oráculo externo)                         [opcional]
<!-- Experimento reprodutível, benchmark ou doc oficial que sustenta a conclusão. -->
```

Quality bar:

| Seção | Boa | Fraca |
|---|---|---|
| Pergunta | Fechada, respondível em sim/não/qual | "Investigar X" |
| Timebox | Número + regra de parada | "Rápido" |
| Saída | Artefato nomeado + formato da decisão | "Entender melhor" |
| Fora de escopo | Declara que não é implementação | Ausente (spike vira feature) |

### 3.4 Docs

```markdown
# <Documentar/atualizar X>

## Problema                                        [OBRIGATÓRIA]
<!-- Qual lacuna ou erro na doc, quem tropeça nela e onde (arquivo/trecho). Evidência: pergunta repetida, passo que falha. -->

## Leitor e objetivo                               [OBRIGATÓRIA]
<!-- Quem lê (dev novo, agente, usuário final) e o que deve conseguir fazer depois de ler. -->

## Critérios de aceite                             [OBRIGATÓRIA]
<!-- Verificáveis: "um leitor novo executa os passos e chega a Y"; "todo comando citado roda"; "links resolvem". -->
- [ ] Dado ..., quando ..., então ...

## Fontes de verdade                               [OBRIGATÓRIA]
<!-- Código, rule ou saída de comando de onde o texto é derivado. Doc não inventa fato. -->

## Fora de escopo                                  [OBRIGATÓRIA]
<!-- Outras docs e mudanças de código que NÃO entram. -->

## Prova (oráculo externo)                         [OBRIGATÓRIA]
<!-- Ex.: `node scripts/validate-harness.mjs` verde; comandos do texto executados; revisão de um leitor fora do autor. -->

## Riscos e superfícies sensíveis                  [opcional]
<!-- Só se a doc expõe segredo, caminho interno ou dado real (60-security 1 e 12). -->
```

Quality bar: Problema aponta arquivo e trecho; Leitor define um verbo de ação ("instalar o harness em 5 min"); Fontes citam `path` ou comando; fraco = "melhorar a documentação".

## 4. Definition of Ready (card sai de Planejado)

Um card só vai de Planejado para Em andamento quando, no mínimo:

- [ ] Título no formato verbo + objeto; tipo escolhido.
- [ ] Todas as seções `[OBRIGATÓRIA]` do tipo preenchidas (o Hub bloqueia o resto).
- [ ] Cada critério de aceite é falsificável e sem palavra de implementação (revisão do Maestro/@product-manager).
- [ ] Fora de escopo tem ao menos um item concreto.
- [ ] Prova nomeia um oráculo externo executável (40-quality-gates, "What can prove it besides us").
- [ ] Riscos respondidos (lista do §6 marcada ou "nenhuma").
- [ ] Prioridade, tier e agente definidos; dependências existem e não estão circulares.
- [ ] Feature T2+ e Bug: `Files` e `Test scope` preenchidos por `/blueprint` (o modal não os pede).
- [ ] Dúvida que muda o produto final aparece em `Needs from user`, não em suposição silenciosa.

## 5. Parâmetros de metadados

| Tipo | Tier padrão | Prioridade padrão | Observação |
|---|---|---|---|
| Feature | T2 (T3 se multi-módulo) | P2 | — |
| Bug | T2 (Hotfix se produção/perda de dado/segurança) | P1 | Regressão é obrigatória |
| Spike | Prototype | P2 | Saída = documento |
| Docs | T1 ou T2 | P3 | — |

Valores padrão são sugestão inicial do formulário, editáveis. (Assunção do PM; confirmar no uso.)

## 6. Prompt de risco (superfícies sensíveis, de 10-orchestration e 60-security)

Marcar o que o card toca; cada marcação exige uma linha "o que pode dar errado / mitigação":

- [ ] Autenticação, sessão, token ou permissão
- [ ] Pagamento
- [ ] Dado pessoal, bancário ou real de cliente (LGPD / LC 105 / CMN 4.893)
- [ ] Leitura/escrita de arquivo ou caminho vindo do usuário
- [ ] Entrada externa chegando a query, shell ou HTML (inclui execução de `git` ou comandos)
- [ ] Segredos, chaves ou variáveis de ambiente
- [ ] Upload, webhook ou integração externa (inclui GitHub)
- [ ] SQL analítico, modelo de ML/BI, configuração de MCP
- [ ] Ação irreversível ou externa (push, PR, deploy, apagar) — Level C
- [ ] Nenhuma das anteriores (justifique em uma frase)

Marcou qualquer item: o task file recebe `## Security notes`, e o `/audit` aciona `@security-auditor`.

## 7. Template de PR (um só)

Origem: 50-git item 9 (problema, abordagem, evidência, riscos, como verificar à mão, link do task file) e Definition of Done de 40-quality-gates.

**Regra de publicação (50-git itens 1 e 7; 30-autonomy Level C):** criar PR, push e criar issue no GitHub são ações externas e irreversíveis. O Hub só chama o GitHub depois de um passo de confirmação que exibe o corpo final exato (título, corpo renderizado, repo e branch de destino, issue vinculada) e exige clique explícito. A criação passa por `@committer`. Sem confirmação, nada sai da máquina; o botão "Criar no Planejado" nunca chama o GitHub. Se o GitHub não estiver conectado, o corpo é só copiável.

```markdown
## Resumo e problema                               [OBRIGATÓRIA]
<!-- O que muda e por quê, em 2-4 frases, para quem não viu a issue. Cole o problema da issue, não só o link. -->

## Abordagem                                       [OBRIGATÓRIA]
<!-- Decisões tomadas e o motivo; alternativas descartadas. Cite desvios da issue/task file. -->

## Evidência                                       [OBRIGATÓRIA]
<!-- Comando → resultado, um por linha. Colar saída resumida (ex.: "14 pass, 0 fail"). Screenshots para UI (caminho em .specs/logs/). O que NÃO foi verificado, explícito. -->
| Comando / passo | Resultado |
|---|---|

## Como verificar à mão                            [OBRIGATÓRIA]
<!-- Passos exatos, numerados, com o resultado esperado em cada um. Alguém de fora executa sem perguntar. -->
1. ...

## Riscos e rollback                               [OBRIGATÓRIA]
<!-- O que pode quebrar, quem é afetado, como desfazer (revert do commit, desfazer no Hub, migração reversa). -->

## Escopo — o que NÃO mudou                        [OBRIGATÓRIA]
<!-- Arquivos, contratos e comportamentos que o revisor pode assumir intactos. -->

## Checklist de pronto (40-quality-gates)          [OBRIGATÓRIA]
- [ ] Cada critério de aceite tem evidência registrada no task file
- [ ] Typecheck/lint/build passam (comandos do projeto)
- [ ] Testes do escopo passam; comportamento novo classificado YES tem teste
- [ ] `@code-reviewer` sem BLOCKER/MAJOR abertos
- [ ] `@security-auditor` passou (se tocou superfície sensível)
- [ ] UI gate passou (se há interface)
- [ ] Diff só contém o que a tarefa pede (sem debug, código comentado, TODO sem dono)
- [ ] Docs de contexto atualizados (se mudou estrutura)

## Vínculos                                        [OBRIGATÓRIA]
<!-- `Closes #n` (quando houver issue) · Task file: `.specs/tasks/task-<slug>.md` · Commit: `<hash>` -->

## Notas para o revisor                            [OBRIGATÓRIA]
<!-- Por onde começar a ler (arquivo:linha), o que é mecânico (pode pular), o que merece atenção, dúvidas abertas. -->
```

Quality bar:

| Seção | Boa | Fraca |
|---|---|---|
| Resumo | Autossuficiente; revisor entende sem abrir a issue | "Ver issue" |
| Abordagem | Decisão + alternativa descartada + motivo | Lista de arquivos alterados |
| Evidência | Comando exato e saída; limites do que não foi rodado | "Testado localmente" |
| Como verificar | Passos numerados com resultado esperado; funciona em checkout limpo | "Rodar o app" |
| Riscos e rollback | Cenário concreto + passo de reversão | "Baixo risco" |
| Escopo | Lista do que não mudou | Ausente |
| Notas | `arquivo:linha` de entrada + o que pular | Vazio |

Mapa PR: Resumo ← `problem`; Abordagem ← `approach` + `## Decisions taken`; Evidência ← evidências dos ACs + `## Proof`; Riscos ← `risks`/`## Security notes`; Escopo ← `out_of_scope`; Vínculos ← issue criada + task file + hash do commit. O corpo do PR é gerado no passo "Abrir PR (draft)"; PR nasce sempre draft.

## 8. Exemplos trabalhados (caso real: reconciliar quadro com o git)

Verificado em `hub/lib/reconcile.mjs`, `hub/server.mjs:675-702`, `hub/tests/reconcile.test.mjs` (14 casos `it`, contados por leitura; a execução da suíte NÃO foi rodada por mim, ver Evidência). Número da issue, hash do commit e resultado de execução ficam `TBD`.

### 8.1 Issue (Feature)

````markdown
# Reconciliar o quadro do Hub com o histórico do git

## Problema
O dev que orquestra agentes pelo Hub termina o trabalho e faz commits, mas os cards continuam em Planejado (status `PLANNING`), porque nada compara o git com o quadro. O quadro deixa de refletir a realidade e o dev precisa descobrir e mover cada card à mão, sem registro de qual commit justifica a mudança.
Evidência: o card "Filtrar concluídas da bandeja…" aparece nos commits recentes (`7a37ea5 feat(hub): Filtrar concluídas…`) enquanto o task file correspondente aparece modificado no working tree; outros cards do quadro estão em Planejado com commits existentes (quantidade exata: TBD, medir com `GET /api/reconcile`).

## Critérios de aceite
- [ ] Dado um repositório git com commits e cards abertos (PLANNING, IN_PROGRESS, IN_REVIEW, READY_TO_COMMIT), quando o Hub detecta divergência, então cada card com commit correspondente aparece com um movimento proposto, os hashes dos commits e a confiança (alta, média ou baixa).
- [ ] Dado um commit que cita o id do card ou cujo assunto corresponde ao título, então a confiança é alta e o destino proposto é COMMITTED.
- [ ] Dado apenas sobreposição de arquivos do card com o commit, então a confiança é baixa e o destino proposto é no máximo IN_PROGRESS.
- [ ] Dado um card sem commit correspondente, então ele não recebe proposta.
- [ ] Dado que o usuário escolhe cards e confirma, quando aplica, então só os cards escolhidos se movem, sempre por transições legais da máquina de estados, e cada um recebe uma linha no Log com os hashes.
- [ ] Dado um card movido com confiança alta ou média, então os critérios de aceite sem evidência recebem "commit <hash>" como evidência, sem serem marcados como concluídos.
- [ ] Dado um token de desfazer válido, quando o usuário desfaz, então status, evidência escrita e raia do quadro voltam ao estado anterior, inclusive após reiniciar o servidor.
- [ ] Dado um card cujo status mudou depois de aplicar, quando o usuário desfaz, então esse card é ignorado com motivo e nada é sobrescrito.
- [ ] Dado uma pasta que não é a raiz de um repositório git (ou sem commits), então a detecção retorna vazio sem erro.
- [ ] Dado assunto de commit ou id com metacaracteres de shell, então nada é executado.

## Fora de escopo
- Aplicar movimentos automaticamente, sem escolha e confirmação do usuário.
- Marcar critérios de aceite como concluídos (só registra evidência).
- Rodar testes ou chamar a rede para decidir a confiança.
- Mover cards já arquivados ou fora dos 4 status abertos.
- Interface visual do painel "Reconciliar com git" (card separado: `task-hub-implementar-visual-novo-shell-quadro-detalhe-navegador`).

## Abordagem
Módulo de backend sem dependências que lê até 200 commits (`git log` com argumentos em array, timeout de 15 s) e casa cada card por id, título, arquivos, escopo e labels. A proposta é recalculada no servidor a cada aplicação; o cliente só envia ids (nunca confiamos em destino ou evidência vindos dele). Movimentos passam por `store.moveTask`. O undo guarda um registro em `.specs/logs/reconcile-undo.json` (últimos 20), para sobreviver a reinício.
Alternativa descartada: auto-aplicar ao detectar, rejeitada porque um falso positivo moveria cards sem o dev notar.

## Prova (oráculo externo)
`node --test hub/tests/reconcile.test.mjs` em repositórios git temporários (detecção, apply, undo, injeção, rotas HTTP). Resultado atual: TBD (não executado na redação deste exemplo).

## Riscos e superfícies sensíveis
- [x] Entrada externa chegando a shell: assuntos de commit e ids chegam ao módulo que executa `git`. Mitigação: `execFile` com array de argumentos, sem shell; id validado por `TASK_ID_RE`; teste "(f) metacaracteres nunca executam".
- [x] Leitura/escrita de arquivo: lê o repositório do projeto ativo e escreve `.specs/logs/reconcile-undo.json` e o Log dos task files. Mitigação: caminho fixo sob a raiz do store; escrita atômica do task file.
- [ ] Sem auth, pagamento, PII, segredos ou chamada externa. Nenhuma ação de rede ou push.

## Contexto
Rotas: `GET /api/reconcile`, `POST /api/reconcile/apply` (`taskIds`, de 1 a 100), `POST /api/reconcile/undo` (`undoToken`). Task file: `.specs/tasks/task-hub-reconciliar-quadro-com-o-git.md`. Depende de: `task-hub-redesign-todas-as-telas-e-fluxos-no-figma`.

---
Tipo: Feature · Prioridade P1 · Tier T2 · Agente @developer · Ambiente company
Labels: hub, reconcile · Depende de: task-hub-redesign-todas-as-telas-e-fluxos-no-figma · Task file: .specs/tasks/task-hub-reconciliar-quadro-com-o-git.md
````

Nota de calibração: o card real no quadro tem Problema de 1 linha, 2 ACs genéricos, `Files` = `hub/lib/store.mjs` ("a refinar") e Approach genérico. O exemplo acima é o nível esperado; o `Files` real da entrega são `hub/lib/reconcile.mjs`, `hub/server.mjs`, `hub/web/api.js`, `hub/tests/reconcile.test.mjs`.

### 8.2 PR

````markdown
## Resumo e problema
O quadro do Hub não refletia os commits: cards ficavam em Planejado mesmo com trabalho commitado. Este PR adiciona a detecção de divergência entre git e cards, a aplicação explícita dos movimentos propostos e o desfazer. Closes #TBD.

## Abordagem
- Novo módulo `hub/lib/reconcile.mjs` (sem dependências). Confiança por sinais: id ou título no commit → alta (COMMITTED); arquivos + escopo → média (IN_REVIEW); só arquivos ou palavra-chave → baixa (IN_PROGRESS); dois labels distintos sobem baixa para média.
- Aplicar recalcula as propostas no servidor e usa só os ids do cliente; os movimentos passam por `store.moveTask` (transições legais, passo a passo, dependências ignoradas só neste fluxo).
- Evidência de AC gravada como "commit <hash>" sem marcar o AC como feito (marcar é decisão de quem prova).
- Undo persistido em `.specs/logs/reconcile-undo.json` (20 últimos), restaura status, evidência e raia.
- Descartado: auto-aplicar na detecção (falso positivo moveria cards em silêncio); tabela de commit↔card no store (duplica o git, que já é a fonte).
- Desvio do card: `Files` previsto era `hub/lib/store.mjs`; o trabalho ficou em `reconcile.mjs`, `server.mjs` e `api.js`.

## Evidência
| Comando / passo | Resultado |
|---|---|
| `node --test hub/tests/reconcile.test.mjs` | TBD (14 casos existem; execução a registrar pelo `@guardian`/`/build`) |
| `node --test hub/tests/*.test.mjs` (gate hub) | TBD |
| `node scripts/validate-harness.mjs` | TBD |
| `node evals/scripts/selftest.mjs` | TBD |
| Revisão `@code-reviewer` / `@security-auditor` (executa git, escreve arquivos) | TBD |

Não verificado: interface do painel (fora deste PR).

## Como verificar à mão
1. Inicie o Hub no projeto (`http://127.0.0.1:7331`) com um card em Planejado cujo título casa com o assunto de um commit existente.
2. Chame `GET /api/reconcile`. Esperado: o card em `proposals` com `confidence: "high"`, `toStatus: "COMMITTED"` e o hash do commit.
3. Chame `POST /api/reconcile/apply` com `{"taskIds":["<id>"]}`. Esperado: `applied` com o card, um `undoToken` e uma nova linha `reconcile — reconciliado com git: <hash>` no `## Log` do task file.
4. Chame `POST /api/reconcile/undo` com `{"undoToken":"<token>"}`. Esperado: `restored` com o card e o status de volta a `PLANNING`.
5. Envie `{"taskIds":"x"}` ao apply. Esperado: erro 400 `INVALID_TASK_IDS`.

## Riscos e rollback
- Falso positivo de casamento move um card para um status errado. Mitigação: nada é aplicado sem escolha explícita; cada movimento é logado e desfazível pelo token.
- Registro de undo corrompido ou perdido: o desfazer responde 404 e nada é alterado; o reverso manual é mover o card no quadro.
- Execução de `git`: só com array de argumentos, timeout de 15 s, buffer limitado.
- Rollback do código: `git revert <commit>`; o arquivo `.specs/logs/reconcile-undo.json` é ignorado pelo git e pode ser apagado.

## Escopo — o que NÃO mudou
- Máquina de estados e `store.mjs` (usados, não alterados). TBD: confirmar com `git diff --stat`.
- Nenhuma chamada de rede, nenhum push; nenhuma mudança na interface do quadro.
- Contrato das demais rotas `/api/tasks`.

## Checklist de pronto (40-quality-gates)
- [ ] Cada critério de aceite tem evidência registrada no task file
- [ ] Typecheck/lint/build passam (comandos do projeto)
- [ ] Testes do escopo passam; comportamento novo classificado YES tem teste
- [ ] `@code-reviewer` sem BLOCKER/MAJOR abertos
- [ ] `@security-auditor` passou (se tocou superfície sensível) — aplica: execução de git e escrita de arquivo
- [ ] UI gate passou (se há interface) — n/a neste PR
- [ ] Diff só contém o que a tarefa pede
- [ ] Docs de contexto atualizados (`context/API.md`: 3 rotas novas — TBD)

## Vínculos
Closes #TBD · Task file: `.specs/tasks/task-hub-reconciliar-quadro-com-o-git.md` · Commit: `TBD`

## Notas para o revisor
Comece por `hub/lib/reconcile.mjs`: `matchCommit` (regras de confiança), `planPath` (transições legais) e `applyReconciliation` (o que o cliente controla: só os ids). Rotas em `hub/server.mjs:675-702`; chamadas do front em `hub/web/api.js`. Pode pular o boilerplate de leitura do git (`readCommits`). Dúvida aberta: o limite de 200 commits cobre repositórios com histórico longo e cards antigos?
````

## 9. Implicações para a UI do Hub (vs. Figma atual)

1. **Formulário dirigido por tipo:** as abas Feature | Bug | Spike | Docs trocam o conjunto de campos (JSON do §10). Hoje o Figma mostra sempre os 5 campos de Feature.
2. **Campos novos:** Bug → Impacto (junto do Problema), Passos para reproduzir, Esperado × Atual, Ambiente de execução (nome distinto do metadado "Ambiente" work/company/personal; sugerir "Ambiente (execução)"), Evidência, Área suspeita. Spike → Pergunta, Por que agora, Timebox, Método e fontes. Docs → Leitor e objetivo, Fontes de verdade. Todos → Riscos e superfícies sensíveis (checklist §6 + justificativa) e Contexto.
3. **Obrigatório visível:** marcador de obrigatória por campo, validação inline e botão "Criar no Planejado" desabilitado até a Definition of Ready mínima (§4); contador de critérios.
4. **Critérios de aceite:** editor de lista (uma linha = um `- [ ]`), com placeholder Dado/Quando/Então, e aviso leve para palavras de implementação e itens compostos (heurística, não bloqueio).
5. **Preview:** gerado dos mesmos dados do JSON; mostrar comentários de orientação apenas no formulário, não no preview; rodapé de metadados do §1.1 (incluindo labels, depende de e task file).
6. **Passo de confirmação de publicação (novo):** tela com título, corpo final renderizado, repo/branch de destino e `Closes #n`; botões Voltar / Confirmar. Sem isso, nenhum toggle chama o GitHub. Os toggles hoje desabilitados continuam assim até esse passo existir.
7. **PR:** gerado a partir do task file (evidências dos ACs, Proof, Decisions), editável antes da confirmação; nasce draft.
8. **Persistência:** campos novos precisam de lugar no task file (proposta: subtítulos `###` em `## Problem`/`## Approach`; formato final decidido por @tech-lead).
9. **Padrões por tipo** de tier/prioridade (§5), aplicados ao trocar de aba sem sobrescrever o que o usuário já editou.

NEEDS: @tech-lead decide o armazenamento dos campos novos no task file e o parser (`validate-task.mjs` pode precisar aceitar os subtítulos).

## 10. Esquema legível por máquina

`required: true` bloqueia a criação. `hubField` com prefixo `new:` = campo ainda inexistente. `target` é "issue" para todas as seções (o PR tem o seu bloco). Atenção: `{{...}}` não é usado; placeholders são texto puro.

```json
{
  "version": 1,
  "language": "pt-BR",
  "footer": "Tipo: {type} · Prioridade {priority} · Tier {tier} · Agente {agent} · Ambiente {environment}\nLabels: {labels} · Depende de: {dependsOn} · Task file: {taskFile}",
  "riskChecklist": [
    {"id": "auth", "label": "Autenticação, sessão, token ou permissão"},
    {"id": "payments", "label": "Pagamento"},
    {"id": "pii", "label": "Dado pessoal, bancário ou real de cliente (LGPD / LC 105 / CMN 4.893)"},
    {"id": "file_io", "label": "Leitura/escrita de arquivo ou caminho vindo do usuário"},
    {"id": "injection", "label": "Entrada externa chegando a query, shell ou HTML (inclui execução de git/comandos)"},
    {"id": "secrets", "label": "Segredos, chaves ou variáveis de ambiente"},
    {"id": "external", "label": "Upload, webhook ou integração externa (inclui GitHub)"},
    {"id": "analytics_mcp", "label": "SQL analítico, modelo de ML/BI, configuração de MCP"},
    {"id": "irreversible", "label": "Ação irreversível ou externa (push, PR, deploy, apagar) — Level C"},
    {"id": "none", "label": "Nenhuma das anteriores (justifique em uma frase)"}
  ],
  "types": {
    "feature": {
      "label": "Feature",
      "defaults": {"tier": "T2", "priority": "P2"},
      "sections": [
        {"id": "problem", "label": "Problema", "hubField": "problem", "required": true, "kind": "text", "placeholder": "Quem tem o problema, o que acontece hoje, por que importa, impacto e evidência.", "guidance": "Quem, o quê, por quê, impacto e evidência. 2-5 frases. Sem solução."},
        {"id": "acceptance", "label": "Critérios de aceite", "hubField": "acceptance", "required": true, "kind": "checklist", "placeholder": "- [ ] Dado ..., quando ..., então ...", "guidance": "Um comportamento observável por linha, Dado/Quando/Então. Sem nome de arquivo, função ou biblioteca."},
        {"id": "out_of_scope", "label": "Fora de escopo", "hubField": "outOfScope", "required": true, "kind": "list", "placeholder": "O que alguém poderia assumir que entra e NÃO entra.", "guidance": "Mínimo 1 item concreto."},
        {"id": "approach", "label": "Abordagem", "hubField": "approach", "required": false, "kind": "text", "placeholder": "Como pretende resolver (opcional — o agente propõe se vazio).", "guidance": "Decisão, motivo e alternativa descartada."},
        {"id": "proof", "label": "Prova (oráculo externo)", "hubField": "proof", "required": true, "kind": "text", "placeholder": "Comando exato, CI ou critério de aceite do usuário.", "guidance": "O que prova o resultado além de nós; comando exato e o que significa passar."},
        {"id": "risks", "label": "Riscos e superfícies sensíveis", "hubField": "new:risks", "required": true, "kind": "risk", "placeholder": "Marque as superfícies tocadas e a mitigação, ou 'nenhuma'.", "guidance": "Obrigatório responder; 'nenhuma' é válido com justificativa."},
        {"id": "context", "label": "Contexto", "hubField": "new:context", "required": false, "kind": "text", "placeholder": "Links: docs, issues, ADR, Figma.", "guidance": "Links relevantes."}
      ]
    },
    "bug": {
      "label": "Bug",
      "defaults": {"tier": "T2", "priority": "P1"},
      "sections": [
        {"id": "problem", "label": "Problema e impacto", "hubField": "problem", "required": true, "kind": "text", "placeholder": "Quem é afetado, com que frequência e o que perde.", "guidance": "Quem, frequência, custo. P0 = perda de dado ou produção parada."},
        {"id": "repro", "label": "Passos para reproduzir", "hubField": "new:repro", "required": true, "kind": "numbered", "placeholder": "1. Parta de ...\n2. Faça ...\n3. Observe ...", "guidance": "Numerados, a partir de estado conhecido, reproduzíveis em menos de 5 min."},
        {"id": "expected_actual", "label": "Esperado × Atual", "hubField": "new:expected_actual", "required": true, "kind": "text", "placeholder": "Esperado: ...\nAtual: ...", "guidance": "Texto literal de ambos."},
        {"id": "runtime", "label": "Ambiente (execução)", "hubField": "new:runtime", "required": true, "kind": "text", "placeholder": "SO, versão do Node/navegador, commit, projeto ativo.", "guidance": "Inclua `git rev-parse --short HEAD`."},
        {"id": "evidence", "label": "Evidência", "hubField": "new:evidence", "required": true, "kind": "code", "placeholder": "Log, stack trace ou saída do comando (sem segredos/PII).", "guidance": "Cole o texto, não 'ver conversa'."},
        {"id": "suspected_area", "label": "Área suspeita", "hubField": "new:suspected_area", "required": false, "kind": "text", "placeholder": "Arquivo/função/commit e por quê.", "guidance": "Hipótese, não afirmação."},
        {"id": "acceptance", "label": "Critérios de aceite", "hubField": "acceptance", "required": true, "kind": "checklist", "placeholder": "- [ ] Os passos de reprodução não produzem mais o resultado atual\n- [ ] Existe teste de regressão que falhava antes do fix", "guidance": "Inclua reprodução resolvida, teste de regressão e vizinhança protegida."},
        {"id": "out_of_scope", "label": "Fora de escopo", "hubField": "outOfScope", "required": false, "kind": "list", "placeholder": "Refatorações e bugs vizinhos que NÃO entram.", "guidance": "Evita fix que cresce."},
        {"id": "proof", "label": "Prova (oráculo externo)", "hubField": "proof", "required": true, "kind": "text", "placeholder": "Teste de regressão (arquivo/nome) e comando.", "guidance": "O teste que falha antes e passa depois."},
        {"id": "risks", "label": "Riscos e superfícies sensíveis", "hubField": "new:risks", "required": false, "kind": "risk", "placeholder": "Marque se a área suspeita toca superfície sensível.", "guidance": "Obrigatório se tocar a lista de riscos."}
      ]
    },
    "spike": {
      "label": "Spike",
      "defaults": {"tier": "Prototype", "priority": "P2"},
      "sections": [
        {"id": "question", "label": "Pergunta", "hubField": "problem", "required": true, "kind": "text", "placeholder": "Dá para X com Y?", "guidance": "Uma pergunta fechada; se tem 'e', são dois spikes."},
        {"id": "why_now", "label": "Por que agora", "hubField": "new:context", "required": true, "kind": "text", "placeholder": "Que decisão fica bloqueada e o custo de decidir no escuro.", "guidance": "Liga o spike a uma decisão."},
        {"id": "timebox", "label": "Timebox", "hubField": "new:timebox", "required": true, "kind": "text", "placeholder": "Ex.: 2 h ou 1 sessão", "guidance": "Limite duro; ao estourar, parar e reportar."},
        {"id": "method", "label": "Método e fontes", "hubField": "approach", "required": false, "kind": "text", "placeholder": "Onde olhar primeiro e o que experimentar.", "guidance": "Fontes primárias: código, docs da versão, dados reais."},
        {"id": "acceptance", "label": "Saída esperada (critérios de aceite)", "hubField": "acceptance", "required": true, "kind": "checklist", "placeholder": "- [ ] Existe .specs/docs/research-<slug>.md com a resposta e a recomendação", "guidance": "Termina em decisão documentada, não em código."},
        {"id": "out_of_scope", "label": "Fora de escopo", "hubField": "outOfScope", "required": true, "kind": "list", "placeholder": "Código de produção; implementar a opção escolhida.", "guidance": "Evita spike virar feature."},
        {"id": "proof", "label": "Prova (oráculo externo)", "hubField": "proof", "required": false, "kind": "text", "placeholder": "Experimento reprodutível, benchmark ou doc oficial.", "guidance": "O que sustenta a conclusão."}
      ]
    },
    "docs": {
      "label": "Docs",
      "defaults": {"tier": "T1", "priority": "P3"},
      "sections": [
        {"id": "problem", "label": "Problema", "hubField": "problem", "required": true, "kind": "text", "placeholder": "Lacuna ou erro na doc, quem tropeça e onde (arquivo/trecho).", "guidance": "Aponte arquivo e trecho; evidência: pergunta repetida ou passo que falha."},
        {"id": "audience", "label": "Leitor e objetivo", "hubField": "new:audience", "required": true, "kind": "text", "placeholder": "Quem lê e o que deve conseguir fazer depois.", "guidance": "Use um verbo de ação."},
        {"id": "acceptance", "label": "Critérios de aceite", "hubField": "acceptance", "required": true, "kind": "checklist", "placeholder": "- [ ] Um leitor novo executa os passos e chega a ...\n- [ ] Todo comando citado roda", "guidance": "Verificáveis: passos executáveis, comandos que rodam, links que resolvem."},
        {"id": "sources", "label": "Fontes de verdade", "hubField": "approach", "required": true, "kind": "list", "placeholder": "Código, rule ou saída de comando de onde o texto deriva.", "guidance": "Doc não inventa fato."},
        {"id": "out_of_scope", "label": "Fora de escopo", "hubField": "outOfScope", "required": true, "kind": "list", "placeholder": "Outras docs e mudanças de código que NÃO entram.", "guidance": "Mínimo 1 item."},
        {"id": "proof", "label": "Prova (oráculo externo)", "hubField": "proof", "required": true, "kind": "text", "placeholder": "node scripts/validate-harness.mjs verde; comandos executados; revisão de outro leitor.", "guidance": "Um oráculo que não é o autor."},
        {"id": "risks", "label": "Riscos e superfícies sensíveis", "hubField": "new:risks", "required": false, "kind": "risk", "placeholder": "Só se a doc expõe segredo, caminho interno ou dado real.", "guidance": "60-security itens 1 e 12."}
      ]
    }
  },
  "pr": {
    "label": "Pull request",
    "requiresConfirmation": true,
    "confirmationNote": "Nada é enviado ao GitHub sem confirmar o corpo final (50-git, 30-autonomy Level C). Criação via @committer. PR nasce draft.",
    "sections": [
      {"id": "summary", "label": "Resumo e problema", "hubField": "problem", "required": true, "kind": "text", "placeholder": "O que muda e por quê, para quem não viu a issue.", "guidance": "Autossuficiente; cole o problema, não só o link."},
      {"id": "approach", "label": "Abordagem", "hubField": "approach", "required": true, "kind": "text", "placeholder": "Decisões, motivos e alternativas descartadas.", "guidance": "Cite desvios da issue/task file."},
      {"id": "evidence", "label": "Evidência", "hubField": "proof", "required": true, "kind": "table", "placeholder": "| Comando / passo | Resultado |", "guidance": "Comando → resultado; screenshots; o que NÃO foi verificado."},
      {"id": "verify", "label": "Como verificar à mão", "hubField": "new:verify", "required": true, "kind": "numbered", "placeholder": "1. ...  Esperado: ...", "guidance": "Passos exatos com resultado esperado."},
      {"id": "risks_rollback", "label": "Riscos e rollback", "hubField": "new:risks", "required": true, "kind": "text", "placeholder": "O que pode quebrar, quem afeta, como desfazer.", "guidance": "Cenário concreto + passo de reversão."},
      {"id": "scope_unchanged", "label": "Escopo — o que NÃO mudou", "hubField": "outOfScope", "required": true, "kind": "list", "placeholder": "Arquivos, contratos e comportamentos intactos.", "guidance": "O que o revisor pode assumir intacto."},
      {"id": "dod", "label": "Checklist de pronto (40-quality-gates)", "hubField": "new:dod", "required": true, "kind": "checklist", "placeholder": "", "guidance": "Itens fixos do Definition of Done; marque os que se aplicam."},
      {"id": "links", "label": "Vínculos", "hubField": "new:links", "required": true, "kind": "text", "placeholder": "Closes #n · Task file · Commit", "guidance": "Closes #n quando houver issue."},
      {"id": "reviewer_notes", "label": "Notas para o revisor", "hubField": "new:reviewer_notes", "required": true, "kind": "text", "placeholder": "Por onde começar (arquivo:linha), o que pular, dúvidas abertas.", "guidance": "Diga onde olhar primeiro."}
    ]
  }
}
```
