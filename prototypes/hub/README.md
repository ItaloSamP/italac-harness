# Trama: marca e protótipo do Hub

Vinte e dois arquivos: Hoje, Sua vez (`Conferir`), Sessões, Quadro com backlog, Dividir entre IAs, Execuções, Experimentos, Agenda, Estudo, GitHub, Equipe, Projetos, Ajustes, Cartão e oito peças. Os dados são de exemplo.

**Regra desta rodada:** identidade nova, ferramentas preservadas. O Hub é backlog, quadro e monitor. A matriz abaixo diz onde ficou cada coisa.

## Rodada sete: o cartão resume, a janela explica

O cartão responde "preciso agir aqui?" sem abrir. A janela responde "o que é, em que pé está e o que eu decido?". **Abra** `Quadro.dc.html?exemplo=streamgate`.

| Onde | O que mostra |
|---|---|
| Cartão, sempre | Título, quem faz, **uma** linha de situação e no máximo um botão |
| A linha de situação | Nesta ordem: espera você, falhou, bloqueado, sem sinal, situação da coluna. Com agente, é o último passo: "Rodou os testes da fila, há 30 s". Sem passo: "Começou há 34 min, sem passo visto" |
| "A seguir" e "Em revisão" | Também o objetivo: a primeira frase do problema. Sem problema escrito, "Falta detalhar: o problema" |
| Conta de provas | "2 de 5 provados, 1 só dito", igual no quadro e na janela. "Só dito" não soma |
| Ordem de "Em andamento" | Quem espera você, quem tem agente, quem está parado. No alto da coluna, quantos têm agente |
| Cartão principal | A faixa mostra gravada, em andamento, falta e, em laranja, bloqueada ou esperando você |

**A janela, de cima para baixo:** topo com um botão principal, "Precisa de você", "Para quê", "Agora", subtarefas, "Pronto quando", "O que aconteceu", e ao lado o combinado e os ajustes. Seção vazia não aparece; problema, critérios e arquivos em falta aparecem como "Falta escrever".

- **Uma forma só:** a página inteira e a gaveta saíram. O endereço é `?cartao=<id>`; `Cartao.dc.html?id=<id>` leva a ele.
- **Bloqueada** diz o que segura, contando a cadeia inteira. **Gravada** diz o que entregou e o commit.
- **"Desde ontem, 18h"** abre o histórico do conjunto, já filtrado.
- **Simulador:** com `?ia=simulador` o botão diz "Simular" e avisa que nenhum arquivo muda.
- **Exemplo:** passos, entregas, commits, critérios e horários são inventados para mostrar o desenho.

## Rodada seis: Execuções responde o que está sendo feito

O dono viu a versão anterior em uso e não soube o que os agentes faziam. **Abra** `Execucoes.dc.html?exemplo=hub`: os trabalhos são os da tela que ele viu; horários, contagens e perguntas são de exemplo.

| Pergunta | Onde está a resposta |
|---|---|
| Algo espera por mim? | Primeira faixa: só pergunta feita à pessoa. Quem parou pedindo outro agente, ou bloqueado, fica no alto de "Terminou" |
| O que está sendo feito? | O título é o trabalho, nunca o agente. Sem cartão, é a descrição do despacho; sem ela, "Mexendo em" e o nome do arquivo |
| Dois iguais fazem o mesmo? | Cada agente diz a sua parte. Mesmo arquivo: aviso nos dois, que leva ao outro. Iguais ganham nº 1 e nº 2, e o número não muda quando um termina |
| Está andando? | "Último passo" e há quanto tempo. Em texto, só quando for verdade: "Sem passo novo há 14 min", "Só lendo há 20 min" |
| O que foi feito, o que falta? | Critérios do cartão: provado, só dito e o primeiro que falta, por nome |
| Como chego lá? | Uma janela por trabalho, com endereço próprio e todos os agentes do cartão no topo. Dela se vai ao cartão |
| Quem chamou? | O coordenador, no alto do projeto: desde quando foi visto, quantos agentes, última ação. Aparece também sem agente |
| E quem terminou? | Fica 24 h em "Terminou", com o que entregou e o próximo passo |

