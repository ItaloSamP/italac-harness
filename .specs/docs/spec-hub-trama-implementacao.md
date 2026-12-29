# Plano: levar o Hub ao desenho Trama (2026-12-28)

**Entrada:** `prototypes/hub/` (rodada quatro, aprovada pelo dono em 28/12), `fluxos-hub.md` (jornadas J1 a J12), `review-hub-trama-2026-12-26.md` (matriz de 158 linhas), `spec-hub-multi-ai.md` (fatias S1 a S10), `spec-hub-self-tracking.md`.
**Base:** leitura do código no commit `fe4e033`. Rodei só os testes `live`, `activity` e `ui-contract`: 27 passaram, 0 falharam.

## 1. Resultado

O Hub chega ao Trama uma tela por vez, dentro do aplicativo atual. A tela antiga continua no ar até a nova provar que não perdeu função. A primeira entrega é "Rodando agora", com aviso quando o acompanhamento para.

**Fora de escopo:** Sessões, Dividir e autorização de IA real (seguem `spec-hub-multi-ai.md`); Experimentos (J9, precisa de especificação própria); publicar no GitHub e enviar commits; passo a passo dentro de cada agente.

## 2. O que existe hoje

| Fato | Onde | Consequência |
|---|---|---|
| A interface são dois arquivos grandes: `app.js` (3.181 linhas) e `components.js` (4.869), mais `styles.css` (6.025) | `hub/web/` | Só um agente mexe na interface por vez |
| `server.mjs` tem 2.093 linhas e todas as rotas numa função | `hub/server.mjs` | Toda rota nova disputa o mesmo arquivo |
| `GET /api/live` devolve `running`, `unreadable`, `sessions`, `recent` | `hub/lib/live.mjs` | Nenhuma tela usa |
| O rastreador já informa `mode`, `reason`, `lastScanAt` em `/api/state` | `tracker.status()` | Nenhuma tela lê: por isso ninguém viu os dois dias passivo |
| Erro numa leitura do rastreador é engolido e `mode` continua `active` | `start()`, `tick` | Só a idade da última leitura revela que parou |
| Agente que termina e volta tem `startedAt` trocado pela volta. Agente cortado que volta tem o segundo início descartado como repetido | `ingestAgentEvent` | Falta um campo para "voltou" |
| `styles.css` usa cores e letras por variáveis | início do arquivo | Dá para vestir as telas antigas trocando as variáveis |
| `/api/runs/history` já existe | `hub/server.mjs` | A tabela "O que o servidor ainda não entrega" do protótipo está velha nesse ponto e em `/api/live` |
| Conflito de arquivos compara texto exato, só com cards em andamento | `findFileOverlaps` | "O que pode ir junto" precisa de regra nova |

## 3. Decisões

**D1. Trocar por tela, em arquivos novos.**
- *Reescrever tudo e trocar no fim:* identidade inteira de uma vez, mas semanas sem entregar e risco alto de perder função.
- *Separar os arquivos atuais primeiro (P9 de `fluxos-hub.md`) e depois redesenhar:* seguro, mas mexe duas vezes em código que vai sair.
- **Escolhida:** cada tela nova nasce em arquivo próprio; a antiga é apagada quando a paridade passa. **Substitui a decisão 7 e o item P9 de `fluxos-hub.md`**; o objetivo dela, um agente por tela, continua.

**D2. Continua sem dependência e sem etapa de build** (ADR-001). Módulos ESM, HTML por função com `escapeHtml`, CSS nativo.

**D3. Telas antigas vestem a paleta nova na fatia T2.** Um arquivo-ponte dá valores do Trama às variáveis atuais. Evita semanas com duas identidades na mesma janela.

**D4. Rota nova em módulo próprio.** A partir da T2, cada fatia cria `hub/routes/<nome>.mjs`. Proteções de Host, Origin e tamanho do corpo continuam num lugar só, antes das rotas.

**D5. O servidor diz o estado; a tela só escreve a frase.** Limites de tempo não se repetem no navegador.

