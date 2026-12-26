# italac-harness

**Time completo de agentes de engenharia, ciência de dados e segurança bancária para Claude Code, Antigravity, Codex e Cursor.**

Um **Maestro** (a thread principal) + **15 especialistas** + **33 skills core** + **pack opcional `data` (13 skills)** + **12 regras numeradas** + **catálogo de 10 MCPs sem segredos** + **Harness Hub visual (`127.0.0.1:7331`)**.

Você envia um pedido; o time amplia o prompt, planeja, constrói, revisa de forma adversarial, testa com provas externas e entrega — interrompendo apenas para decisões que são realmente suas.

---

## Início Rápido

### 1. Projeto Web / API / Geral

```powershell
# Windows (PowerShell)
./install.ps1 -Target C:\caminho\do\projeto
```

```bash
# macOS / Linux
./install.sh /caminho/do/projeto
```

### 2. Projeto de Ciência de Dados, Banco & Power BI

Instala o harness + pack `data` (13 skills de LGPD/LC 105, pandas, scikit-learn, LightGBM/XGBoost/CatBoost, estatística/A-B/causalidade, séries temporais/drift, visualização, SQL, FastAPI e Power BI) + preset de MCPs (`powerbi-modeling`, `microsoft-learn`, `postgres` read-only, `duckdb`, `context7`):

```powershell
# Windows (PowerShell)
./install.ps1 -Target C:\caminho\do\projeto -Pack data -Mcp preset:data
```

```bash
# macOS / Linux
./install.sh /caminho/do/projeto --pack data --mcp preset:data
```

### 3. Harness Hub (Painel Visual Local + Multi-AI)

```powershell
# Subir o Mission Control (http://127.0.0.1:7331)
node scripts/hub.mjs serve           # --watch: restarts, and reloads the open page, when the hub code changes

# Gerenciar MCPs por CLI em qualquer projeto (zero segredos em .mcp.json)
node scripts/mcp.mjs list --root C:\caminho\do\projeto
node scripts/mcp.mjs enable powerbi-modeling,n8n,supabase,figma --root C:\caminho\do\projeto

# Verificar ou sincronizar paridade Multi-AI (.claude → .agents + .cursor)
node scripts/sync-adapters.mjs --check
```

---

## Como Funciona no Dia a Dia

Abra o projeto e escreva o que precisa — não é necessário chamar comandos pelo nome:

| Você escreve | O time executa |
|--------------|----------------|
| *"adiciona login com Google"* | Amplia o prompt → `/blueprint` → `/build` → `/audit` → `/deliver` |
| *"por que a inadimplência subiu na safra Q3?"* | `@data-scientist` → enquadramento + baseline + análise sem PII + `/audit` |
| *"audita esse modelo Power BI (.pbip)"* | `/pbi-modelo-review` → score 0–100 + relatório HTML/Markdown neutro |
| *"cria uma medida DAX de ticket médio YoY"* | `/pbi-dax-create` → lê colunas reais do `.tmdl` + boas práticas DAX |
| *"tá quebrando ao salvar o perfil"* | `/bugfix` → reproduz → causa raiz → fix mínimo → teste de regressão |
| *"produção caiu"* | `/hotfix` → contenção + revisão em paralelo |
| *"quero criar um app de X"* (projeto novo) | `/kickoff` → discovery → protótipo → design → arquitetura → build por milestone |
| *"cria a tela de X"* / *"faz a landing page"* | `/design` → motor de design → implementação → gate visual no browser |
| *"o CI tá vermelho"* | `@devops` |
| *"qual banco usar?"* | `@tech-lead` (com `/the-fool` para estressar a decisão) |

Também é possível acionar diretamente: `/blueprint`, `/build`, `/audit`, `/deliver`, `/bugfix`, `/hotfix`, `/prototype`, `/amplify`, `/retro`, ou `@agente`.

---

## Segurança Bancária & Revisão Adversarial

