# Um cartão principal guarda as suas subtarefas (2026-12-29)

**Produto:** Harness Hub, futuro Trama. **Para:** protótipo hoje; depois @tech-lead.
**Base:** leitura do código, dos dois quadros e do protótipo. Nada foi executado.
**Nomes:** *cartão principal* é o que aparece no quadro. *Subtarefa* é um cartão que vive dentro dele. *Critério* é um item de lista dentro de qualquer cartão.

## 1. Problema

Quem toca vários projetos com agentes abre o quadro para saber o que anda e o que espera decisão. Hoje cada conserto e cada etapa vira um cartão do mesmo tamanho que uma entrega grande.

| Medida (lida nos arquivos dos quadros) | Hub | StreamGate |
|---|---|---|
| Cartões no quadro | 18 | 70 |
| Ainda não começados | 1 | 45 |
| Com cartão-mãe, entre os visíveis | 0 (os 4 que têm estão arquivados) | 2 |
| Com dependência escrita no arquivo, entre os visíveis | 0 | 44 |

As ligações entre tarefas existem, mas como dependência ("vem depois de"), não como composição ("faz parte de").

| O que já existe | O que falta |
|---|---|
| Cartão pode ter mãe, criado junto com as filhas | O quadro mostra mãe e filhas soltas, lado a lado; a filha só ganha a marca "sub" |
| O detalhe lista as subtarefas | Só o código de cada uma, sem estado e sem abrir |
| A mãe vai a "Em andamento" quando uma filha começa, e a "Em revisão" quando todas chegam lá | Nunca volta se uma filha é reaberta ou criada depois. Filha cancelada impede a mãe de avançar. Se a mãe não puder mudar, ninguém é avisado |
| A mãe fica fora da fila de execução | Os arquivos que ela declara ainda seguram cartões de outras famílias |
| Cartão terminado é arquivado após 7 dias, e apagado 30 dias depois | Filha arquivada some da conta da mãe, e o progresso fica errado |
| Aceita qualquer profundidade | Não confere se a mãe existe nem se há círculo. O estado sobe um nível só |

**Sucesso:** o quadro cabe na tela, e nenhuma espera ou agente some por estar dentro de um cartão. Sinais: de 88 para 19 cartões à vista (seção 6); "o que espera por mim?" respondido sem abrir cartão; subtarefas criadas soltas, por semana: **TBD**, contar após duas semanas de uso.

## 2. Decisões

**D1. O que vira o quê.** Aplicar em ordem e parar no primeiro "sim":

| Pergunta | Resultado | Exemplo real |
|---|---|---|
| Cabe no mesmo agente, nos mesmos arquivos e na mesma gravação de um cartão aberto? | **Critério** | Ajuste pedido pelo revisor |
| Serve a uma entrega que já tem cartão, mas precisa de agente, arquivos, prova ou espera próprios? | **Subtarefa** | T1a servidor e T1b tela |
| Sozinho, entrega algo que o dono usaria, aceitaria ou anunciaria? | **Cartão principal** | "Acompanhamento ao vivo confiável" |

Revisão, checagem e gravação nunca são cartão: são etapas dele. Trabalho com uma parte só é um cartão simples, sem subtarefa.

**D2. Dois níveis de cartão, mais os critérios.** Principal → subtarefa → critérios. O "e assim por diante" é atendido pelos critérios. Se uma subtarefa precisar de subtarefas, ela vira principal ou as partes viram irmãs. Motivo: com três níveis, uma decisão pendente fica a três cliques, que é o problema de hoje escondido. Marco e frente (M0, API, Web) continuam filtro, não cartão.

**D3. Abre em pop-up, e um só.** O cartão abre numa janela larga sobre o quadro. A subtarefa abre **na mesma janela**, trocando o conteúdo, com a trilha "Quadro › Principal › Subtarefa". Nunca uma janela sobre a outra.
- `Esc` ou "Voltar" sobe um nível; no principal, fecha. O "×" fecha tudo. O quadro volta na mesma posição, com o foco no cartão de origem.
- `←` `→` passam entre irmãs. "Abrir em página" dá endereço próprio a cada nível. No celular, a janela ocupa a tela.

**D4. O cartão principal conta tudo sem abrir.** Abaixo do título e do projeto:
1. Faixa com um pedaço por subtarefa e "3 de 8 gravadas". Cheio: gravada com prova. Meio: em andamento ou em revisão. Apagado: falta. Cancelada sai da conta; arquivada continua nela.
2. Quem trabalha dentro: até três marcas de agente e "+2".
3. **Uma** linha de aviso, a mais grave: espera você (laranja, com a pergunta) › bloqueada (com o motivo) › sem sinal › ninguém trabalhando. Havendo outras: "e mais 2 avisos".