- **A lista só conclui; o detalhe abre.** Na lista ficam o desfecho, o último passo com a hora, o aviso que pede ação e a contagem de critérios. "Para quê", a parte de cada agente, o critério que falta, o texto da entrega, duração e consumo aparecem ao abrir. Onde a tabela acima diz que algo está na lista e é um desses, vale esta regra.
- **Quem roda nunca some.** Com alguém trabalhando não há "Mandar para revisão", na lista, na janela nem no cartão; há a frase "Pronto para revisão quando o @designer terminar". "Já encerrei" só existe em "Sem sinal", com confirmação.
- **Traço dos últimos 30 minutos:** só na janela, com legenda à vista. Saiu da lista.
- **Celular:** números em uma linha que rola, abas em menu, uma espera e "Mais 1", cada agente em uma frase corrida.
- **Estados**, no alto do exemplo ou pelo endereço: `caso=reiniciado`, `caso=leitura`, `estado=vazio|carregando|caiu`, `textos=nao`, `provavel=1`, `ia=nenhuma`. "Bloqueado" e "Terminou sem dizer o resultado" estão na faixa "Terminou". `caso=leitura` desliga Delegar, a resposta e as ações do cartão, com o motivo à vista.
- **UPL-12** mostra só código e contagem: é assunto de segurança e esta pasta vai para o repositório.
- **"Com" e "Sem, como hoje":** com e sem os textos curtos que o gancho só envia com o sim do dono.
- **Responder** (`Pergunta.dc.html`): a mesma caixa na janela de quem terminou e na janela do cartão. Pergunta, opções, outra resposta e um botão que diz para onde vai ("Responder e chamar o @ai-engineer"; sem IA autorizada, "Copiar resposta para o terminal"). Depois mostra o que foi respondido, grava no histórico do cartão e dá para desfazer. Não abre o Delegar.
- **Conferir:** `node provas/execucoes.cjs 1440` e `390` (só no computador do protótipo; ver "Provas").

## Rodada cinco: um cartão principal guarda as subtarefas

Base: `.specs/docs/feature-requirement-hub-subtarefas.md`. A identidade é a da rodada quatro. **Abra** `Quadro.dc.html?exemplo=streamgate`, ou "Ver exemplo com subtarefas" no Quadro. Títulos e famílias são os do quadro da v2; agentes, estados e perguntas são de exemplo. Assunto de segurança aparece só pelo código.

| O que ver | Como |
|---|---|
| Antes e depois: 70 cartões viram 12 | "Mostrar subtarefas soltas" devolve o quadro de antes e fica lembrado por projeto |
| O cartão conta tudo sem abrir | Dois fios na borda; a faixa conta subtarefas; quem trabalha dentro; só o aviso mais grave. Clicar no aviso abre direto na subtarefa |
| Uma janela só | Trilha "Quadro › Principal › Subtarefa". Esc sobe um nível e devolve o foco; × fecha tudo; ← → passam entre irmãs. Confirmação e prova tomam o lugar da janela, nunca abrem por cima |
| Etapa calculada | O principal não se arrasta de etapa. Soltar em "Em andamento" mostra o que pode começar dentro dele. Concluir pede todas gravadas, o critério do conjunto provado e o seu aceite |
| Arrumar o que existe | "Agrupar cartões", uma família por vez; "Mover para dentro de…", "Virar principal" e "Dividir em subtarefas", com Desfazer |
| Pedido grande | Delegar, "Ver as subtarefas": junte, tire ou renomeie antes de aceitar. Nasce um cartão só |

**Escolhido na rodada sete:** janela e, no computador, subtarefas em cartões. No celular elas viram lista. Esc no registro de uma execução volta ao cartão.

Ainda não: recusa de cartão solto criado por agente, "Virar critério" e o quadro do próprio Hub reagrupado. A divisão da frase em subtarefas é uma regra simples do navegador, não uma IA.

## Rodada quatro: fluxos de ponta a ponta

As telas já existiam; faltava uma levar à outra. **Passo** é um clique, um atalho ou um campo preenchido. "Antes" é a rodada três, percorrida no navegador com a mesma régua. Avançar a demonstração não conta.

| Jornada | Antes | Agora | O que mudou |
|---|---|---|---|
| 1. Delegar em uma frase e abrir o trabalho | 5 | 4 | O aviso traz "Acompanhar". Hoje tem um campo só; "Só perguntar" abre conversa |
| 1. Aprovar critérios propostos | não fechava | 2 | O agente propõe, você aprova ou muda |
| 1. Ver 3 provas, aceitar e gravar | 11 | 6 | A prova abre ao lado do critério; setas passam. Depois de gravar, a tela diz o que destravou |
| 1. Devolver | 1, sem motivo | 3, com motivo | Mais passos de propósito: sem motivo o agente repete o erro |
| 2. Resolver duas decisões, a partir de Hoje | 2 | 2 no bloco, 3 na fila | A fila traz recomendação e o que acontece sem resposta. Dá para adiar |
| 3. Pedir algo grande, ver o plano, autorizar e começar | 6 | 6 | Pedido grande sugere a divisão sozinho |
| 3. Juntar as partes e abrir a prova | sem saída | 3 | Terminava sem botão, e pedido sem critério nunca podia ser aceito |
| 3. Começar três frentes sem conflito | não existia | 4 | "O que pode ir junto", no Quadro |
| 4. Guardar uma ideia, de qualquer tela | 4, no projeto errado | 3 | N, frase, Ctrl Enter. Sem projeto reconhecido, fica "Sem projeto" |
| 4. Transformar a ideia em trabalho | 9 | 7 | Só aparece o que falta; a próxima vem sozinha |
| 4. Guardar um tema de estudo | não existia | 3 | Vira pedido de material ou horário na Agenda |
| 5. Trocar de projeto e voltar ao cartão que lia | 3 | 2 | O aviso oferece "Continuar em…" |
| 5. Trocar de ambiente com projeto filtrado | tela vazia | 1 | Cada ambiente lembra o próprio projeto |

