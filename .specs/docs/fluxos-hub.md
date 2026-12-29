# Fluxos do Hub: jornadas, trabalho em paralelo e ajuda ao StreamGate (2026-12-26)

Card: `task-hub-fluxos-do-dono-especificados-e-criterios-por-jornada`. Complementa `owner-hub-2026-12-26.md` (o que fazer e por quê) e `review-hub-trama-2026-12-26.md` (tela a tela). Aqui a unidade é a **jornada inteira**.

**Perfil:** estudante de engenharia de software e cientista de dados, a caminho de engenheiro de IA. Programa com IA, toca vários projetos, estuda muito, usa máquina lenta e tem cota limitada do Claude.

**Base:** leitura do código do Hub, dos cards e dos documentos acima. Nada foi executado para este documento. "Hub atual" é o produto que roda; "protótipo" é o desenho Trama, que não grava nem executa nada. O desenho está mudando agora, na rodada quatro.

## 1. Decisões

1. **A jornada manda, a tela obedece.** Uma tela nova só entra no produto quando a jornada dela fecha do gatilho ao fim com dado real.
2. **Um só campo para começar.** Hoje e Delegar deixam de ter dois campos concorrentes. O padrão é pedir trabalho; "Só perguntar" abre a conversa.
3. **Toda espera diz três coisas:** o que falta, de quem é a vez e o que fazer. Vale para card, checagem, IA e GitHub.
4. **Toda jornada termina com o próximo passo.** Fim sem próxima ação é beco sem saída e reprova o desenho.
5. **Tecla solta nunca faz algo irreversível.** Gravar, publicar, enviar e apagar pedem confirmação, com o foco em "não".
6. **Começar em paralelo vira função do Hub.** Ele diz quais cards podem ir juntos, em vez de alguém conferir arquivos à mão.
7. **O próximo gargalo é a interface num arquivo só.** Antes de levar o Trama para o produto, o código das telas é separado por tela. Sem isso, só um agente mexe na interface por vez.

## 2. Regras comuns

### Como se mede

- **Passo:** um clique, um atalho ou um campo preenchido. Digitar uma frase conta um passo. Ler não conta.
- **Metas:** são escolha minha, para o desenho mirar. A linha de base do Hub atual é **TBD**; o item P4 da seção 5 a mede. Nenhuma meta é resultado.
- **Tempo:** medido do gatilho até o fim da jornada, na máquina do usuário, com o quadro em volume real.
- As medidas ficam locais, sem envio para fora.

### Atalhos

| Tecla | Faz | Hoje |
|---|---|---|
| `Ctrl K` | Ir, buscar e fazer | Existe |
| `N` | Delegar, em qualquer tela | Existe, abre o formulário longo |
| `M` | Mover o card com foco | Existe |
| `←` `→` | Anterior e próximo dentro de um detalhe | Existe |
| `Esc` | Fecha e guarda o rascunho | Fecha; com texto digitado, pergunta se descarta |
| `Enter` | Abre o item com foco | Conferir em todas as listas |
| `/` | Buscar na tela atual | Falta |
| `?` | Ajuda e atalhos | Falta no produto; está no protótipo |
| `G` e depois `H` `Q` `A` `E` | Ir para Hoje, Quadro, Agenda, Estudo | Falta |

Letras soltas não agem quando o foco está num campo de texto. Nenhuma outra tecla solta entra sem uso comprovado.

### Estados que toda jornada respeita

| Estado | Regra |
|---|---|
| Vazio | Diz por que está vazio e oferece uma ação. Nunca mostra exemplo como se fosse real |
| Carregando | Mantém o último conteúdo na tela, com a hora dele |
| Erro | Frase comum, saída completa a um clique, "tentar de novo". O texto digitado nunca se perde |
| Esperando | O que falta, de quem é a vez, desde quando |
| Bloqueado | Motivo escrito e a ação que destrava. Botão que vai falhar aparece desligado, com o motivo |
| Desconectado | Leitura continua; gravação fica desligada e avisa |

## 3. As jornadas

### J1. Começar o dia ou voltar depois de um tempo