Projetado para operar com segurança em ambientes regulados (instituições financeiras, **LC 105/2001 — Sigilo Bancário**, **LGPD — Lei 13.709/2018**, **Res. CMN 4.893/2021** e **CMN 4.557**):

- **Trava técnica de arquivos sensíveis** ([settings.harness.json](.claude/templates/settings.harness.json)):
  - `deny` em `Read` e `Grep` para `.env*` (raiz e subpastas), `.mcp.local.json`, chaves/certificados (`*.pem`, `*.key`, `*.pfx`, `*.p12`, `*.jks`, `*.kdbx`), `*credentials*.json`, `secrets/**`, `data/raw/**` e `dados/**`.
  - `ask` obrigatório antes de ler diretamente datasets (`*.csv`, `*.tsv`, `*.xlsx`, `*.xls`, `*.parquet`).
- **Protocolo *Safe Handoff*** ([60-security.md](.claude/rules/60-security.md) & `banking-data-security`): quando o agente não puder ou não dever tocar em dados brutos ou credenciais, ele para e entrega um comando local read-only/anonimizador (query só de schema, resumo sintético sem valores reais, `$env:VAR` ou sanitizador de stacktrace).
- **Zero segredos em MCPs** ([hub/lib/mcp.mjs](hub/lib/mcp.mjs)): `.mcp.json` e `.cursor/mcp.json` só aceitam placeholders `${VAR_DE_AMBIENTE}`; qualquer token ou senha literal é rejeitado com HTTP 422 (`LITERAL_SECRET_FORBIDDEN`).
- **Painel adversarial obrigatório (`/audit`)**: o autor nunca revisa o próprio trabalho T2+. Toda entrega passa por `@code-reviewer` (corretude + integridade estatística/dados: grain, fan-out, leakage, seeds, baseline), `@security-auditor` (OWASP + LC 105/LGPD/MCP) e `@qa-engineer` / `@data-scientist` quando aplicável.

---

## O Time (16 Especialistas)

| Agente | Papel principal | Escreve |
|--------|-----------------|---------|
| `@explorer` | Mapeia o código rapidamente (read-only, barato) | nada |
| `@researcher` | Pesquisa externa em fontes primárias e versões exatas | `.specs/docs/research-*` |
| `@product-manager` | O QUÊ e POR QUÊ — PRD e requisitos com ACs testáveis | `.specs/docs/` |
| `@tech-lead` | O COMO — arquitetura, decisões (ADRs), fatiamento | `.specs/docs/`, `context/DECISIONS.md` |
| `@developer` | Implementa uma fatia com testes e provas | código + testes no escopo |
| `@data-scientist` | Análise, EDA, estatística/causalidade, ML (pandas, sklearn, GBDT), SQL, séries temporais/drift e Power BI | código de análise, SQL, modelos, `.specs/docs/research-*` |
| `@ai-engineer` | Features com LLM: prompts, tools, RAG, evals, guardrails | código, prompts, evals |
| `@designer` | UI/UX, design system, protótipos, Figma | frontend, `context/DESIGN.md` |
| `@qa-engineer` | Verifica ACs de verdade (API/CLI/browser), escreve/repara testes | testes, `.specs/logs/` |
| `@code-reviewer` | Revisão independente e adversarial (código + integridade de dados) | relatório de review |
| `@security-auditor` | Auditoria de explorabilidade, OWASP, LC 105/LGPD e MCP | relatórios de segurança |
| `@debugger` | Causa raiz pelo método científico + fix mínimo + regressão | fix + teste, `.specs/logs/debug-*` |
| `@guardian` | Monitor em tempo de execução, validador contínuo e reparo cirúrgico de erros | fixes em escopo exclusivo, `.specs/logs/guardian-*` |
| `@tech-writer` | Documentação, `context/*.md`, ADRs e diagramas | markdown |
| `@devops` | Build, CI/CD, ambiente, containers, deploy | config, pipelines, scripts |
| `@committer` | Único agente que executa commit, push e abertura de PR | histórico git |