**D6. "Sem sinal" vale 30 minutos**, como no servidor. O protótipo diz 2 horas; o texto segue o valor que o servidor devolve.

**D7. A cor do ambiente só aparece quando o dado existir.** `/api/live` não informa ambiente. Na T1 o fio é neutro.

**D8. O nome na tela continua Harness Hub** até o dono decidir (seção 9).

**Registro:** D1, D3 e D4 viram a ADR-008 em `context/DECISIONS.md`, escrita na T2.

## 4. Regras de toda fatia

1. **Paridade:** a fatia cita as seções da matriz que cobre. Tela antiga só sai quando cada linha tiver prova ou uma chamada "remover" já aceita. Até lá, há um link para a versão anterior.
2. **Volta atrás:** reverter o commit da fatia devolve a tela anterior. Dado novo em disco é sempre campo opcional ou arquivo novo.
3. **Texto de fora é texto:** título, motivo e nome passam por `escapeHtml`. Nenhuma resposta traz caminho absoluto nem identificador de sessão.
4. **Máquina lenta:** nada consulta o servidor com a aba escondida; movimento tem fim e respeita `prefers-reduced-motion`.
5. **Pronto:** testes da fatia, `ui-contract`, navegador em 1440 e 390, claro e escuro, só teclado, console sem erro. O controle completo roda uma vez, na integração.
6. Classe nova começa com `t-`, para não colidir com `styles.css`.

## 5. T1: "Rodando agora" e aviso de acompanhamento (J5)

Duas partes, com o contrato abaixo congelado. **T1a** (servidor) e **T1b** (tela) não dividem arquivo e podem ir juntas; a T1b trabalha com um objeto de exemplo até a integração.

### 5.1 Contrato de `GET /api/live`

Nada sai da resposta atual. Entram `quietAfterMs`, `tracking` e, em cada agente e sessão, `resumedAt`.

```json
{
  "ok": true,
  "quietAfterMs": 1800000,
  "running": [{
    "id": "agent:a1",
    "project": { "id": "alfa", "name": "alfa" },
    "agent": "@developer",
    "origin": "terminal",
    "runId": null,
    "startedAt": "2026-12-28T12:00:00.000Z",
    "resumedAt": "2026-12-28T14:10:00.000Z",
    "lastSignalAt": "2026-12-28T14:20:00.000Z",
    "state": "working",
    "activity": { "tool": "Edit", "path": "src/a.js", "at": "2026-12-28T14:20:00.000Z" },
    "cards": [{ "id": "task-x", "title": "X", "status": "IN_PROGRESS", "acDone": 2, "acTotal": 5, "missing": ["..."], "waitingFor": null }]
  }],
  "sessions": [{ "id": "session:1", "project": { "id": "alfa", "name": "alfa" }, "state": "working", "resumedAt": null, "activity": {} }],
  "unreadable": [{ "id": "beta", "name": "beta" }],
  "recent": [],
  "tracking": [{ "project": { "id": "alfa", "name": "alfa" }, "health": "passive", "since": "2026-12-26T09:00:00.000Z" }]
}
```

**`resumedAt`** (`null` quando o Hub não viu a volta). É o mais recente entre:

| Caso | Quem grava |
|---|---|
| Terminou e começou de novo com o mesmo identificador | `tracker.mjs`: no início com `earlierCards()` diferente de `null`, grava `resumedAt` em `state.agents[id]` |
| Cortado, sem fim registrado, novo início 30 min ou mais depois do anterior | `tracker.mjs`: hoje é descartado; passa a gravar `resumedAt`, sem criar evento, sem mover card e sem mudar `startedAt` |
| Voltou a usar ferramenta depois de 30 min ou mais de silêncio | `activity.mjs`: compara com o uso anterior do mesmo ator e guarda; o valor permanece nos usos seguintes |

Data futura ou inválida é ignorada. Depois de reiniciar o Hub, o terceiro caso não tem como ser sabido e fica `null`.

**`health`**, avaliado nesta ordem:

| Valor | Quando | `since` | Avisa em toda tela |
|---|---|---|---|
| `board_problem` | O quadro do projeto não pode ser lido | `null` | Sim, menos no projeto aberto, que já tem faixa própria |
| `unavailable` | Pasta sem `.specs/tasks`, ou cópia de outro checkout | `null` | Não |
| `off` | O rastreador não foi ligado | `null` | Sim |
| `passive` | Outro processo do Hub tem a trava | Quando este Hub ficou passivo | Sim |
| `stopped` | Última leitura completa há mais de 5 min, ou 4 intervalos, o que for maior. Sem leitura, conta da partida | Última leitura, ou a partida | Sim |
| `starting` | Ligado, ainda sem a primeira leitura | `null` | Não |
| `ok` | Os demais casos | `null` | Não |
| `not_watched` | Projeto da lista com alguém rodando, sem rastreador neste Hub | `null` | Não: só dentro da tela |

`tracking` traz os projetos com rastreador neste Hub e os `not_watched`. Os outros não entram.

### 5.2 T1a: servidor

**Arquivos:** `hub/lib/tracker.mjs`, `hub/lib/live.mjs`, `hub/lib/activity.mjs`, `hub/server.mjs`, `hub/tests/tracker.test.mjs`, `hub/tests/live.test.mjs`, `hub/tests/activity.test.mjs`.

1. `tracker.mjs`: mover `QUIET_MS` para cá e reexportar em `live.mjs`, para evitar importação circular. Guardar quando ligou e quando ficou passivo; o passivo repetido a cada leitura não renova a data. `status()` ganha `health` e `since`, e mantém os campos atuais.
2. `activity.mjs`: `resumedAt` por ator. `snapshot()` ganha `resumed` (`Map` de id para data) e a sessão ganha `resumedAt`. O mapa `agents` não muda de formato.
3. `live.mjs`: `resumedAt` em `running` e `sessions`; função pura `trackingOf({ projects, running })` para a lista `tracking`.
4. `server.mjs`: `liveInAllProjects()` junta `quietAfterMs` e `tracking`, só com rastreadores que já existem. **Consultar não pode abrir projeto nem ligar rastreador.** Incluir `.woff2` (`font/woff2`) em `MIME_TYPES`.

**Aceite**
- [ ] Outro processo segurando e renovando a trava: `passive`, com `since` igual em duas leituras seguidas.
- [ ] Leitura que falha sempre, com o relógio avançado além do limite: `stopped`, embora `mode` siga `active`.
- [ ] Quadro ilegível: `board_problem`, nunca `stopped`. Rastreamento desligado: `off`. Recém-ligado: `starting`.
- [ ] Agente que terminou e voltou traz `resumedAt`; o primeiro início traz `null`.
- [ ] Segundo início sem fim, 40 min depois: preenche `resumedAt`, não cria evento e não move card. Cópia do mesmo início segundos depois: nada muda.
- [ ] Ferramenta usada após 31 min de silêncio preenche `resumedAt`; após 29 min, não.
- [ ] `/api/live` com projeto não aberto e alguém rodando: `not_watched`, e o projeto continua fechado.
- [ ] A resposta não contém caminho absoluto, PID nem identificador de sessão.

**Testes:** relógio injetado (`now`) e os auxiliares de `tracker-helpers.mjs`. Dois testes de `live.test.mjs` comparam o objeto inteiro: o do agente ganha `resumedAt: null`; o do projeto ilegível não muda, porque `tracking` e `quietAfterMs` entram no servidor, não em `listLive`.
`node --test hub/tests/tracker.test.mjs hub/tests/live.test.mjs hub/tests/activity.test.mjs`

### 5.3 T1b: tela e aviso

**Arquivos novos:** `hub/web/trama/base.css`, `hub/web/trama/marcas.js`, `hub/web/trama/rodando.js`, `hub/web/fonts/` (três famílias em `.woff2`, com as licenças), `hub/tests/web-rodando.test.mjs`.
**Editados:** `hub/web/index.html`, `hub/web/app.js`, `hub/web/api.js`, `hub/web/components.js` (só a linha da paleta), `hub/tests/ui-contract.test.mjs`.