- **Gatilho:** abrir o Hub.
- **Passos:** 1) ler uma frase com o que mudou desde a última visita; 2) resolver ou adiar o que espera decisão; 3) ver os compromissos e a revisão de estudo do dia; 4) escolher a próxima coisa: retomar, delegar ou estudar.
- **Decisões:** o que resolver agora e o que adiar.
- **Fim:** uma coisa em andamento.

| Estado | O que acontece |
|---|---|
| Vazio | "Nada mudou desde ontem às 18h", mais a próxima tarefa sugerida |
| Erro | Um projeto que não pôde ser lido aparece pelo nome; os outros continuam |
| Esperando | Decisões numa faixa única, contadas uma vez só na tela |
| Bloqueado | Card parado mostra há quanto tempo e a causa |

- **Atalhos:** `G H`, `Enter` no item, `→` para o próximo.
- **Medida:** até 3 passos da abertura até começar algo; o conteúdo útil aparece em até 2 s na segunda abertura.
- **Hub atual, pior:** mostra um projeto por vez na visão geral e números gigantes no lugar do que mudou. **Melhor:** tudo o que mostra vem de fato gravado.
- **Pronto quando:** com dois projetos com novidades, as duas aparecem sem trocar de projeto; "desde a última visita" não repete item já visto.

### J2. Delegar em uma frase

- **Gatilho:** uma ideia ou um problema, em qualquer tela.
- **Passos:** 1) `N`; 2) escrever a frase; 3) conferir projeto, ambiente e agente sugeridos; 4) Começar, Deixar na fila ou Agendar.
- **Decisões:** trabalho, compromisso ou só uma pergunta; agora ou depois.
- **Fim:** card criado, com link e o próximo passo.

| Estado | O que acontece |
|---|---|
| Vazio | Três exemplos de frase, um por ambiente |
| Erro | A frase continua no campo |
| Esperando | Sem arquivos definidos, o card fica "falta detalhar" e vai para J3 |
| Bloqueado | Sem IA liberada, "Começar" fica desligado e "Copiar pedido" ocupa o lugar principal |

- **Atalhos:** `N`, `Ctrl Enter` para Deixar na fila, `Esc` guarda o rascunho.
- **Medida:** até 3 passos e 20 s para deixar na fila; nenhum campo obrigatório além da frase.
- **Hub atual, pior:** `N` abre o formulário completo. **Melhor:** quem quer especificar encontra tudo ali; isso vira a etapa Detalhar e não se perde.
- **Pronto quando:** "dentista sexta 10h" vai para a Agenda; frase parecida com card aberto avisa e oferece abrir o existente; a sugestão funciona sem IA.

### J3. Detalhar até poder começar

- **Gatilho:** card "falta detalhar".
- **Passos:** 1) abrir o card; 2) ver só o que falta, em ordem; 3) preencher ou copiar o pedido pronto para o Claude detalhar; 4) revisar o que voltou; 5) marcar como pronto para começar.
- **Decisões:** aceitar o escopo; marcar risco de segurança, que obriga revisão e impede envio para fora.
- **Fim:** card no grupo "Pronto para começar".

| Estado | O que acontece |
|---|---|
| Vazio | Campo vazio diz "não escrito". O Hub não inventa problema nem prova |
| Erro | O arquivo mudou fora do Hub: mostra as duas versões e a pessoa escolhe |
| Esperando | "Espera o detalhamento", com quem e desde quando |
| Bloqueado | Arquivos em uso por outro card: diz qual e o que fazer |

- **Atalhos:** `Enter` abre o primeiro item que falta; `←` `→` percorrem os cards a detalhar.
- **Medida:** até 4 passos quando a IA detalha; todo card que começa tem os 7 itens da checagem.
- **Hub atual, melhor:** ficha completa, com diagnóstico do que falta e de quem é a vez. O desenho novo não pode simplificar isso. **Pior:** sair do estado incompleto depende de preencher tudo à mão.
- **Pronto quando:** cinco cards incompletos são percorridos sem voltar à lista.

### J4. Começar várias frentes juntas

- **Gatilho:** "o que dá para fazer agora, em paralelo?"
- **Passos:** 1) abrir "O que pode ir junto"; 2) ver um grupo de cards sem arquivo em comum e com dependências prontas; 3) tirar ou trocar cards; 4) Começar ou Copiar os pedidos; 5) acompanhar em J5.
- **Decisões:** quantas frentes, por cota e pela máquina; quem fica de fora e por quê.
- **Fim:** cada frente ligada ao seu card.