### Regras que valem nas telas

- Toda espera diz o que falta, de quem é a vez e o que fazer. Sem prova, "Aceitar" fica desligado com o motivo.
- "Não pôde rodar" tem contorno aberto e diz o que faltou. "Falhou" segue em laranja.
- Nenhuma tecla solta grava, publica, envia ou apaga. Gravar confirma com o foco em "Ainda não".
- "O que pode ir junto" trata pasta dentro de pasta e `{a,b}/**` como conflito. Cartão em revisão ou pronto segura os arquivos até ser gravado. Cartão sem arquivos não entra.
- Atalhos: os da especificação, listados em Ajuda. `Espaço`, `1` e `2` só agem dentro da revisão de estudo.

### Dois ajustes pedidos pelo dono

- **Execuções:** agente aberto num terminal não tem mais "Parar". Tem "Onde está", que diz a pasta e permite tirar da lista.
- **Quadro:** os quatro avisos viraram uma faixa, com "Mais 3" e "Uma por uma". A legenda foi para o pé da tela. As colunas sobem cerca de 115 px em 1440.

### Identidade: o tear como língua do produto

| Onde | O que mostra | Por quê |
|---|---|---|
| Sua vez, à esquerda | A fila é o tear. Decisão tomada vira fio liso; só o gravado com prova vira tecido | O desenho não premia clique, só fato provado |
| Etiqueta da peça | Ao aceitar: uma faixa por critério, no ponto de quem fez, com ponto cruz onde a prova é sua | Cada trabalho ganha uma marca feita dos próprios dados |
| Tecido do mês | Uma peça por cartão, clicável, no lugar de quadrados iguais | Mostra quem fez o quê e abre a prova |
| O que pode ir junto | Fios cheios lado a lado; pontilhado com nó para quem está preso | Conflito se vê antes de ler |
| O dia em ordem | Quatro passadas: decidir, conferir, estudar, começar | A próxima ação fica à vista |

Movimento novo: um só, de meio segundo, quando a peça fecha. "Parar o movimento" o desliga.

### Diferenças para a especificação das jornadas

Feito: os sete itens pedidos para esta rodada. Ainda não:

- Setas para mudar o dia de um compromisso na Agenda.
- "Desde a última visita" usa hora fixa de exemplo.
- Os tempos em segundos não foram medidos: o runtime do protótipo não representa o produto.

## Rodada três: andamento

Ordem combinada a partir da comparação com o Hub atual. "Feito" quer dizer desenhado e clicável no protótipo, com dados de exemplo. Nada aqui grava no disco nem executa.

| # | Item | Situação |
|---|---|---|
| 1 | Passe de sobriedade | Feito. Fio fino na cor do ambiente; faixas lisas, o tecido grande só em "Trama fechada"; alertas em linhas; Equipe e Execuções em lista; lançadeira corre duas vezes e descansa. O jogo ficou em progresso e marco: faixa por critério, tecido do mês em Hoje, horas por matéria |
| 2 | Delegar com "Detalhar" e gaveta completa | Feito. A ficha (`Ficha.dc.html`) fica na janela do cartão |
| 3 | Painel das IAs e estados de autorização | Feito: `Ajustes.dc.html?s=ias`. Claude por projeto, Gemini por cartão |
| 4 | Quadro no volume real, busca e frente | Feito: `Quadro.dc.html?volume=1` (71 cartões) |
| 5 | Demais itens perdidos ou piores | Feito, menos o que está em "O que ainda falta" |
| 6 | Leitor de prova | Feito, com capturas desenhadas no lugar das reais |
| 7 | Tela Estudo | Feito, primeira versão |
| 8 | Importar `.ics` | Feito: Agenda, Importar .ics. Mostra o que entra, o que repete e o que fica de fora |
| 9 | Primeira visita e ajuda | Feito: `Hoje.dc.html?primeira=1` e Ajuda (tecla ?, paleta, Ajustes, menu Mais) |
| 10 | Diário por dia | Feito: `Agenda.dc.html?vista=dia`, com nota sua e cópia em texto |
| 11 | Experimentos de dados e prompts | Feito: `Experimentos.dc.html`, contra uma base, com falha à vista e duas rodadas lado a lado |
| 12 | Comparar duas IAs | Feito: em Sessões, na conversa ou já na pergunta |

### O que ainda falta

Fora desta rodada, com motivo:

- Passo a passo ao vivo de agente aberto em terminal: depende de gancho novo, que pede autorização do dono.
- Medida de desempenho: o runtime do protótipo não representa a implementação.
- Das carências que nem o Hub atual nem o Trama cobriam, na comparação: responder ao agente pelo Hub está desenhado, com opções e resposta livre, mas a resposta livre ainda não tem rota no servidor; captura de ideia sem projeto usa o Delegar (tecla N); ler documentos e buscar no conteúdo deles não foi desenhado; cópia de segurança do calendário também não.

