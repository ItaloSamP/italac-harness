/**
 * Harness Hub — issue/PR template model for the "Nova tarefa" modal.
 * Data mirrors the JSON block of .specs/docs/spec-issue-pr-templates.md (v1, pt-BR).
 * Pure functions: no DOM access except `readIssueModel(form)` (reads a <form>).
 * Nothing here talks to GitHub.
 */

export const RISKS = [
  { id: 'auth', short: 'auth/sessão', label: 'Autenticação, sessão, token ou permissão' },
  { id: 'payments', short: 'pagamentos', label: 'Pagamento' },
  { id: 'pii', short: 'dados pessoais (LGPD)', label: 'Dado pessoal, bancário ou real de cliente (LGPD / LC 105 / CMN 4.893)' },
  { id: 'file_io', short: 'arquivos / I-O', label: 'Leitura/escrita de arquivo ou caminho vindo do usuário' },
  { id: 'injection', short: 'input → query/shell/HTML', label: 'Entrada externa chegando a query, shell ou HTML (inclui execução de git/comandos)' },
  { id: 'secrets', short: 'segredos', label: 'Segredos, chaves ou variáveis de ambiente' },
  { id: 'external', short: 'uploads / webhooks', label: 'Upload, webhook ou integração externa (inclui GitHub)' },
  { id: 'analytics_mcp', short: 'config de MCP', label: 'SQL analítico, modelo de ML/BI, configuração de MCP' },
  { id: 'irreversible', short: 'irreversível (Level C)', label: 'Ação irreversível ou externa (push, PR, deploy, apagar) — Level C' },
  { id: 'none', short: 'nenhuma', label: 'Nenhuma das anteriores (justifique em uma frase)' },
];

const S = (id, label, hubField, required, kind, placeholder, guidance) => ({ id, label, hubField, required, kind, placeholder, guidance });
const FILES = S('files', 'Arquivos em escopo', 'files', true, 'list', 'Um por linha: src/pagina.js ou src/api/**', 'Sem arquivos o card não pode começar.');