**D5. Esconder tem limite.** Continuam por subtarefa, com o nome do principal ao lado: a faixa "Esperam você", "Rodando agora", a Agenda, a busca e o Backlog, porque quem é executada é a subtarefa. "Mostrar subtarefas soltas" devolve o quadro de hoje e fica lembrado por projeto.

**D6. O estado do principal é calculado; ninguém o arrasta entre etapas.** Vale a primeira linha verdadeira:

| Situação das subtarefas (sem as canceladas) | Principal |
|---|---|
| Todas gravadas e critérios do principal provados e aceitos | Concluído |
| Todas em revisão, prontas ou gravadas | Em revisão |
| Todas as que faltam estão bloqueadas | Bloqueado, com os motivos |
| Alguma já começou ou terminou | Em andamento |
| Nenhuma começou | A seguir |

- Recalcula nos dois sentidos: reabrir ou criar subtarefa devolve o principal a "Em andamento".
- Bloqueio de uma só não muda a coluna: vira aviso (D4).
- O principal tem ao menos um critério próprio, que prova o conjunto funcionando. Concluir não exige gravação extra no Git.
- Soltar o principal em "Em andamento" abre "O que pode ir junto" só com as subtarefas dele.
- Se todas forem canceladas, o Hub pergunta: cancelar o principal ou continuar.

**D7. Dependência é entre subtarefas, de qualquer família.** O principal só resume: "2 esperam Contas e acesso".
- Duas famílias podem esperar uma pela outra em subtarefas diferentes: isso não é círculo. Mãe e filha nunca dependem uma da outra. Esperar um principal inteiro vale e termina quando ele é concluído.
- Quem segura arquivos é a subtarefa. O principal com subtarefas não segura nenhum.

**D8. Como a equipe cria cartões daqui em diante.**
1. Um pedido do dono gera **um** principal. O plano nasce dentro dele. Desenho, pesquisa e plano são subtarefas da entrega a que servem.
2. Antes de criar, procurar o principal aberto que já cobre o assunto.
3. Conserto achado no caminho entra onde foi achado, como critério ou subtarefa (D1). Se aquele cartão já foi concluído, vira subtarefa nova e ele reabre.
4. Cartão solto criado por agente exige uma linha: "por que é principal". Sem ela, o Hub sugere uma família e não cria solto. A pessoa pode criar solto sempre.
5. "Trabalho sem card" deixa de ser cartão: vira aviso no topo do quadro, "7 arquivos sem cartão", com "Ligar a um cartão".

**D9. Reorganizar é fácil e tem volta.** "Mover para dentro de…" e "Virar principal" mantêm endereço, histórico e provas, com Desfazer. "Virar critério de…" só vale para cartão não começado, e o original fica cancelado com a ligação. Subtarefa terminada fica até o principal terminar: arquivar e apagar passam a valer para a família inteira.

## 3. Jornadas

| # | Gatilho | Passos | Fim |
|---|---|---|---|
| S1 | "Como está a entrega X?" | 1) olhar o cartão; 2) se quiser, abrir | Resposta sem abrir nada |
| S2 | Aviso laranja num principal | 1) clicar no aviso: abre direto na subtarefa que espera; 2) decidir | Decisão tomada em 2 passos, sem procurar |
| S3 | Conferir subtarefas | 1) abrir o principal; 2) abrir a subtarefa; 3) ver a prova; 4) `→` para a próxima irmã | Várias conferidas sem voltar ao quadro |
| S4 | Pedido novo e grande | 1) escrever a frase; 2) ver o principal com as subtarefas propostas; 3) juntar, tirar ou renomear; 4) aceitar | Um cartão novo no quadro |
| S5 | Agente acha um defeito | 1) o Hub sugere o cartão; 2) entra como critério ou subtarefa | Nenhum cartão novo no quadro |
| S6 | Arrumar o quadro antigo | 1) abrir "Agrupar cartões"; 2) ver a proposta por família; 3) corrigir; 4) aplicar | Quadro agrupado, com Desfazer |

## 4. Estados