| Estado | O que acontece |
|---|---|
| Vazio | "Só uma frente é possível agora", com o card ou arquivo que segura as outras |
| Erro | Uma frente não começou: as outras seguem e ela mostra o motivo |
| Esperando | Lista de quem entra quando a frente X terminar |
| Bloqueado | Card sem arquivos nunca entra num grupo; vai para J3 |

- **Atalhos:** pela paleta, "o que pode ir junto".
- **Medida:** até 4 passos para começar 3 frentes; zero conflito de arquivo entre frentes do mesmo grupo.
- **Hub atual, pior:** compara os caminhos pelo texto exato, então uma pasta e um arquivo dentro dela não contam como conflito; compara só com cards em andamento, e dois cards da fila que colidem entre si aparecem os dois como livres. **Melhor:** já barra o começo quando o caminho é idêntico.
- **Pronto quando:** `apps/web/` colide com `apps/web/src/app/**`; `{a,b}/**` é entendido; card em revisão ainda não gravado continua segurando seus arquivos; o grupo sugerido não tem conflito interno.

### J5. Acompanhar ao vivo

- **Gatilho:** curiosidade ou aviso, com agentes trabalhando.
- **Passos:** 1) olhar "Rodando agora"; 2) abrir um agente; 3) ver card, critérios provados, arquivos que mudaram e último sinal; 4) voltar ao que fazia.
- **Decisões:** deixar, parar ou conferir no terminal.
- **Fim:** saber quem faz o quê sem interromper ninguém.

| Estado | O que acontece |
|---|---|
| Vazio | "Ninguém trabalhando", com "o que pode ir junto" |
| Erro | Sinal que não chega aparece como "sem sinal desde 14h10", nunca como trabalhando |
| Esperando | Separa "esperando você" de "esperando outro card" |
| Bloqueado | Aberto num terminal: o Hub diz que não consegue parar e onde ele está |

- **Atalhos:** paleta, "rodando"; `Esc` volta ao mesmo lugar.
- **Medida:** resposta a "quem faz o quê" em 1 passo e 5 s, sem trocar de projeto; eventos sem card abaixo de 20%.
- **Hub atual, pior:** só o projeto aberto; o quadro de todos os projetos é só leitura e não mostra agentes. **Melhor:** registro com etapas, busca e seguir o fim. A atribuição de eventos foi corrigida hoje; falta medir de novo com uso.
- **Pronto quando:** agentes de dois projetos aparecem na mesma lista; evento sem card aparece como "sem card"; tempo entre abrir e fechar não é chamado de tempo de trabalho.

### J6. Decidir o que só a pessoa decide

- **Gatilho:** contador "Esperam você" ou aviso.
- **Passos:** 1) abrir a lista; 2) ler pergunta, recomendação e o que acontece sem resposta; 3) escolher; 4) passar para a próxima.
- **Decisões:** a própria escolha, ou "decidir depois" com data.
- **Fim:** o trabalho segue e a decisão fica no histórico do card.

| Estado | O que acontece |
|---|---|
| Vazio | "Nada espera você" |
| Erro | A resposta não foi gravada: continua escrita, com "tentar de novo" |
| Esperando | Respondida, ainda não lida pelo agente: "copiar resposta" enquanto não houver entrega pelo Hub |
| Bloqueado | Falta informação: "pedir mais detalhe" devolve ao agente |

- **Atalhos:** `Enter` abre, `→` próxima.
- **Medida:** até 2 passos por decisão; toda pergunta traz recomendação e padrão.
- **Hub atual, pior:** mostra o bloqueio, mas a resposta ao agente é dada no terminal. **Melhor:** o motivo do bloqueio é obrigatório e fica no arquivo.
- **Pronto quando:** três decisões de projetos diferentes são resolvidas em sequência; item adiado volta no dia.

### J7. Conferir a prova e aceitar

- **Gatilho:** card em revisão.
- **Passos:** 1) abrir o card; 2) ver cada critério com sua prova; 3) abrir mudança, captura, tabela ou saída; 4) aceitar ou devolver com motivo; 5) gravar; 6) opcional: "Quero entender isto", que cria uma sessão de estudo.
- **Decisões:** aceitar, devolver, gravar agora ou depois.
- **Fim:** gravado, com o que isso destravou.