export const ISSUE_TYPES = {
  feature: {
    label: 'Feature',
    defaults: { tier: 'T2', priority: 'P2' },
    sections: [
      S('problem', 'Problema', 'problem', true, 'text', 'Quem tem o problema, o que acontece hoje, por que importa, qual o impacto e a evidência. 2–5 frases, sem solução.', 'Quem, o quê, por quê, impacto e evidência.'),
      S('acceptance', 'Critérios de aceite', 'acceptance', true, 'checklist', 'Dado …, quando …, então …', 'Um comportamento observável por linha (Dado/Quando/Então).'),
      S('out_of_scope', 'Fora de escopo', 'outOfScope', true, 'list', 'O que alguém poderia assumir que entra e NÃO entra (mín. 1 item concreto)', 'Mínimo 1 item concreto.'),
      FILES,
      S('approach', 'Abordagem', 'approach', false, 'text', 'Decisão + alternativa descartada + motivo. Vazio = o agente propõe.', 'Decisão, motivo e alternativa descartada.'),
      S('proof', 'Prova (oráculo externo)', 'proof', true, 'text', 'Comando exato e o que significa passar. Ex.: node --test hub/tests/*.test.mjs → 0 fail', 'O que prova o resultado além de nós.'),
      S('risks', 'Riscos e superfícies sensíveis', 'new:risks', true, 'risk', 'Marque as superfícies tocadas e a mitigação, ou "nenhuma".', 'Obrigatório responder; "nenhuma" exige justificativa.'),
      S('context', 'Contexto', 'new:context', false, 'text', 'Links: docs, issues, ADR, Figma.', 'Links relevantes.'),
    ],
  },
  bug: {
    label: 'Bug',
    defaults: { tier: 'T2', priority: 'P1' },
    sections: [
      S('problem', 'Problema e impacto', 'problem', true, 'text', 'Quem é afetado, com que frequência e o que perde.', 'P0 = perda de dado ou produção parada.'),
      S('repro', 'Passos para reproduzir', 'new:repro', true, 'numbered', '1. Parta de …\n2. Faça …\n3. Observe …', 'Numerados, a partir de estado conhecido.'),
      S('expected_actual', 'Esperado × Atual', 'new:expected_actual', true, 'text', 'Esperado: …\nAtual: …', 'Texto literal de ambos.'),
      S('runtime', 'Ambiente (execução)', 'new:runtime', true, 'text', 'SO, versão do Node/navegador, commit (git rev-parse --short HEAD), projeto ativo.', 'Inclua o commit.'),
      S('evidence', 'Evidência', 'new:evidence', true, 'code', 'Log, stack trace ou saída do comando (sem segredos/PII).', 'Cole o texto, não "ver conversa".'),
      S('suspected_area', 'Área suspeita', 'new:suspected_area', false, 'text', 'Arquivo/função/commit e por quê.', 'Hipótese, não afirmação.'),
      S('acceptance', 'Critérios de aceite', 'acceptance', true, 'checklist', 'Dado …, quando …, então … (reprodução resolvida, regressão coberta)', 'Inclua reprodução resolvida e teste de regressão.'),
      FILES,
      S('out_of_scope', 'Fora de escopo', 'outOfScope', false, 'list', 'Refatorações e bugs vizinhos que NÃO entram.', 'Evita fix que cresce.'),
      S('proof', 'Prova (oráculo externo)', 'proof', true, 'text', 'Teste de regressão (arquivo/nome) e comando.', 'O teste que falha antes e passa depois.'),
      S('risks', 'Riscos e superfícies sensíveis', 'new:risks', false, 'risk', 'Marque se a área suspeita toca superfície sensível.', 'Obrigatório se tocar a lista de riscos.'),
    ],
  },
  spike: {
    label: 'Spike',
    defaults: { tier: 'Prototype', priority: 'P2' },
    sections: [
      S('question', 'Pergunta', 'problem', true, 'text', 'Dá para X com Y? (uma pergunta fechada)', 'Se tem "e", são dois spikes.'),
      S('why_now', 'Por que agora', 'new:context', true, 'text', 'Que decisão fica bloqueada e o custo de decidir no escuro.', 'Liga o spike a uma decisão.'),
      S('timebox', 'Timebox', 'new:timebox', true, 'text', 'Ex.: 2 h ou 1 sessão', 'Limite duro.'),
      S('method', 'Método e fontes', 'approach', false, 'text', 'Onde olhar primeiro e o que experimentar.', 'Fontes primárias.'),
      S('acceptance', 'Saída esperada (critérios de aceite)', 'acceptance', true, 'checklist', 'Existe .specs/docs/research-slug.md com a resposta e a recomendação', 'Termina em decisão documentada, não em código.'),
      FILES,
      S('out_of_scope', 'Fora de escopo', 'outOfScope', true, 'list', 'Código de produção; implementar a opção escolhida.', 'Evita spike virar feature.'),
      S('proof', 'Prova (oráculo externo)', 'proof', false, 'text', 'Experimento reprodutível, benchmark ou doc oficial.', 'O que sustenta a conclusão.'),
    ],
  },
  docs: {
    label: 'Docs',
    defaults: { tier: 'T2', priority: 'P3' },
    sections: [
      S('problem', 'Problema', 'problem', true, 'text', 'Lacuna ou erro na doc, quem tropeça e onde (arquivo/trecho).', 'Aponte arquivo e trecho.'),
      S('audience', 'Leitor e objetivo', 'new:audience', true, 'text', 'Quem lê e o que deve conseguir fazer depois.', 'Use um verbo de ação.'),
      S('acceptance', 'Critérios de aceite', 'acceptance', true, 'checklist', 'Um leitor novo executa os passos e chega a …', 'Verificáveis: passos executáveis, comandos que rodam.'),
      FILES,
      S('sources', 'Fontes de verdade', 'approach', true, 'list', 'Código, rule ou saída de comando de onde o texto deriva.', 'Doc não inventa fato.'),
      S('out_of_scope', 'Fora de escopo', 'outOfScope', true, 'list', 'Outras docs e mudanças de código que NÃO entram.', 'Mínimo 1 item.'),
      S('proof', 'Prova (oráculo externo)', 'proof', true, 'text', 'node scripts/validate-harness.mjs verde; revisão de outro leitor.', 'Um oráculo que não é o autor.'),
      S('risks', 'Riscos e superfícies sensíveis', 'new:risks', false, 'risk', 'Só se a doc expõe segredo, caminho interno ou dado real.', 'Itens 1 e 12 de 60-security.'),
    ],
  },
};

export const TYPE_ORDER = ['feature', 'bug', 'spike', 'docs'];