| Estado | O que aparece |
|---|---|
| Principal sem subtarefa | Cartão simples: faixa por critério, como hoje. "Dividir em subtarefas" no menu |
| Muitas subtarefas (mais de 12) | A faixa vira barra contínua com o número. Na janela: esperam você, em andamento, falta; as gravadas ficam recolhidas |
| Carregando | Mantém o último conteúdo, com a hora |
| Subtarefa com arquivo ilegível | Aparece pelo nome, com "não pôde ser lida"; a conta diz "de 8, 1 ilegível" |
| Mãe inexistente | A subtarefa volta ao quadro como cartão simples, com aviso. Nunca some |
| Conflito: o cartão mudou fora do Hub | O aviso que já existe, no nível em que ocorreu |
| Desconectado | Leitura e navegação seguem; mover e criar ficam desligados |
| Busca ou filtro acha só uma subtarefa | O principal aparece com "dentro: nome da subtarefa"; clicar abre nela |

## 5. Critérios de aceite

- [ ] **CA1.** Dado um principal com 8 subtarefas, o quadro mostra 1 cartão, e o número da coluna conta 1.
- [ ] **CA2.** Dada uma subtarefa que espera o dono, a pergunta aparece no principal e em "Esperam você", e é contada uma vez só.
- [ ] **CA3.** Dado um agente numa subtarefa, a marca dele aparece no principal. Sem sinal há 30 minutos, ele sai de "trabalhando" e vira aviso.
- [ ] **CA4.** Dadas uma subtarefa bloqueada e outra andando, o principal segue em "Em andamento" com o aviso; bloqueadas todas as que faltam, ele fica bloqueado.
- [ ] **CA5.** Dado um principal em revisão, reabrir ou criar uma subtarefa o leva a "Em andamento".
- [ ] **CA6.** Cancelar uma subtarefa não começada muda "3 de 8" para "3 de 7" e não impede a conclusão.
- [ ] **CA7.** Com todas gravadas e um critério do principal sem prova, ele fica em revisão e diz qual falta.
- [ ] **CA8.** Abrir principal e subtarefa mantém uma janela só. Dois `Esc` voltam ao quadro, na mesma posição e com o foco no cartão de origem.
- [ ] **CA9.** O endereço de uma subtarefa abre nela, com a trilha. Buscar o nome dela mostra o principal e diz qual bateu.
- [ ] **CA10.** Uma subtarefa não aceita subtarefas; a recusa oferece "Virar principal" ou "Criar ao lado". Mãe inexistente, a própria tarefa como mãe, ou dependência entre mãe e filha são recusadas com o motivo.
- [ ] **CA11.** Agente que cria cartão solto sem justificar recebe a recusa e a família sugerida.
- [ ] **CA12.** "Mover para dentro de…" mantém critérios, provas e histórico; Desfazer devolve o cartão ao lugar.
- [ ] **CA13.** Subtarefa gravada há 60 dias, com o principal aberto, continua contada e abre.
- [ ] **CA14.** "Mostrar subtarefas soltas" mostra todos os cartões, como hoje, e continua ligado ao reabrir.
- [ ] **CA15.** Tudo acima funciona só com teclado e em 390 px, sem rolagem lateral.

## 6. Como reagrupar o que existe

A família é a **entrega**, não a sigla do código; a sigla continua como etiqueta. Nenhum arquivo é apagado. A coluna segue a regra D6 com o estado atual. Assuntos de segurança aparecem só pelo código: o repositório é público.

### StreamGate: 70 → 12 cartões

| Cartão principal (novo) | Subtarefas | Nº | Coluna |
|---|---|---|---|
| Planejar e organizar a v2 | `discovery`, `fnd-01`, `02`, `03`, `06`, `07`, `08`, conferência dos cartões, plano em frentes | 9 | Em revisão |
| Desenho das telas | `fnd-04`, `fnd-05`, rodada 4, histórico de buscas, avaliação por perfis | 5 | Em andamento |
| Processamento confiável | `core-01`, `10`, `11`, `upl-09`, `11`, `12`, `13`, `ops-08`, retentativa do conector, processamentos pendentes | 10 | Em andamento |
| Contas e acesso | `auth-01` a `05`, `core-02`, `core-09`, convite, dono por comando, teste de cadastro no CI | 10 | Em andamento |
| Enviar e liberar arquivos | `upl-01`, `02`, `04`, `08`, `10`, `ops-01` | 6 | Em andamento |
| Base da plataforma | `core-03`, `04`, `05`, contrato M1, testes de fumaça | 5 | Em andamento |
| Entender os dados | `upl-03`, `data-01` a `04` | 5 | A seguir |
| Usar o dado fora do produto | `data-05`, `06`, `07`, `ops-07` | 4 | A seguir |
| Conectores | `upl-06`, `07` e `upl-05` (cancelada, fora da conta) | 3 | A seguir |
| Operação do dia a dia | `ops-02` a `06` | 5 | A seguir |
| Início, painel e exploração | fundação web, `core-06`, `ana-01`, `02`, `03` | 5 | Em andamento |
| Publicar a v2 | `core-07`, `core-08` | 2 | Em andamento |
| *Vira aviso (D8.5)* | trabalho sem card | 1 | nenhuma |