| Estado | O que acontece |
|---|---|
| Vazio | Sem prova: diz quais critérios faltam e não deixa parecer pronto |
| Erro | A checagem falhou: a saída aparece no próprio card |
| Esperando | "Checagem rodando desde 15h02"; a pessoa pode sair da tela |
| Bloqueado | A checagem não pôde rodar por falta de serviço ou programa. É diferente de "falhou" |

- **Atalhos:** `←` `→` entre provas. Aceitar e gravar não têm tecla solta.
- **Medida:** 1 passo do critério até a prova aberta; 100% dos aceites com prova vista pelo Hub ou "confirmado por você".
- **Hub atual, pior:** a prova é texto; aprova-se sem ver a mudança. **Melhor:** fatos vistos pelo Hub e regra que impede avançar sem evidência.
- **Pronto quando:** devolver com motivo volta o card ao trabalho com o motivo no pedido seguinte; "0 de 0" checagens aparece como "nada para checar".

### J8. Estudar

- **Gatilho:** horário de estudo, prova próxima ou "o que estudo hoje?"
- **Passos:** 1) abrir Estudo; 2) ver a matéria sugerida e o porquê; 3) começar a sessão; 4) responder as perguntas de revisão; 5) encerrar com uma linha sobre o que ficou.
- **Decisões:** aceitar a sugestão ou trocar; acertei ou errei.
- **Fim:** horas somadas e próxima revisão marcada.

| Estado | O que acontece |
|---|---|
| Vazio | Criar a primeira matéria com nome e data da prova |
| Erro | Sessão interrompida volta com a hora de início e pergunta quanto valeu |
| Esperando | Perguntas propostas pela IA só entram depois de aceitas |
| Bloqueado | Sem IA, tudo funciona, menos a proposta de perguntas |

- **Atalhos:** `G E`; `Espaço` mostra a resposta; `1` errei, `2` acertei, só dentro da revisão.
- **Medida:** até 2 passos para começar; pergunta errada volta antes da certa.
- **Foco:** durante a sessão, só avisa o que espera decisão e só ao final. Sem sequência de dias nem punição.
- **Hub atual, pior:** estudo é um tipo de compromisso, sem horas nem revisão. **Melhor:** é privado e fica fora do Git; isso continua.
- **Pronto quando:** a tela responde o que estudar e por quê; funciona sem internet; nada dela aparece no Git.

### J9. Testar uma ideia de dados ou de prompt

- **Gatilho:** "será que B é melhor que A?"
- **Passos:** 1) escrever hipótese, métrica e base de comparação; 2) delegar a rodada; 3) ver o resultado contra a base; 4) decidir: adotar, repetir ou descartar.
- **Decisões:** a base e o ganho mínimo, **antes** de ver o resultado.
- **Fim:** decisão escrita, ligada ao card.

| Estado | O que acontece |
|---|---|
| Vazio | Explica hipótese, métrica e base com um exemplo marcado como exemplo |
| Erro | Rodada que falhou fica na lista, com o motivo |
| Esperando | Rodando, com o que já saiu |
| Bloqueado | Sem base ou sem versão dos dados não há comparação; diz qual falta |

- **Atalhos:** paleta, "novo experimento".
- **Medida:** até 4 passos para registrar; toda decisão com base, métrica e versão dos dados.
- **Hub atual:** não tem. O treino e os arquivos continuam no projeto; o Hub guarda o registro e o link.
- **Pronto quando:** duas rodadas aparecem lado a lado; nenhum dado bruto é copiado para o Hub.

### J10. Organizar a semana

- **Gatilho:** início da semana, compromisso novo ou prazo.
- **Passos:** 1) abrir a semana; 2) ver trabalho, estudo, pessoal e agentes; 3) encaixar o que está sem data; 4) ver conflito e ajustar.
- **Decisões:** o que cabe; o que sai.
- **Fim:** semana sem conflito não avisado.

| Estado | O que acontece |
|---|---|
| Vazio | Importar a grade ou criar o primeiro compromisso |
| Erro | Arquivo importado com partes não entendidas: conta e lista o que ficou de fora |
| Esperando | Itens sem data, com busca |
| Bloqueado | Agendamento de agente só roda com o Hub aberto; a tela avisa |