> Subagentes não invocam subagentes diretamente: cada um retorna um handoff com `NEEDS: @agente — pedido` e o Maestro despacha. Contrato completo em [.claude/rules/20-delegation.md](.claude/rules/20-delegation.md).

---

## O Que o Time Prova Antes de Entregar

Cada projeto declara `Kind` e comandos na seção `## Verification` do seu `CLAUDE.md`; `node scripts/gate.mjs` executa a tabela antes de qualquer commit. Guia completo em [.claude/skills/build/references/verification.md](.claude/skills/build/references/verification.md).

- **Web:** testes, chamada HTTP real e fluxo no browser.
- **Mobile:** comando de simulador/emulador ou UI-test declarado com screenshot (sem ele sai como *NÃO VERIFICADO*).
- **Dashboard / BI:** números principais reconciliados contra fonte confiável + gate de UI/modelo.
- **Pipeline de dados:** amostra em destino dev com contagem de linhas, reconciliação origem × destino e idempotência na 2ª execução.
- **Análise / Modelo:** holdout/out-of-time contra baseline, checagem de leakage, calibração e reprodutibilidade exata com seed fixa.
- **CLI / Biblioteca:** testes, invocação real, smoke test de instalação e diff de contrato público.
- **Infra:** saída de plan/dry-run lida linha a linha; aplicação apenas com aprovação Level C.

---

## MCPs & Skill Packs Opcionais

- **Pack `data` ([optional/packs/data/README.md](optional/packs/data/README.md)):** 13 skills opt-in para Ciência de Dados, Segurança Bancária, SQL, FastAPI e Power BI — zero custo de tokens em projetos que não usam dados.
- **Catálogo MCP ([optional/mcp/catalog.json](optional/mcp/catalog.json)):** 10 servidores prontos (`powerbi-modeling`, `microsoft-learn`, `postgres` read-only, `duckdb`, `supabase` read-only, `n8n`, `figma`, `github`, `playwright`, `context7`) + 5 presets (`data`, `bi`, `automation`, `design`, `core`), gerenciáveis via `node scripts/mcp.mjs` ou visualmente na aba **MCPs & Packs** do Harness Hub.
- **Motores de design & extras ([optional/README.md](optional/README.md)):** `taste-skill`, `ui-ux-pro-max`, Figma (`figma-implement-design`, `html-to-figma`), `the-judge`, `the-jury`, `mermaid-studio`, `web-accessibility` e stack skills via `npx @tech-leads-club/agent-skills`.

---

## Autonomia & Amplificador de Prompt

- **Nível A (sozinho):** ler, pesquisar, editar no escopo, rodar testes/gates, despachar agentes, criar branch e commits locais.
- **Nível B (faz e reporta):** nova dependência de runtime, desvio de abordagem justificado, migração em dev.
- **Nível C (pergunta 1 vez):** `git push`, abrir/mergir PR, apagar branch, deploy, apagar arquivos fora do escopo, gastar dinheiro, segredos, escrita em dados de produção.
- **Amplificador de Prompt ([80-prompt-amplifier.md](.claude/rules/80-prompt-amplifier.md)):** todo prompt passa internamente por 4 perguntas (expertise não pedida · fonte mais bruta · métodos/ferramentas · prova externa). Use `/amplify <prompt>` para apenas reescrever sem executar.

---

## Estrutura do Repositório