| Arquivo | Conteúdo |
|---|---|
| `base.css` | Tokens de `Base.dc.html` no escopo `.trama`; claro em `[data-theme="light"] .trama`; `@font-face` local com as reservas do protótipo; linha de agente, aviso e estado vazio |
| `marcas.js` | Os 16 pontos de `Base.dc.html` como função pura: nome do agente para imagem embutida. Agente desconhecido recebe marca lisa |
| `rodando.js` | Funções puras `renderRodando(live, opts)`, `trackingWarning(live, opts)` e `runningCount(live)`. `opts`: `now`, `activeProjectId`, `loadedAt`, `error`, `writeDisabled` |
| `api.js` | `getLive()` |
| `index.html` | Folha de estilo nova, item "Execuções" no menu, botão "N rodando" no topo, faixa `#tracking-banner` depois das duas atuais |
| `app.js` | Visão `live` em `VIEW_TITLES`, `renderView` e `navigate`; `ui.live`; `loadLive()`; ligação da faixa e do botão |

**Quando busca:** ao abrir; junto de `state:changed`; a cada 15 s na tela e 60 s nas outras; ao voltar para a aba. Nunca com a aba escondida nem com um pedido em andamento. Só redesenha se o HTML mudou, e devolve o foco ao mesmo item.

**A tela, de cima para baixo**

1. Título "Execuções" e resumo: "3 agentes em 2 projetos, 1 sem sinal."
2. **Rodando agora:** uma linha por agente, com marca, `@agente`, projeto, card, tempo, última ferramenta e arquivo, "Pelo Hub" ou "Terminal". Com mais de cinco, agrupa por projeto.
3. **Sessões abertas:** mesma linha, sem card, com o estado de cada uma.
4. **Sem sinal:** bloco separado, marca apagada, fora da contagem de trabalho.
5. **Acompanhamento:** projetos fora de `ok`, e "Não deu para ler: beta".

| Dado | Frase |
|---|---|
| `working` | "Trabalhando. Começou há 12 min." |
| `working`, `resumedAt` | "Trabalhando. Voltou há 8 min." Se `startedAt` for anterior: "Começou às 9h02." |
| `working`, sem ferramenta, `lastSignalAt` igual a `startedAt` | "Começou há 5 min, ainda sem outro sinal." |
| `no_signal` | "Sem sinal há 47 min", mesmo com `resumedAt` |
| `waitingFor.who` = `user` | Laranja: "Espera você:" e o motivo |
| `waitingFor.who` = `card` | "Espera o card" e o título |
| `cards` vazio | "Sem card" |
| Critérios | "2 de 5 critérios marcados". Sem faixa: a rota não diz se há prova |
| Ninguém | "Ninguém trabalhando agora." Com aviso ativo ou projeto ilegível: "Nenhum agente visto. O acompanhamento está com problema, então pode haver alguém trabalhando." |
| Falha ao buscar | Mantém a lista e diz "Atualizado às 14h20. Não consegui atualizar agora." |

**Ações, com as que já existem:** abrir card e "Ver registro" ou "Parar" só no projeto aberto, porque essas rotas valem só para ele; parar, só com `origin: hub` e `runId`. Nos outros casos aparece "Aberto num terminal: o Hub não consegue parar" ou "Abra o projeto alfa para parar".

**Aviso em toda tela** (não pode ser dispensado; some quando o problema acaba)

| `health` | Texto |
|---|---|
| `passive` | "Outro Hub acompanha **alfa** desde 26/12, 9h00. Avisos de agentes que chegam aqui ficam na fila até ele fechar. Feche um dos dois." |
| `stopped` | "O acompanhamento de **alfa** parou às 14h10. O que os agentes fizeram depois pode não aparecer. O Hub continua tentando; se não voltar, reinicie." |
| `off` | "O acompanhamento de **alfa** está desligado neste Hub." |
| `board_problem` | "O quadro de **beta** não pôde ser lido." |