- **Atalhos:** `G A`; setas mudam o dia do item com foco.
- **Medida:** até 3 passos para marcar; importar a grade em até 4.
- **Hub atual, pior:** duas agendas separadas e digitação à mão. **Melhor:** visão de mês, matéria, notas e concluir; todos ficam.
- **Pronto quando:** compromisso levado ao quadro mantém ambiente, dia e hora; prova daqui a três semanas é visível.

### J11. GitHub nos dois sentidos

- **Gatilho:** issue nova, ou card que deve virar issue.
- **Passos para trazer:** 1) ver as abertas do projeto; 2) ler a issue; 3) Criar card. **Para levar:** 1) escolher o card; 2) ler o texto exato e onde será publicado; 3) confirmar.
- **Decisões:** o que publicar.
- **Fim:** um card por issue, com ligação nos dois lados.

| Estado | O que acontece |
|---|---|
| Vazio | "Nenhuma issue aberta neste repositório", com a hora da leitura |
| Erro | Falha de rede ou de acesso aparece como falha, nunca como lista vazia |
| Esperando | Publicação sem resposta: confere se a issue já existe antes de tentar de novo |
| Bloqueado | Card de segurança não tem botão de envio, e o servidor também recusa |

- **Atalhos:** `/` busca, `←` `→` percorrem.
- **Medida:** 2 passos da lista até o card; zero issue duplicada; zero publicação sem confirmação.
- **Hub atual, melhor:** mostra todos os repositórios, com busca e prévia. **Pior:** só importa, e a lista depende de quem é responsável.
- **Pronto quando:** issue sem responsável aparece; importar duas vezes mantém um card.

### J12. Usar mais de uma IA e poupar o Claude

- **Gatilho:** cota do Claude baixa, tarefa grande ou dúvida entre respostas.
- **Passos:** 1) ver IAs e cota; 2) escolher conversar, comparar ou dividir; 3) revisar o plano, com partes, arquivos, IA e o que será enviado; 4) autorizar; 5) acompanhar; 6) o Claude revisa e a pessoa aceita.
- **Decisões:** quem recebe o conteúdo do projeto; o que fica só com o Claude.
- **Fim:** partes juntadas no card, com consumo registrado.

| Estado | O que acontece |
|---|---|
| Vazio | Nenhuma IA liberada: diz qual está instalada e o que falta |
| Erro | Uma parte falhou: só ela para |
| Esperando | Cota acabou: hora de volta, com "esperar" ou "passar para o Claude" |
| Bloqueado | Card de segurança ou de dado da empresa não sai do Claude |

- **Atalhos:** paleta, "IAs e cota".
- **Medida:** cota visível em 1 passo; 100% das execuções com IA, modelo e resultado; consumo sem fonte aparece como "não informado".
- **Hub atual, pior:** detecta as IAs, mas não mostra cota nem trava em tela, e nenhuma IA real roda. **Melhor:** a trava existe no servidor; ela não afrouxa.
- **Pronto quando:** a pessoa sabe por que uma IA está travada sem tentar e falhar; trocar de IA é sempre escolha dela.

## 4. Para a rodada de desenho em curso

Em ordem. Um item só conta como feito com a jornada percorrida do gatilho ao fim.

1. J4 "O que pode ir junto": não encontrei esse fluxo no protótipo. Entra no Quadro, sem tela nova no menu.
2. J1, J2 e J12: um só campo para começar.
3. J7: devolver com motivo, gravar e ver o que destravou, sem voltar ao Quadro.
4. J3: percorrer os cards incompletos em sequência.
5. J7: checagem "não pôde rodar" com aparência diferente de "falhou".
6. Fim de cada jornada com próximo passo.
7. Atalhos da seção 2 em Ajuda, sem inventar outros.

O jogo aparece só no fim com fato provado: critério com prova, sessão concluída, pergunta acertada, card gravado.

## 5. O que pode andar em paralelo

### Já ocupado

| Trabalho | Arquivos |
|---|---|
| Desenho, rodada quatro | `prototypes/hub/` |
| Quadro duplo, Executar travado, ambientes | `hub/web/`, `hub/lib/{calendar,state-machine,store}.mjs`, `hub/tests/board-usability.test.mjs` |