/** Section ids that map onto the task file's own slots and so need no subheading. */
const lines = (v) => String(v || '').split('\n').map((l) => l.trim()).filter(Boolean);
const stripBullet = (l) => l.replace(/^[-*]\s*\[[ xX]?\]\s*/, '').replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, '').trim();

/** Read the whole form into a plain model. */
export function readIssueModel(form) {
  const fd = new FormData(form);
  const v = (k) => String(fd.get(k) || '').trim();
  const type = ISSUE_TYPES[v('type')] ? v('type') : 'feature';
  const values = {};
  for (const sec of ISSUE_TYPES[type].sections) {
    if (sec.kind === 'checklist') values[sec.id] = fd.getAll('ac').map((x) => String(x).trim()).filter(Boolean);
    else if (sec.kind === 'risk') values[sec.id] = { ids: fd.getAll('risk').map(String), note: v('risk_note') };
    else values[sec.id] = String(fd.get(`f_${sec.id}`) || '').trim();
  }
  return {
    type,
    title: v('title'),
    values,
    meta: {
      priority: v('priority') || 'P2',
      tier: v('tier') || 'T2',
      assignee: v('assignee'),
      environment: v('environment') || 'work',
      aiEngine: v('aiEngine') || 'mock',
      labels: v('labels').split(',').map((s) => s.trim()).filter(Boolean),
      dependsOn: v('dependsOn').split(',').map((s) => s.trim()).filter(Boolean),
      boardLane: v('boardLane') || 'planned',
    },
  };
}

function riskText(r) {
  if (!r || !Array.isArray(r.ids) || r.ids.length === 0) return '';
  const names = r.ids.map((id) => RISKS.find((x) => x.id === id)?.short || id);
  if (r.ids.includes('none')) return `nenhuma — ${r.note || 'sem justificativa'}`;
  return `${names.join(' · ')}${r.note ? `: ${r.note}` : ''}`;
}

function renderSection(sec, value) {
  if (sec.kind === 'checklist') return (value || []).map((x) => `- [ ] ${stripBullet(x)}`).join('\n');
  if (sec.kind === 'risk') return riskText(value);
  if (sec.kind === 'list') return lines(value).map((l) => `- ${stripBullet(l)}`).join('\n');
  if (sec.kind === 'code') return value ? '```\n' + value + '\n```' : '';
  return String(value || '');
}

export function buildIssueMarkdown(model, taskFileHint = '') {
  const out = [`# ${model.title || 'Título da tarefa'}`, ''];
  for (const sec of ISSUE_TYPES[model.type].sections) {
    const body = renderSection(sec, model.values[sec.id]);
    if (body) out.push(`## ${sec.label}`, body, '');
  }
  const m = model.meta;
  out.push(`— ${ISSUE_TYPES[model.type].label} · ${m.priority} · ${m.tier} · ${m.assignee || 'sem agente'} · ${m.environment}`);
  if (m.labels.length || m.dependsOn.length) out.push(`Labels: ${m.labels.join(', ') || '-'} · Depende de: ${m.dependsOn.join(', ') || '-'}`);
  if (taskFileHint) out.push(`Task file: ${taskFileHint}`);
  return out.join('\n');
}

/** PR body as it will be generated from the task file; unknown parts stay as an ellipsis. */
export function buildPrMarkdown(model, taskFileHint = '') {
  const v = model.values;
  const val = (k) => (typeof v[k] === 'string' ? v[k] : '');
  const problem = val('problem') || val('question') || '…';
  const approach = val('approach') || val('method') || (Array.isArray(v.sources) ? '' : val('sources')) || '…';
  const scope = lines(val('out_of_scope')).map((l) => `- ${stripBullet(l)}`).join('\n') || '…';
  const risks = riskText(v.risks) || '…';
  return [
    '## Resumo e problema', problem, '',
    '## Abordagem', approach, '',
    '## Evidência', val('proof') || '…', '',
    '## Como verificar à mão', '…', '',
    '## Riscos e rollback', risks, '',
    '## Escopo — o que NÃO mudou', scope, '',
    '## Vínculos', `Closes #n · Task file: ${taskFileHint || '…'}`,
  ].join('\n');
}