Dois ou mais projetos viram uma linha com os nomes. Botão "Ver detalhes" abre a tela. `stopped` só aparece após duas buscas seguidas, a segunda 15 s depois, para não alarmar quando o computador acorda. A faixa usa `role="status"` e só troca o texto quando ele muda.

**Aceite**
- [ ] Agentes de dois projetos aparecem juntos sem trocar o projeto aberto, a um clique de qualquer tela.
- [ ] Cada linha da tabela de frases tem teste com relógio fixo.
- [ ] Agente sem sinal nunca entra em "N rodando" nem em "Rodando agora".
- [ ] Com `passive`, a faixa aparece no Quadro, na Agenda e nos Projetos, e some quando volta a `ok`.
- [ ] "Ninguém trabalhando" nunca aparece com aviso ativo ou projeto ilegível.
- [ ] Título com HTML aparece como texto.
- [ ] "Parar" não existe para agente de terminal nem para outro projeto.
- [ ] Nenhuma palavra chama o intervalo de tempo de trabalho.
- [ ] Fontes vêm do próprio Hub: nenhum pedido externo na aba de rede.
- [ ] Nada saiu: `git diff` de `components.js` tem só a linha da paleta, e a Visão geral mantém "Em execução agora".

**Testes:** `node --test hub/tests/web-rodando.test.mjs hub/tests/ui-contract.test.mjs`. O `ui-contract` passa a ler também `hub/web/trama/`, sem aumentar a lista de exceções.
**Prova no real:** @qa-engineer sobe dois Hubs no mesmo projeto temporário. O segundo mostra a faixa; ao fechar o primeiro, ela some sozinha. Capturas em `.specs/logs/`.
**Se as fontes não puderem ser obtidas:** entregar com as reservas e registrar a pendência. Não bloqueia.

**Integração:** T1a, depois T1b, controle completo, um commit. Reiniciar o Hub em uso, senão a tela nova conversa com o servidor antigo. Por isso a T1b trata `tracking` ausente como "não informado", nunca como `ok`.

## 6. Fatias seguintes

"Servidor" e "tela" separados indicam partes que podem ter donos diferentes.

### T2. Base comum (depois da T1, um agente só)
- **Arquivos:** `hub/web/{index.html,app.js,styles.css}`, `hub/web/trama/{ponte.css,pecas.js,telas.js}` novos, `hub/routes/index.mjs` novo, `hub/server.mjs`, `hub/tests/ui-contract.test.mjs`, `context/DESIGN.md`, `context/DECISIONS.md`.
- **Entrega:** ponte de cores e letras; registro de telas, em que cada uma exporta `id`, `title`, `load`, `render` e `actions`; registro de rotas; peças comuns (linha, aviso, vazio, gaveta, botão).
- **Aceite:** todas as telas atuais funcionam como antes; contraste de texto de 4,5 ou mais nos dois temas; tela de teste entra sem editar `app.js`; rota de teste herda as proteções de Host e Origin.

### T3. O que pode ir junto (J4)
- **T3a servidor:** `hub/lib/scope.mjs`, `hub/lib/state-machine.mjs`, `hub/lib/store.mjs`, `hub/lib/parallel.mjs` novo, `hub/tests/parallel.test.mjs` novo. Função de colisão entre dois escopos (pasta, `**`, `{a,b}`), usada também por `findFileOverlaps`. Card em revisão ou pronto segura os arquivos até ser gravado. **Pode começar já, junto com a T1.** A rota `GET /api/parallel` entra após a T2.
- **T3b tela:** `hub/web/trama/juntos.js`, botão no Quadro.
- **Aceite:** `apps/web/` colide com `apps/web/src/app/**`; na dúvida entre dois padrões, conta como colisão; card sem arquivos nunca entra; cada card de fora diz o que o segura; sem IA liberada, "Copiar os pedidos" é a ação principal.