O segundo card declara `hub/tests/` inteiro. **Reduzir para os testes que ele toca**, ou ele segura todas as frentes abaixo. Quem cria arquivo novo em `hub/web/` não edita os existentes.

### Leva 1: começar agora

| # | Entrega | Arquivos exclusivos | Quem | Controle de qualidade |
|---|---|---|---|---|
| P1 | "Rodando agora" para todos os projetos, só a leitura (J5) | `hub/server.mjs`, `hub/lib/tracker.mjs`, `hub/lib/live.mjs` novo, `hub/tests/live.test.mjs` novo | @developer | Testes da frente e de `tracker*`; @code-reviewer |
| P2 | Registro de cada execução e ambiente limpo, fatia S2 (J12) | `hub/lib/engines/`, `hub/lib/runner.mjs`, `hub/lib/run-history.mjs` novo, testes de motores, de execução e de programas plantados | @ai-engineer | IA falsa, sem gastar cota; @code-reviewer e @security-auditor |
| P3 | Plano para separar a interface por tela | `.specs/docs/spec-hub-telas-separadas.md` | @tech-lead | Leitura do Maestro: cada tela com arquivo próprio e a ordem de troca |
| P4 | Linha de base das 12 jornadas no Hub atual | `.specs/docs/roteiro-jornadas-hub.md`, capturas em `.specs/logs/` | @qa-engineer | Instância isolada, com passos e tempos anotados; serve depois para o Trama |

### Reserva da leva 1: entra quando abrir vaga

| # | Entrega | Arquivos exclusivos | Quem | Controle de qualidade |
|---|---|---|---|---|
| P5 | Regras de Estudo: horas, sugestão e revisão, sem tela (J8) | `hub/lib/study.mjs` novo e seu teste | @developer | Testes; @code-reviewer confere que nada vai para o Git |
| P6 | Entender a frase do pedido, sem IA (J2) | `hub/web/pedido.js` novo e seu teste | @developer | Tabela de frases reais como teste; @code-reviewer |
| P7 | Trazer todas as issues abertas do projeto (J11) | `hub/lib/github.mjs` e seu teste | @developer | Respostas gravadas; @code-reviewer e @security-auditor, por ser conteúdo externo |

P2, P5 e P7 podem precisar de rota em `hub/server.mjs`, que é de P1. Eles devolvem a mudança exata na entrega, e o Maestro a aplica na integração.

### Leva 2: quando o card do quadro terminar

| # | Entrega | Arquivos | Espera | Controle de qualidade |
|---|---|---|---|---|
| P8 | Conflito real de arquivos e "o que pode ir junto" (J4) | `hub/lib/state-machine.mjs`, `hub/lib/scope.mjs`, `hub/lib/store.mjs`, `hub/tests/parallel.test.mjs` novo | card do quadro | Teste que falha antes; @code-reviewer |
| P9 | Separar a interface por tela, sem mudar o que se vê | `hub/web/` inteiro, um agente só | card do quadro, P3, P6 | Telas iguais antes e depois; @qa-engineer |
| P10 | Agir em outro projeto sem trocar o que está aberto | `hub/server.mjs`, `hub/lib/workspaces.mjs` | P1 integrado | @code-reviewer e @security-auditor |

P8, P9 e P10 têm arquivos diferentes e podem ir juntos.

### Leva 3: uma tela por agente

Depois de P9, cada tela tem seu arquivo: Rodando agora, IAs e cota, Delegar, Estudo, "O que pode ir junto". Cada uma passa por @qa-engineer com o roteiro de P4, matriz de paridade e controle visual em dois tamanhos.

O card atual do painel de IAs junta tela e servidor e pede `hub/web/` inteiro. **Dividir em dois:** P2 agora, a tela na leva 3.

### Como manter a velocidade sem perder qualidade

- **Todos escrevem na mesma pasta.** O controle completo enxerga o trabalho pela metade dos outros. Ele roda numa **janela de integração**: as frentes da leva entregam, ninguém escreve em `hub/`, o controle roda uma vez e cada card é gravado pelos seus arquivos.
- Durante a construção, só os testes da frente. O controle completo do Hub já levou de 5 a 10 minutos.
- Uma tarefa pesada por vez na máquina, somando os dois produtos: navegador, contêiner ou controle completo.
- O limite de 4 agentes em voo vale para Hub e StreamGate juntos. Desenho e quadro já ocupam duas vagas. Se o Maestro ampliar por pedido do usuário, amplie com documento e leitura (P3), não com mais testes pesados.
- Revisor recebe só a mudança da frente. Terceira devolução pelo mesmo motivo vai para @tech-lead.
- Nomes e formatos compartilhados são escritos antes da divisão, e ninguém os muda sozinho.