### Sete pontos que a matriz anterior dava como prontos e não estavam

| Ponto | Agora |
|---|---|
| Tecla N | Abre Delegar |
| Paleta: sincronizar, começar sozinho, console, delegar | Os quatro comandos existem |
| Saída do erro da checagem | No ícone do topo, na ficha do cartão e em Hoje |
| Prévia de issue sem cartão | Abre, com anterior, próxima e link |
| Filtro por repositório e busca no GitHub | Existem |
| Concluir, matéria e notas na agenda | Existem |
| "O Claude começa na hora" | Só em projeto autorizado; o servidor atual ainda recusa todos |

## Para que serve

O Hub é onde uma pessoa que estuda, trabalha com dados e constrói com IA vê a equipe de agentes trabalhar, delega em uma frase, decide o que só ela decide e organiza o próprio tempo.

- **Resolve:** agentes espalhados em terminais, "pronto" sem prova, decisão esquecida, agenda separada do trabalho.
- **Promete:** o que aparece como feito tem prova. O que é só palavra do agente aparece diferente.
- **Não é:** substituto do GitHub (só traz issues e revisões e leva cartões), editor de código, gestor de time humano, loja de ferramentas.

## A marca

**Nome proposto: Trama.** Trama é o fio que atravessa os outros e segura o pano. É também o enredo de uma história. E *harness*, no tear, é a peça que levanta os fios para o tecido se formar: o nome já estava no produto. O nome é decisão do dono; trocar o nome não muda o sistema visual.

**Elemento que identifica: o pano.** Todo trabalho é um tecido que cresce. Ele não enfeita, ele informa:

| O que se vê | O que quer dizer |
|---|---|
| Cor | Ambiente: anil é Trabalho, açafrão é Estudo, cochonilha é Pessoal |
| Desenho do ponto | Qual dos 16 agentes fez |
| Cada faixa | Um critério de pronto |
| Trama fechada | Provado: o Hub viu a prova |
| Ponto cruz | Confirmado por você, à mão |
| Tracejado | Só dito pelo agente |
| Fios soltos na vertical | Falta fazer |
| Fio caído | O agente parou de dar sinal |
| Lançadeira correndo | Chegou sinal do agente há pouco |

Laranja (urucum) só aparece quando algo precisa da pessoa. Nenhuma outra coisa usa essa cor.

**A metáfora fica no desenho, nunca no texto.** Botões e títulos usam palavras comuns: Hoje, Quadro, Começar, Aprovar.

**Ourela.** Um fio fino na borda da janela, na cor do ambiente. Trocar de Trabalho para Estudo muda o fio, os números e o conteúdo.

### Regras de sobriedade

O Backlog é a referência. O jogo aparece em progresso e marco, e some onde atrapalha a leitura.

- Faixa de critério lisa em tamanho pequeno: cheia é provado, contorno é dito ou confirmado. O ponto tecido só na marca do agente e em "Trama fechada".
- Laranja em um fio por aviso, nunca em fundo de bloco. Avisos em linhas curtas.
- Listas para equipe e execuções; sem mostruário.
- Movimento com fim: a lançadeira corre duas vezes e descansa. "Parar o movimento" em Ajustes desliga tudo.
- Marcos saem de fato provado: critério com prova (tecido do mês), hora estudada (faixa de 5 horas), pergunta revista. Sem pontos por abrir, sem punição, sem ranking.

**O tear do dia (Hoje).** Uma linha é você, as outras são os agentes. O pente marca a hora. Dá para ver o que a equipe fez enquanto você estava na aula.

### Tokens

Fonte: `project/Base.dc.html`.

| Papel | Escuro | Claro |
|---|---|---|
| Fundo (madeira do tear) | `#17110E` | `#DEDCD3` |
| Superfície | `#211915` | `#F4F3EE` |
| Texto (algodão) | `#F6EDDF` | `#1D1512` |
| Trabalho (anil) | `#8FA8FF` | `#2F47B8` |
| Estudo (açafrão) | `#F4B93A` | `#855600` |
| Pessoal (cochonilha) | `#F58AB0` | `#A92258` |
| Precisa de você (urucum) | `#FF7A4D` | `#AE3608` |

Menor contraste de texto medido: 5,8 no escuro e 4,6 no claro.

- **Letra:** Sofia Sans Extra Condensed 700/800 em títulos, Sofia Sans em texto, Spline Sans Mono só em caminho e comando. As três têm licença aberta. No Hub real os arquivos ficam em `hub/web/fonts`, porque ele funciona sem internet.
- **Forma:** canto de 3 px, sem sombra em cartão, fios de 3 px no lugar de caixas. Texto mínimo 13 px.
- **Movimento:** só com causa e com fim. Com movimento reduzido, ou "Parar o movimento", tudo para.

## Referências