### T4. Delegar e detalhar (J2, J3)
- **T4a:** `hub/web/trama/pedido.js` e teste: entende a frase, sem IA. **Pode começar já.**
- **T4b servidor:** `hub/lib/workspaces.mjs`, `hub/lib/ideias.mjs` novo, `hub/routes/delegar.mjs`. Criar card em outro projeto sem trocar o aberto; guardar ideia sem projeto em arquivo privado; avisar card parecido.
- **T4c tela:** `hub/web/trama/{delegar,ficha}.js`. A tecla N passa a abrir Delegar.
- **Paridade:** 3.6. O formulário completo vira "Detalhar", com tipos, riscos e checagem de 7 itens.
- **Aceite:** até 3 passos para deixar na fila; "dentista sexta 10h" vai para a Agenda; erro nunca apaga a frase. **Segurança:** @security-auditor, por gravar em outro projeto.

### T5. Conferir a prova e decidir (J7, J6)
- **T5a servidor (após T3a, por causa de `store.mjs`):** `hub/lib/store.mjs`, `hub/lib/proof.mjs` novo, `hub/lib/runner.mjs`, `hub/routes/prova.mjs`. Mudança dos arquivos do card, com limite de tamanho; devolver com motivo, que entra no pedido seguinte; quem deu a prova; checagem que "não pôde rodar"; adiar decisão com data.
- **T5b tela:** `hub/web/trama/{conferir,prova}.js`, e `ficha.js` depois da T4c.
- **Paridade:** 3.5.
- **Aceite:** 1 passo do critério até a prova; sem prova, "Aceitar" fica desligado com o motivo; "0 de 0" aparece como "nada para checar"; gravar confirma com o foco em "Ainda não". **Segurança:** @security-auditor. A leitura fica dentro do projeto e recusa `.env`, chaves e atalhos para fora.

### T6. Hoje (J1; após T1 e T5a)
- **Arquivos:** `hub/lib/today.mjs` e `hub/routes/hoje.mjs` novos, `hub/web/trama/hoje.js`, testes.
- **Entrega:** o que espera decisão e o que mudou em todos os projetos; "desde a última visita" guardado no navegador; blocos escolhíveis; saída do erro das checagens.
- **Paridade:** 3.2. Só então a Visão geral sai.
- **Aceite:** novidades de dois projetos sem trocar; cada decisão contada uma vez; conteúdo útil em até 2 s na segunda abertura, medido; projeto ilegível aparece pelo nome.

### T7. Estudo (J8)
- **T7a servidor:** `hub/lib/study.mjs` e teste: matérias, sessões, horas, revisão, sugestão do dia. Arquivo privado ao lado do calendário. A linha no `.gitignore` entra **antes** do primeiro dado. **Pode começar já.** Rota `hub/routes/estudo.mjs` após a T2.
- **T7b tela:** `hub/web/trama/estudo.js`.
- **Aceite:** diz o que estudar e por quê; pergunta errada volta antes da certa; funciona sem internet e sem IA; `git status` limpo após uma sessão; o Hub recusa gravar se o arquivo não estiver ignorado.

### Depois das seis jornadas

| Fatia | Arquivos próprios | Servidor | Paridade | Espera |
|---|---|---|---|---|
| T8 Quadro e Backlog | `trama/quadro.js` | Gravação da ordem manual (conferir) | 3.3, 3.4 | T3b, T5b |
| T9 Agenda única, importar `.ics` | `trama/{agenda,ics}.js`, `lib/calendar.mjs` | Repetição, prazo sem hora | 3.7 | T2 |
| T10 Execuções: Histórico, Agendadas, registro | `trama/{historico,console}.js` | Histórico já existe; relógio para hora marcada | 3.8 | T1, S5 |
| T11 GitHub, trazer | `trama/github.js`, `lib/github.mjs` | Todas as abertas, sem filtro de responsável | 3.10 | T2 |
| T12 Equipe, Projetos, Ajustes, IAs e cota | `trama/{equipe,projetos,ajustes}.js` | Só leitura do que existe | 3.9, 3.11, 3.12 | T2, S1 |
| T13 Moldura nova e remoção do antigo | `index.html`, `app.js`, `components.js`, `styles.css` | Nenhum | 3.1 e revisão das 158 linhas | Todas |