```text
italac-harness/
├── CLAUDE.md                 Constituição do time + seção específica do projeto
├── AGENTS.md                 Elenco dos 16 agentes e regras inegociáveis
├── install.ps1 · install.sh  Instaladores/atualizadores (-Pack, -Mcp, -Force)
├── .claude/                  Fonte canônica nativa (Claude Code)
│   ├── rules/                12 políticas numeradas (menor número vence)
│   ├── agents/               16 perfis de especialistas
│   ├── skills/               33 skills core (14 próprias + 19 adaptadas/vendored)
│   ├── templates/            Task file, context/*.md e settings.harness.json
│   └── hooks/                Hook de status no início da sessão
├── .agents/rules/harness.md  Projeção compartilhada gerada (Antigravity + Codex)
├── .cursor/rules/harness.mdc Projeção gerada com frontmatter (Cursor)
├── optional/
│   ├── packs/data/           Pack opt-in de Ciência de Dados, Segurança Bancária & Power BI (13 skills)
│   ├── mcp/catalog.json      Catálogo de 10 MCPs sem segredos + 5 presets
│   └── skills/               Skills opcionais avulsas (Figma, the-judge, the-jury, etc.)
├── hub/                      Harness Hub (servidor local Node 24 zero-dep + UI Mission Control + testes)
├── scripts/                  validate-harness, validate-task, task-diff, gate, incident, hub, mcp, sync-adapters
├── evals/                    Selftest dos scripts + cenários de eval dos agentes e roteamento
├── context/                  Memória arquitetural deste repo (DECISIONS.md, DESIGN.md)
└── .specs/                   Task files (.specs/tasks/), specs/docs (.specs/docs/) e logs ignorados
```

---

## Mapa de Documentação

| Documento | O que define |
|-----------|--------------|
| [AGENTS.md](AGENTS.md) | Roster dos 16 agentes e regras inegociáveis |
| [optional/README.md](optional/README.md) | Motores de design, packs opcionais e catálogo de MCPs |
| [optional/packs/data/README.md](optional/packs/data/README.md) | Detalhamento das 13 skills do Pack `data` |
| [context/DECISIONS.md](context/DECISIONS.md) | ADRs 001–007 (Hub, persistência dual, locks, SSE, Multi-AI, packs & segurança bancária) |
| [context/DESIGN.md](context/DESIGN.md) | Tokens Dark/Light (WCAG AA), tipografia e componentes do Harness Hub |
| [CHANGELOG.md](CHANGELOG.md) | Histórico de evoluções e correções do harness |
| [PRD & HUs do Hub](.specs/docs/prd-harness-hub.md) | Histórias de Usuário, ACs e regras de negócio do Mission Control |
| [Spec Arquitetural do Hub](.specs/docs/spec-harness-hub.md) | API HTTP/SSE, CLI, locks atômicos e fatiamento |
| [Roadmap Fase 2](.specs/docs/roadmap-harness-hub-v2.md) | Workspaces isolados, Parecer do Dia, MCPs, Chat e Failover 429 |

---

## Auto-melhoria & Validação do Harness

O harness trata suas próprias regras, agentes e skills como código ([85-self-improvement.md](.claude/rules/85-self-improvement.md)):

```powershell
# Validar integridade estrutural, cross-references, orçamentos, packs e catálogo MCP
node scripts/validate-harness.mjs

# Rodar selftest de todos os scripts e instalador em repositórios temporários
node evals/scripts/selftest.mjs

# Rodar suíte completa do Harness Hub (store, locks, SSE, workspaces, adapters, MCP)
node --test hub/tests/*.test.mjs
```

---

## Origens & Créditos

- Estrutura base, task files, `context/*.md` e skills `test-generator`, `test-runner`, `security-checker`, `feature-requirement`, `lessons-writer`, `context-generator`: adaptados de [gccintra/gc-harness](https://github.com/gccintra/gc-harness).
- 13 skills core + 4 opcionais de [tech-leads-club/agent-skills](https://github.com/tech-leads-club/agent-skills) (MIT).
- Motores de design: [taste-skill](https://github.com/Leonxlnx/taste-skill) e [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) (MIT).
- Skills `pbi-modelo-review`, `pbi-doc`, `pbi-dax-create` adaptadas de [xperiun/claude-code-powerbi-skills](https://github.com/xperiun/claude-code-powerbi-skills) (rodapé neutro); `powerbi-modeling` baseada no Microsoft Power BI Modeling MCP.
- Regras, agentes, pipeline, Harness Hub, catálogo MCP e as 9 skills de Ciência de Dados & Segurança Bancária: escritos para este repositório.