| Referência | O que ficou | O que recusei |
|---|---|---|
| [Rascunhos de tecelagem](https://schachtspindle.com/blogs/faqs/what-is-a-weaving-draft-and-how-do-i-use-it) | Grade em que cada quadrado diz qual fio passa por cima: é dado e desenho ao mesmo tempo | Visual artesanal, textura fotografada |
| [Painéis de sala de controle](https://www.isa.org/web/acom/article/the-high-performance-hmi) | Fundo quieto, cor forte só para o que pede ação, visão geral antes do detalhe | Aparência industrial, mostradores |
| [Diagramas ferroviários iluminados](https://didcotrailwaycentre.org.uk/article.php/680/more-about-swindon-panel) | O desenho acende conforme o fato acontece | Copiar trilhos e luzes |
| [Painéis de vários agentes](https://flaviocopes.com/ai-glossary/agent-dashboards/) | "Precisa de você" como lista própria, separada de quem trabalha | Parede de terminais |
| [Planejadores diários](https://www.asianefficiency.com/schedule-management/sunsama-review/) | Tarefa e compromisso no mesmo dia, sem pontos nem medalhas | Ritual obrigatório de manhã |
| ui-ux-pro-max | Movimento com causa, foco visível, alvos de 44 px, esqueleto de carga | A paleta vermelha e a letra manuscrita que o motor sugeriu |

## Matriz de paridade

Tirada do código e do Hub aberto, e conferida contra as 158 linhas da comparação de 26/12. Situação: **fica**, **muda** (outro lugar), **junta** (vira parte de outra), **falta**.

### Telas e moldura

| Hoje no Hub | Situação | Onde está |
|---|---|---|
| Visão geral | fica | **Hoje**, com blocos que a pessoa escolhe |
| Quadro | fica | **Quadro** |
| Fila de demanda | junta | **Quadro, modo Backlog**, com Construir, Revisar e Gravar |
| Agenda de cards e Calendário & Rotina | junta | **Agenda**: camadas Meu tempo e Equipe, semana e mês |
| Agentes & Incidentes | junta | **Execuções > Equipe** |
| GitHub Inbox | fica, nos dois sentidos | **GitHub** |
| MCPs & Packs | muda | **Ajustes**: Ferramentas e Pacotes |
| Projetos, trocar projeto | muda | Seletor no topo, vale para todas as telas; **Gerir projetos** dentro dele |
| Console no rodapé | muda | **Execuções**, gaveta de registro e janela fixada no pé |
| Auto-executar | muda | Botão no Quadro, Ajustes e paleta |
| Luz dos gates | muda | Ícone no topo quando algo falha; bloco em Hoje; Ajustes |
| Selo Conectado / Reconectando | muda | Só aparece quando cai |
| Multi-AI n de 4 | muda | **Execuções > IAs e cota** |
| Botão Inbox | muda | Menu GitHub |
| Nova tarefa, tecla N | muda | **Delegar**, botão e tecla N |
| Ctrl K, tecla M, atalhos | fica | Paleta; M move o cartão com foco; ? lista os atalhos |
| Tema claro e escuro | muda | Ajustes e paleta (saiu do topo, para caber) |
| Recolher menu lateral | sai | Não há menu lateral |
| Faixa de problema no quadro | fica | `?estado=quebrado` |

### Visão geral

| Hoje no Hub | Situação | Onde está |
|---|---|---|
| Cartões de número | fica | Resumo em números; cada um abre a lista |
| Pipeline por etapa, comitadas e publicadas | fica | Linha de contagens abaixo do resumo |
| Em execução, Ver log, Parar | fica | Bloco Rodando agora; gaveta Rodando; Execuções. Parar só no que o Hub abriu |
| Aguardando você | fica | O que espera você |
| Gates: rodar um, todos, saída do erro | fica | Gaveta Checagens e Ajustes |
| Incidentes | muda | Contador em Hoje; lista em Equipe |
| Atividade observada, com Desfazer | muda | Desde a última visita; Desfazer no histórico do cartão |
| Melhorias: cópia do harness, incidente vira card | muda | Projetos; Equipe, "Pedir correção" |

### Quadro e cartão

| Hoje no Hub | Situação | Onde está |
|---|---|---|
| Pipeline de 4 colunas, "Pronto para começar" | fica | Modo Quadro |
| Unificado, Dois Quadros, Agendado e A Corrigir | junta | **Modo Etapas** (sete colunas, com Gravado) e Backlog |
| Chips rápidos e filtros, por frente, épico ou marco | fica | Filtros (com Frente), busca no topo, chip de correções |
| Canceladas, arquivadas | muda | Filtros, "Fora do quadro" |
| Arrastar, adição rápida, menu do cartão | fica | Inclui anotar e Enter, gravar, publicar, corrigir, arquivar |
| Divergências com o Git | fica | Aviso no Quadro; Projetos e Ajustes |
| Conflito: arquivo mudou fora do Hub | fica | Ficha do cartão "Avisos dentro do aplicativo" |
| Prévia com anterior e próximo | fica | Gaveta |
| Etapas do ciclo; falta, quem age | fica | Topo da ficha |
| Problema, prova esperada, fora de escopo, abordagem | fica | Ficha, "Pedido", com checagem de 7 itens |
| Arquivos em escopo, editável | fica | Ficha, "Escopo" |
| Critérios e prova | fica | Ficha; "Ver a prova" abre captura, mudança, tabela ou saída |
| Evidências vistas pelo Hub | fica | Ficha, "Visto pelo Hub" |
| Dependências e o que destrava | fica | Ficha, "Ligações" |
| Linha do tempo com Desfazer | fica | Ficha, "Histórico" |
| Tipo, tamanho, etiquetas, tarefa mãe (agora "Dentro de"), ambiente | fica | Ficha, "Classificação" |
| Executar, comitar, bloquear, arquivar, cancelar, copiar comando | fica | Rodapé e "Mais ações" |

### Criar, executar e acompanhar

| Hoje no Hub | Situação | Onde está |
|---|---|---|
| Formulário completo de nova tarefa | muda | **Delegar > Detalhar antes de começar**, com riscos e prévia |
| Console: execução, nível, busca, copiar, parar | fica | Gaveta: Só erros, Só checagens, busca, copiar |
| Etapas: amplificar, decompor, executar, checar | fica | Gaveta de registro e ficha |
| Seguir o fim do log | fica | "Seguir o fim"; as linhas novas são de demonstração |
| Atribuir agente e IA, agendar, arrastar para o dia | fica | Delegar, ficha, Agenda |
| Custo e tokens (não existia) | novo | Histórico e IAs e cota; o que não vem aparece como não informado |

### Agenda, equipe, GitHub e ajustes

| Hoje no Hub | Situação | Onde está |
|---|---|---|
| Mês | fica | Agenda, Mês |
| Criar, concluir, apagar, enviar ao quadro, matéria, notas | fica | Agenda |
| Não agendadas, com busca | fica | "Ainda sem data" |
| Agente: modelo, ferramentas, regras, método, tarefas | fica | Equipe, gaveta. Regras e método são resumo de demonstração |
| Incidentes: chave, camada | fica | Equipe |
| Issues de todos os repositórios, filtro, busca, prévia, abrir no GitHub | fica | GitHub. Os outros repositórios são exemplo |
| Publicar issue, fechar, pull request | fica, desenhado | Sempre com o texto antes |
| Navegar pastas, novo projeto, pacotes, presets, MCPs | fica | Projetos; Ajustes |
| Servidor MCP criado à mão | fica | Ajustes, Ferramentas |
| Paridade das regras, reverificar as IAs | fica | IAs e cota |
| Arquivar e expirar sozinho | fica | Ajustes, Quadro e Git |

### Recursos novos, que o Hub atual não tem

| Recurso | Onde está | Limite honesto |
|---|---|---|
| Importar grade e compromissos `.ics` | Agenda, Importar .ics | Lê o arquivo de verdade no navegador. Entende data, hora e repetição semanal; repetição diária, mensal, anual ou de duas em duas semanas fica de fora e é contada. O fim da repetição e o fuso nomeado não são guardados |
| Diário por dia | Agenda, Diário | Hoje e ontem com o detalhe dos cartões; antes disso, só a contagem de entregas do exemplo |
| Primeira visita | `Hoje.dc.html?primeira=1` | Três passos, sem marca de concluído: o protótipo não sabe o que a pessoa já fez |
| Ajuda | Tecla ?, paleta, Ajustes e menu Mais no celular | Como ler a tela e atalhos |
| Experimentos com avaliação | Equipe de agentes, Experimentos | Números de exemplo. Pedir um novo passa pelo Delegar; nada é medido no protótipo |
| Comparar duas IAs | Sessões | Respostas de exemplo. O Gemini pede a mesma autorização de uma sessão |

### Janelas que pedem confirmação

Enviar commits, gravar no Git, criar issue, fechar issue, ligar "Levar cartões", mandar para revisão sem prova, parar agente, bloquear e cancelar. As que saem do computador não têm "Desfazer" e o foco começa em "não".

## Como a tela mostra só o que se quer ver

- **Hoje** tem 11 blocos. Seis vêm ligados; a pessoa escolhe em "Escolher o que aparece".
- **Cartão** abre em janela no centro. Cada linha é um resumo; abrir é escolha.
- **Filtros** ficam num botão. Só o filtro ligado aparece na tela.
- **Tear do dia** é compacto e amplia a pedido. Passar o mouse ou focar um bloco diz projeto, horário e resultado.
- **Mais de 5 agentes** deixam de ser colunas e viram linhas por projeto.

## GitHub nos dois sentidos

- **Toda issue aberta aparece**, com ou sem responsável, mesmo com os interruptores desligados. Repositório e número identificam a issue: um cartão por issue, nunca dois. Se já existe cartão, a linha mostra o estado dele; se não, "Criar cartão".
- Dois interruptores por projeto, **desligados até a pessoa ligar**: Trazer issues e Levar cartões. Na demonstração, só o Painel de vendas está ligado.
- Levar mostra, antes de cada criação, o repositório, se é público e o texto exato. O que nunca vai: caminhos do computador, registros e conversas.
- Cartão marcado como segurança, ou que fale de senha, chave, segredo ou brecha, fica em "Ficam só aqui" e não tem botão de envio. A leitura por palavra é rede de proteção; a marca no cartão é que manda, e o servidor precisa recusar também.

## Várias IAs e sessões

Segue `.specs/docs/spec-hub-multi-ai.md`. O Claude, marca cheia, coordena sempre. As outras IAs, marca contornada, apoiam. Cor continua sendo ambiente e ponto continua sendo especialista.

**Conversar (`Sessoes.dc.html`).** Em Hoje há uma linha para começar: escreva, escolha IA e projeto. A sessão só lê. Dela sai um cartão ou uma divisão. "Levar comigo" deixa a conversa no pé de qualquer tela.

**Dividir (`Dividir.dc.html`).** Um tear que abre em fios e fecha de novo.

1. **Plano.** Cada parte diz IA, modelo, esforço, arquivos, o que espera e como provar. Tudo se edita. São barrados: mesmos arquivos ao mesmo tempo, círculo, mais de 6 partes, cartão de segurança fora do Claude.
2. **Autorização.** Diz quem recebe, o que vai, o que não se sabe, e **o que vai valer nesta execução** ao lado do que o `agy` faz com a configuração da pessoa: lá ele roda comandos sem perguntar, até docker. O botão de autorizar só aparece depois do teste de proteção passar nesta versão. Se falhar, o Gemini fica travado. Vale para um cartão.
3. **Andamento.** Uma linha por parte e um console por IA, até 4, sem travar a tela. Mostra recusas. A instrução escrita vai quando o turno acaba. "Abrir no terminal" abre o programa real em outra janela e pausa a automação até "Recolher resultado".
4. **Revisão.** O Claude aprova, devolve com motivo ou descarta, e junta no ramo do cartão. A pessoa pode discordar. No fim o cartão vai para revisão; o ramo main só muda quando ela grava.

Falha para só a parte. Cota do Gemini acabou: esperar, ou passar para o Claude. Cota do Claude acabou: as partes rodando terminam e esperam; ninguém assume o lugar dele.

| Falta no Hub | Fatia da especificação |
|---|---|
| Recusar no servidor toda IA sem autorização; estado, modelos e cota | S1 |
| Configuração por execução, ambiente limpo, conversa, passos ao vivo, histórico em disco | S2 |
| Cópia por parte e conferência da mudança | S3 |
| Autorização e teste de proteção | S4 |
| Console, próxima instrução, abrir no terminal, recolher | S5 |
| Parte que muda arquivo, revisão do Claude, junção | S6 |
| Plano de divisão | S7 |
| **Sessão sem cartão** | **Não está na especificação.** Precisa de execução só leitura ligada a um projeto, com conversa guardada fora do Git |
| Cota do Claude e do Codex | Sem fonte: a tela diz que não lê |

## Resposta ao julgamento da etapa 1

| Pedido do crítico | Feito |
|---|---|
| Confirmar envio público, sem "Desfazer" | Janela única em Hoje, Quadro, Cartão e gaveta |
| Ao vivo só com dado que existe | Padrão: início, tempo, arquivos que mudaram na pasta, onde foi aberto, sem sinal. O passo a passo é variante rotulada |
| "Esperam você" na primeira tela | Ao lado do tear em 1440, antes dele em 390 |
| Tear compacto, títulos ao focar, cheio e contornado | Feito, com legenda |
| Parar, sem sinal, 8 ou mais | Feito. Quem foi aberto num terminal: o Hub diz que não consegue parar e mostra onde está |
| Quadro: 4 no selo, 4 vistos; faixa fina com "2 de 5"; legenda na primeira visita | Feito |
| Revisão sem prova avisa; "Confirmado por você" diferente | Feito: lista o que falta; ponto cruz e moldura |
| Agenda sem fitas de agentes | Trocadas por "4 agentes agora" |
| Delegar: agente, ambiente, projeto, compromisso, qual IA, sem projeto | Feito |
| Em Pessoal o selo dizia 4 e a frase três | O selo conta o ambiente escolhido; ponto laranja nos outros ambientes |
| Sem IA configurada | `Ajustes.dc.html?s=ias&ia=nenhuma` |

Diário por dia, primeira visita e ajuda, que faltavam naquela etapa, estão em "Recursos novos".

## O que o servidor ainda não entrega

| Necessidade | Situação |
|---|---|
| Agentes rodando em todos os projetos | Falta `GET /api/live`. `agent_start` e `agent_finish` já são gravados, na pasta da sessão |
| Projeto e cartão do agente | Muitas vezes `taskId` vem vazio. Sem isso: "sem cartão" ou "projeto não identificado" |
| Arquivos que mudaram | `files_changed` é por pasta, não por agente. A tela diz "na pasta" |
| Passo a passo | Precisa de gancho por ferramenta. Exige autorização do dono |
| Parar agente de terminal | Não existe. `POST /api/runs/:id/stop` só vale para o que o Hub abriu |
| Histórico de execuções | `/api/runs` vive na memória e some ao reiniciar. Precisa gravar em disco, com motivo do erro e cartão |
| Entregas por dia, taxa de acerto, tempo médio | Calculáveis dos eventos e do histórico, quando ele for gravado |
| Rodar em hora marcada | `schedule` guarda dia, agente e destino. Falta hora, repetição e um relógio no servidor que comece. Só roda com o Hub aberto |
| Ordem do backlog arrastada | Conferir a gravação da ordem manual; a fila já aceita ordem manual |
| GitHub, trazer | Hoje só lê e importa a pedido. Falta buscar todas as abertas do projeto, sem filtro de responsável, buscar sozinho, a chave por projeto e ligar por repositório e número |
| GitHub, levar | Não existe: criar issue, fechar, guardar o número no cartão, recusar cartão sensível no servidor |
| Enviar commits (push) pelo Hub | Não existe rota. A confirmação tem de valer no servidor, com os commits exatos |
| Pull request | Aparece como "em breve" no Hub. Falta tudo |
| Resposta livre entregue ao agente | Falta rota |
| Devolver com motivo | O motivo precisa ser gravado no cartão e entrar no pedido seguinte |
| O que pode ir junto | A comparação atual usa o texto exato do caminho; precisa entender pasta, curinga e chaves, e contar cartão ainda não gravado |
| "Não pôde rodar" | A checagem precisa separar falta de programa ou serviço de falha do código |
| Adiar decisão, temas de estudo | Falta guardar a data e a lista |
| "Confirmado por você" | Falta guardar quem deu a prova |
| Compromisso que se repete, prazo sem hora | Falta no calendário |
| Ambientes iguais | Cartão usa `work/company/personal`; calendário usa `work/study/personal`. Falta ambiente no projeto |
| "Sem projeto" | Precisa de uma pasta padrão |
| Sugestão pela frase | Regra simples no navegador; não usa IA |
| Blocos de Hoje, última visita, rascunho | Navegador resolve |
| Ferramentas e pacotes da demonstração | Nomes de exemplo; a lista real vem do catálogo do Hub |

## Provas

Em `provas/`, no runtime real do formato (`support-real.js`). **A pasta não vai para o repositório:** existe só no computador onde o protótipo é feito. Em uma cópia baixada, o protótipo abre e é clicável, e estes comandos não rodam.

| Comando | Confere |
|---|---|
| `node telas.cjs 1440` e `node telas.cjs 390` | Telas abrem, sem erro de console, sem rolagem lateral, texto de 13 px ou mais, alvo de 44 px no celular, controles com nome |
| `node fluxos.cjs` | Fluxos das telas, confirmações, arrastar, teclado, os itens da rodada três, estados vazio e claro, 1024/768/320, movimento reduzido, contraste |
| `node jornadas.cjs 1440` e `node jornadas.cjs 390` | As cinco jornadas do gatilho ao fim, com a contagem de passos |
| `node familias.cjs 1440` e `node familias.cjs 390` | Cartão principal e subtarefas: estados calculados, janela única, trilha, Esc, foco, agrupar, mover, as regras da rodada sete, 1024/768/320 |
| `node execucoes.cjs 1440` e `node execucoes.cjs 390` | Execuções e o trabalho de um agente: agrupamento, avisos, janela, endereço, ligar e criar cartão, com e sem os textos do gancho, estados |
| `node canvas.cjs` | Toda tela está no `canvas.json` |

Se o Playwright estiver em outro lugar, aponte com a variável `PLAYWRIGHT`.

Endereços úteis: `Execucoes.dc.html?exemplo=hub` (some `&textos=nao`, `&provavel=1`, `&abre=agente:developer-15.20`), `Quadro.dc.html?exemplo=streamgate` (some `&soltas=1`, `&muitas=1`, `&cartao=sg-processamento`; `?exemplo=0` sai), `Conferir.dc.html`, `Conferir.dc.html?fila=detalhar`, `Quadro.dc.html?abre=juntos`, `Hoje.dc.html?ia=nenhuma`, `Estudo.dc.html`, `Quadro.dc.html?volume=1`, `Quadro.dc.html?modo=etapas`, `Agenda.dc.html?vista=mes`, `Ajustes.dc.html?s=ias`, `?estado=quebrado`, `?limpo` (recomeça), `?estado=vazio|carregando|caiu`, `?tema=claro`, `?amb=estudo`, `Quadro.dc.html?cartao=telas-entrada`, `Quadro.dc.html?modo=backlog`, `Execucoes.dc.html?agentes=12`, `GitHub.dc.html?github=fora`, `Dividir.dc.html?passo=3`, `Dividir.dc.html?prot=falhou`, `Experimentos.dc.html?tipo=prompts`, `Agenda.dc.html?vista=dia`, `Agenda.dc.html?importar=1`, `Hoje.dc.html?primeira=1`. O estado fica em `localStorage`, chave `trama.demo.1`.