A T13 troca o menu lateral pelo do protótipo e apaga o que não tem mais uso. É a única que remove código em massa.

## 7. O que anda junto

| Leva | Em paralelo | Observação |
|---|---|---|
| 1 | T1a, T1b, T3a, T7a | Quatro frentes, sem arquivo comum. T4a entra quando abrir vaga |
| 2 | T2, T5a (parte em `lib/`) | T2 é a única em `hub/web/` e `server.mjs` |
| 3 | T3b, T4b, T7b, T11 | T4b sem tela; as outras em arquivos próprios |
| 4 | T4c, T9, T12 | Rotas de T5a entram aqui |
| 5 | T5b, T6, T10 | T5b depois da T4c, por causa de `ficha.js` |
| 6 | T8, depois T13 | Em sequência |

**Arquivos disputados** (um dono por vez; depois da T2 só o integrador mexe, a partir da mudança exata devolvida na entrega):

- `hub/server.mjs`: T1a, T2
- `hub/web/app.js`, `index.html`, `components.js`, `styles.css`, `api.js`: T1b, T2, T13
- `hub/web/trama/{base.css,pecas.js,telas.js}` e `hub/routes/index.mjs`: T2 e integrador
- `hub/lib/store.mjs`, `state-machine.mjs`: T3a, depois T5a
- `hub/lib/runner.mjs`: T5a e as fatias S2 e S4 de várias IAs, nunca juntas
- `hub/tests/ui-contract.test.mjs`, `.gitignore`: integrador, fora da T1b e da T2

Todos escrevem na mesma pasta. Durante a leva, cada frente roda só os próprios testes. O controle completo roda na integração, com ninguém escrevendo em `hub/`.

## 8. Falhas previstas e verificação

| Pode dar errado | Defesa |
|---|---|
| Aviso falso cansa e passa a ser ignorado | Duas buscas para `stopped`; `starting` não avisa |
| Aviso não aparece porque a própria busca falhou | Falha aparece na tela; sem servidor, vale a faixa "Desconectado" atual |
| `/api/live` pesa com muitos projetos | 97 ms com 2 projetos, medido em 26/12. Medir na T1 com a lista real; acima de 500 ms, passar o intervalo de 15 para 30 s e abrir card |
| Ponte de cores quebra contraste | Medição nos dois temas é aceite da T2 |
| Função some sem ninguém notar | Matriz por fatia; T13 revê as 158 linhas |
| Regra nova de colisão trava cards hoje livres | T3a lista, num quadro real, os cards que mudam de situação antes de integrar |

**Cada fatia:** testes próprios, @code-reviewer, @qa-engineer no navegador. **Integração:** `node --test hub/tests/*.test.mjs`, `node scripts/validate-harness.mjs`, `node evals/scripts/selftest.mjs`.

**A conferir na construção:** se o gancho emite novo início ao retomar um agente cortado (se não, vale o terceiro caso de `resumedAt`); tamanho final das fontes; se a ordem manual da fila já é gravada.

## 9. Decisão do dono

**O nome.** O protótipo propõe "Trama" e diz que o nome é decisão do dono; a aprovação de 28/12 fala da identidade. Recomendação: adotar Trama na T13, junto com a moldura. Sem resposta, a tela continua com Harness Hub. Nenhuma fatia espera por isso.

## Decisões do dono depois do plano

- 2026-12-28: o nome do produto na tela passa a ser **Trama**. A troca entra em T13, junto com a casca nova; até lá a tela continua "Harness Hub".

## Pendências vistas em uso

- 2026-12-29: agente que encerra o turno esperando um comando próprio em segundo plano (ex.: o gate) sai de "Rodando agora", embora o trabalho continue. O hook envia o fim nesse momento. A tela deve mostrar "aguardando comando" em vez de sumir com ele.