/** Definition of Ready meter (spec §4). `taskIds` = ids of existing cards. */
export function computeDoR(model, taskIds = []) {
  const secs = ISSUE_TYPES[model.type].sections;
  const has = (id) => secs.some((s) => s.id === id);
  const v = model.values;
  const text = (id) => (typeof v[id] === 'string' ? v[id] : '');
  const primary = text('problem') || text('question');
  const acs = v.acceptance || [];
  const risks = v.risks;
  const riskOptional = secs.find((s) => s.id === 'risks')?.required === false;
  const items = [
    { id: 'problem', label: 'Problema com ator, impacto e evidência', ok: primary.length >= 20 },
    { id: 'ac', label: 'Critérios observáveis (Dado/Quando/Então)', ok: acs.length > 0 && acs.every((a) => /(dado|quando)/i.test(a) && /(então|entao)/i.test(a)) },
    { id: 'files', label: 'Arquivos em escopo, um por linha', ok: lines(text('files')).length > 0 },
    { id: 'oos', label: 'Fora de escopo com ≥ 1 item concreto', ok: !has('out_of_scope') || lines(text('out_of_scope')).length > 0 || (secs.find((s) => s.id === 'out_of_scope')?.required === false) },
    { id: 'proof', label: 'Prova com comando exato', ok: !has('proof') || text('proof').length >= 8 || (secs.find((s) => s.id === 'proof')?.required === false) },
    { id: 'risks', label: 'Riscos marcados ou “nenhuma” justificada', ok: !has('risks') || (risks?.ids?.length > 0 && Boolean(risks.note)) || (riskOptional && !(risks?.ids?.length > 0)) },
    { id: 'deps', label: 'Dependências resolvidas', ok: model.meta.dependsOn.every((id) => taskIds.includes(id)) },
  ];
  // Missing required fields specific to the type (repro, runtime, timebox…) count against the first item set.
  const missingRequired = secs.filter((s) => s.required && !['risk', 'checklist'].includes(s.kind) && !['problem', 'question', 'files', 'out_of_scope', 'proof'].includes(s.id) && !text(s.id));
  return { items, done: items.filter((i) => i.ok).length, total: items.length, missingRequired: missingRequired.map((s) => s.label) };
}

/** Map the model onto the existing create-task API. Extra fields go in ### subheadings under Problem/Approach. */
export function toCreatePayload(model) {
  const secs = ISSUE_TYPES[model.type].sections;
  const v = model.values;
  const str = (id) => (typeof v[id] === 'string' ? v[id] : '');
  const sub = (title, body) => (body ? `\n\n### ${title}\n${body}` : '');
  const fieldBody = (sec) => renderSection(sec, v[sec.id]);

  let problem = '';
  let approach = '';
  for (const sec of secs) {
    if (['acceptance', 'files', 'out_of_scope', 'proof'].includes(sec.id)) continue;
    const body = sec.kind === 'risk' ? riskText(v[sec.id]) : fieldBody(sec);
    if (!body) continue;
    if (sec.hubField === 'problem') problem = problem ? problem + sub(sec.label, body) : body;
    else if (sec.hubField === 'approach') approach = approach ? approach + sub(sec.label, body) : body;
    else if (sec.kind === 'risk') approach += sub(sec.label, body);
    else if (['repro', 'expected_actual', 'runtime', 'evidence', 'suspected_area', 'why_now', 'timebox', 'audience', 'context'].includes(sec.id)) problem += sub(sec.label, body);
    else approach += sub(sec.label, body);
  }
  const sourceApproach = approach.replace(/^\n+/, '');
  const typeMap = { feature: 'Feature', bug: 'Bug', spike: 'Prototype', docs: 'Docs' };
  return {
    title: model.title,
    boardLane: model.meta.boardLane,
    quickCreate: false,
    priority: model.meta.priority,
    tier: model.meta.tier,
    type: typeMap[model.type],
    environment: model.meta.environment,
    labels: model.meta.labels,
    assignee: model.meta.assignee || null,
    aiEngine: model.meta.aiEngine,
    // What was left empty goes empty: the server marks it as missing instead of making something up.
    problem: problem.replace(/^\n+/, '') || undefined,
    acceptanceCriteria: (v.acceptance || []).map(stripBullet).filter(Boolean),
    outOfScope: lines(str('out_of_scope')).map(stripBullet),
    files: lines(str('files')).map(stripBullet),
    approach: sourceApproach || undefined,
    proof: str('proof') || undefined,
    dependsOn: model.meta.dependsOn,
  };
}