Conferência: 69 subtarefas + 1 aviso = 70. `core-01` deixa de ser mãe de `core-10` e `core-11`; os três viram irmãos, e a dependência entre eles fica.

### Hub: 18 → 7 cartões agora, 3 depois de aceitar e arquivar o que já terminou

| Cartão principal | Subtarefas | Nº | Situação |
|---|---|---|---|
| Desenhar o Trama (novo) | rodada três, rodada quatro, comparação com o atual, fluxos do dono, decisões de backlog | 5 | Em revisão |
| Acompanhamento ao vivo confiável (novo) | eventos no cartão certo, rodando agora (leitura), cada ferramenta usada, parado por limite, trava antiga, T1a, T1b | 7 | Todas publicadas: falta o aceite do conjunto |
| Levar o Trama ao produto (novo) | T3a; recebe as fatias T2 a T13 e esta função | 1 | Em andamento |
| Painel de IAs e registro de execuções | cartão simples | 0 | Em revisão |
| Projeto escolhido; quadro duplo; bandeja de não agendadas | três cartões simples já terminados: não agrupar, só arquivar | 0 | Terminados |
| *Vira aviso* | trabalho sem card | 1 | nenhuma |

Conferência: 13 subtarefas + 4 simples + 1 aviso = 18. **Total: 88 → 19 cartões à vista**, com 15 principais novos.

**Como aplicar:** o Hub propõe, a pessoa confere por família e aplica uma de cada vez. Cartão com agente trabalhando espera ele terminar. Cada principal novo precisa de um critério próprio, escrito por @product-manager.

## 7. O que o protótipo precisa mostrar

1. Quadro do StreamGate com os 12 cartões e um botão para ver os 70 soltos: o antes e depois.
2. Cinco cartões principais lado a lado: andando com 3 agentes; espera você; uma bloqueada; ninguém trabalhando; todas gravadas, falta o aceite.
3. Janela do principal, com as subtarefas como cartões pequenos agrupados por situação, e os critérios do conjunto.
4. Entrar na subtarefa, passar à irmã com `→` e voltar com `Esc`, sem perder o lugar. Clique no aviso laranja levando direto à subtarefa.
5. "Mover para dentro de…" com Desfazer; "Agrupar cartões"; delegar um pedido grande e ver o plano nascer dentro de um cartão só.
6. Busca que acha uma subtarefa; mais de 12 subtarefas; 390 px; tema claro.

Usar as peças do Trama: faixa, marcas dos agentes, laranja só para o que espera a pessoa. No principal a faixa passa a contar subtarefas; a legenda precisa dizer isso.

**Gosto do dono, a decidir vendo o protótipo:** janela central (recomendada, é o que ele descreveu) ou gaveta lateral; subtarefas em cartões pequenos (recomendado) ou em lista.

## 8. Escopo

- **Primeiro:** D1 a D7, "Mover para dentro de…", "Virar principal", família arquivada junta e o reagrupamento dos dois quadros, feito cartão a cartão.
- **Depois, nesta ordem:** recusa de cartão solto (D8.4), aviso no lugar de "Trabalho sem card" (D8.5), "Agrupar cartões", "Virar critério". Até lá, D8 vale como combinado da equipe.
- **Fora:** terceiro nível de cartão; principal que junta projetos diferentes; levar a família para o GitHub como issues ligadas; linha do tempo de dependências; mudar as etapas do cartão.

## 9. Premissas e riscos

**Premissas:** o dono prefere poucos cartões com resumo a muitos pequenos; dois níveis bastam, já que os 88 cartões couberam neles; a pessoa abre o principal mais para decidir do que para ler tudo.

**O que derruba a ideia:** os agentes continuarem criando cartão solto. O quadro enche de novo em semanas. Por isso D8.4 é o primeiro item depois da entrega inicial.

- **Subtarefa parada fica invisível:** o aviso sobe sempre (D4, D5; CA2 a CA4).
- **Família vira gaveta de tudo e nunca termina:** todo principal tem critério próprio; "Correções diversas" não é entrega.
- **"Em andamento" cheio de famílias paradas:** o cartão diz "ninguém trabalhando"; medir quantas ficam assim por duas semanas.

**Para @tech-lead:** como o principal conclui sem gravação própria; onde a justificativa de cartão solto é exigida; como a família é arquivada junta.

## Decisão do dono (29/12)

- Janela no centro com subtarefas em cartões pequenos. Gaveta e lista ficam só como variantes do protótipo; não entram no produto.