## 6. Onde o Hub deveria ajudar o StreamGate e ainda não ajuda

O StreamGate tem 60 cards abertos: 45 em planejamento, 6 em andamento e 9 em revisão. O gargalo dele é escolher o que anda junto, e isso o Hub deveria responder.

| # | O que falta | O que se viu | O que o Hub deve fazer | Onde |
|---|---|---|---|---|
| H1 | Conflito real de arquivos | Cards de lá usam pastas inteiras, `**` e `{a,b}`; o Hub compara texto exato. `apps/web/` e `apps/web/src/app/**` não colidem | Entender pasta, curinga e chaves, e contar card em revisão não gravado | P8 |
| H2 | Grupos que podem ir juntos | A divisão em frentes está sendo escrita à mão, num documento | Propor grupos sem conflito e dizer o que segura os outros | P8 |
| H3 | Arquivos que quase todos usam | Migrações e contratos aparecem em vários cards e travam tudo | Marcar por projeto os "arquivos de integração": aparecem no aviso, mas só um integrador os muda | P8, depois de H1 |
| H4 | Trabalhar em dois projetos | Criar e mover valem só para o projeto aberto; o outro exige trocar a tela ou usar o terminal | Receber o projeto em cada ação, sem mudar o que a pessoa está vendo | P10 |
| H5 | Pedido pronto por card | Montar o pedido do agente é cópia manual | "Copiar pedido" com card, objetivo, arquivos, fora de escopo, critérios e prova; serve para um grupo inteiro | Tela na leva 3 |
| H6 | Estado confiável do projeto | O arquivo de estado de lá está atrás dos cards e dos documentos | "Onde paramos" montado dos cards: feito, em andamento, esperando, próximo | J1, após P1 |
| H7 | Checagem que não pôde rodar | Os testes da API de lá dependem de vários serviços ligados | Separar "não rodou: falta o serviço X" de "falhou" | Card próprio, após P2 |
| H8 | Rodadas de revisão | O desenho de lá passou por várias rodadas, com pareceres soltos em documentos | Mostrar no card a rodada, o parecer e o que ficou aberto | J7, leva 3 |
| H9 | Card conferido contra o código | A conferência foi feita à mão e envelhece a cada gravação | Mostrar "conferido em" e avisar quando os arquivos mudaram depois | Após P8 |

**Enquanto isso não existe:** o Maestro cria e move cards do StreamGate pelo comando `hub.mjs` com `--root`, sem trocar o projeto da tela, e confere os arquivos de cada frente à mão com `**` e pastas em mente. Card de segurança do StreamGate não vira issue nem texto público.

**Ordem para ajudar mais cedo:** H1 e H2, depois H4, H6 e H7.

## 7. Fora de escopo

- Executar IA real, piloto do Gemini e testes de proteção: esperam a autorização do usuário.
- Passo a passo de cada ferramenta usada por um agente aberto em terminal.
- Editor, notebook, terminal no navegador e servir modelos.
- Metas numéricas definitivas: dependem de P4 e de duas semanas de uso.

## 8. Premissas e riscos

**Premissas**
- A pessoa começa quase tudo pela frase ou pela lista do que espera decisão. P4 e o uso confirmam.
- Os cards declaram arquivos verdadeiros.

**Risco que derruba o plano:** se os arquivos declarados não forem verdadeiros, "o que pode ir junto" erra com aparência de certeza. Card sem arquivos nunca entra em grupo, e o Hub avisa quando um agente mexe fora do que o card declarou.

**Outros riscos**
- Separar a interface enquanto outros a editam gera retrabalho. Por isso P9 é de um agente só.
- Doze jornadas ao mesmo tempo diluem o foco. Ordem de entrega: J5, J4, J2, J7, J1, J8; as demais depois.
- O cartão desta especificação saiu com @developer como dono. Decisão e documento são de @product-manager.
