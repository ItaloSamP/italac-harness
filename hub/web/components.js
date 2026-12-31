/**
 * Harness Hub — Pure UI Renderers, Inline SVG Icons & Domain Helpers
 * Vanilla ES Module — Zero dependencies, strict HTML escaping (XSS-safe).
 */

import { ISSUE_TYPES, TYPE_ORDER, RISKS, buildIssueMarkdown, buildPrMarkdown } from './issue-template.js';
import { draftKey } from './session.js';
import { backToFamily, groupBoard, looseSwitch, mainOfTask, renderFamilyCard, renderFamilyRow, withFamilyStatus } from './trama/familia.js';

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeHttpUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

const ICONS = {
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><line x1="12" y1="12" x2="18.36" y2="5.64"/>',
  columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/>',
  'list-ordered': '<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>',
  github: '<path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  'x-circle': '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  'alert-triangle': '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'git-commit': '<circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/>',
  'git-pr': '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" y1="9" x2="6" y2="21"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  bug: '<rect x="8" y="6" width="8" height="14" rx="4"/><path d="M19 8l-3 2"/><path d="M5 8l3 2"/><path d="M19 16l-3-2"/><path d="M5 16l3-2"/><path d="M20 12h-4"/><path d="M4 12h4"/><path d="M10 6V4"/><path d="M14 6V4"/>',
  flask: '<path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  'more-vertical': '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  sun: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
  'chevron-up': '<polyline points="18 15 12 9 6 15"/>',
  'chevron-left': '<polyline points="15 18 9 12 15 6"/>',
  'chevron-right': '<polyline points="9 18 15 12 9 6"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  'external-link': '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  maximize: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  spinner: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  'book-open': '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  'arrow-up-right': '<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  'folder-open': '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><path d="M2 10h20"/>',
  'git-branch': '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  'arrow-up': '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
};

export function icon(name, size = 16, extraClass = '') {
  const body = ICONS[name] || ICONS.radar;
  const cls = extraClass ? ` class="${escapeHtml(extraClass)}"` : '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls}>${body}</svg>`;
}

/* ==========================================================================
   Domain Helpers
   ========================================================================== */

export const PLANNING_LANES = [
  { id: 'planned', title: 'Planejado', status: 'PLANNING', accent: 'var(--life-planning)', hint: 'Backlog estruturado' },
  { id: 'scheduled', title: 'Agendado', status: 'PLANNING', accent: 'var(--accent-text)', hint: 'Com dia na agenda' },
  { id: 'to_fix', title: 'A Corrigir', status: 'PLANNING', accent: 'var(--status-warn-text)', hint: 'Bugs e ajustes' },
];

export const EXECUTION_LANES = [
  { id: 'queued', title: 'Executar (Fila)', status: 'PLANNING', accent: 'var(--status-info-text)', hint: 'Pronto na fila' },
  { id: 'in_progress', title: 'Em Execução', status: 'IN_PROGRESS', accent: 'var(--life-in-progress)', hint: 'Agente trabalhando' },
  { id: 'in_review', title: 'Em Revisão', status: 'IN_REVIEW', accent: 'var(--life-in-review)', hint: 'Revisão independente' },
  { id: 'ready', title: 'Pronto', status: 'READY_TO_COMMIT', accent: 'var(--life-ready)', hint: 'Aguardando @committer' },
  { id: 'done', title: 'Feito', status: 'COMMITTED', accent: 'var(--life-committed)', hint: 'Comitado / Publicado' },
];

export const UNIFIED_COLUMNS = [
  { id: 'PLANNING', title: 'PLANNING', lane: 'planned', status: 'PLANNING', accent: 'var(--life-planning)' },
  { id: 'IN_PROGRESS', title: 'IN_PROGRESS', lane: 'in_progress', status: 'IN_PROGRESS', accent: 'var(--life-in-progress)' },
  { id: 'IN_REVIEW', title: 'IN_REVIEW', lane: 'in_review', status: 'IN_REVIEW', accent: 'var(--life-in-review)' },
  { id: 'READY_TO_COMMIT', title: 'READY_TO_COMMIT', lane: 'ready', status: 'READY_TO_COMMIT', accent: 'var(--life-ready)' },
  { id: 'COMMITTED', title: 'COMMITTED', lane: 'done', status: 'COMMITTED', accent: 'var(--life-committed)' },
  { id: 'SHIPPED', title: 'SHIPPED', lane: 'done', status: 'SHIPPED', accent: 'var(--life-shipped)' },
];

export const ENGINES = [
  { id: 'mock', label: 'mock (simulador)' },
  { id: 'claude', label: 'claude' },
  { id: 'antigravity', label: 'antigravity (agy)' },
  { id: 'codex', label: 'codex' },
  { id: 'cursor', label: 'cursor (agent)' },
];

export const ENVIRONMENTS = [
  { id: 'work', label: 'Trabalho' },
  { id: 'company', label: 'Empresa' },
  { id: 'study', label: 'Estudo' },
  { id: 'personal', label: 'Pessoal' },
];

export function getEnvironmentLabel(env) {
  return ENVIRONMENTS.find((e) => e.id === env)?.label || 'Trabalho';
}

export const DESTINATIONS = [
  { id: 'working_tree', label: 'Working tree local', levelC: false },
  { id: 'local_commit', label: 'Commit local', levelC: false },
  { id: 'pull_request', label: 'Pull Request', levelC: true },
  { id: 'deploy', label: 'Deploy', levelC: true },
];

export function isTerminalStatus(status) {
  return status === 'CANCELLED' || status === 'SUPERSEDED';
}

export function isBlockedStatus(status) {
  return typeof status === 'string' && status.startsWith('BLOCKED');
}

/** The "Needs from user" text of a card, or '' when it says that nothing is needed. */
export function needFromUser(task) {
  const text = String(task?.needsFromUser || '').trim();
  return /^[-*]?\s*(nada|nenhum[a]?|não|none|no|n\/?a|-|—)?[.!\s]*$/i.test(text) ? '' : text;
}

/** Waiting for a decision of the user. The one definition behind every counter and filter of the screens. */
export function isWaitingUser(task) {
  if (task.meta?.archived || isTerminalStatus(task.status) || ['COMMITTED', 'SHIPPED'].includes(task.status)) return false;
  return Boolean(needFromUser(task)) || (isBlockedStatus(task.status) && Boolean(task.meta?.blockedNeedsUser));
}

export function getTaskLane(task) {
  const status = task?.status || 'PLANNING';
  if (isBlockedStatus(status)) return 'blocked';
  if (isTerminalStatus(status)) return 'closed';
  if (status === 'IN_PROGRESS') return 'in_progress';
  if (status === 'IN_REVIEW') return 'in_review';
  if (status === 'READY_TO_COMMIT') return 'ready';
  if (status === 'COMMITTED' || status === 'SHIPPED') return 'done';

  // PLANNING maps to one of the 4 planning/queue lanes
  const explicit = task?.meta?.boardLane;
  if (explicit && ['planned', 'scheduled', 'to_fix', 'queued'].includes(explicit)) {
    return explicit;
  }
  if (task?.meta?.schedule?.day) return 'scheduled';
  if (task?.meta?.type === 'Bug' || task?.meta?.type === 'Hotfix') return 'to_fix';
  return 'planned';
}

export function getStatusLabel(status) {
  const map = {
    PLANNING: 'Planejamento',
    IN_PROGRESS: 'Em Execução',
    IN_REVIEW: 'Em Revisão',
    READY_TO_COMMIT: 'Pronto p/ Commit',
    COMMITTED: 'Comitado',
    SHIPPED: 'Publicado',
    BLOCKED: 'Bloqueada',
    CANCELLED: 'Cancelada',
    SUPERSEDED: 'Supersedida',
  };
  if (isBlockedStatus(status)) return 'Bloqueada';
  return map[status] || status || 'Planejamento';
}

export function getDestinationLabel(dest) {
  return DESTINATIONS.find((d) => d.id === dest)?.label || 'Working tree local';
}

export function isLevelCDestination(dest) {
  return dest === 'pull_request' || dest === 'deploy';
}

export function isTransitionAllowed(task, toLane, toStatus) {
  if (!task) return { allowed: false, reason: 'Tarefa inválida' };
  const from = task.status || 'PLANNING';
  if (isTerminalStatus(from)) {
    return { allowed: false, reason: 'Tarefas encerradas não podem ser movidas' };
  }
  if (isBlockedStatus(from)) {
    return { allowed: false, reason: 'Desbloqueie a tarefa antes de mover' };
  }

  // Moving among planning lanes
  if (['planned', 'scheduled', 'to_fix', 'queued'].includes(toLane) && toStatus === 'PLANNING') {
    if (from === 'PLANNING' || from === 'IN_PROGRESS') {
      return { allowed: true };
    }
    return { allowed: false, reason: `Não é possível voltar de ${from} para Planejamento` };
  }

  if (toStatus === 'IN_PROGRESS') {
    if (!task.valid) return { allowed: false, reason: 'Arquivo da tarefa possui erros de validação' };
    if (task.filesPending) return { allowed: false, reason: 'Preencha os arquivos em escopo do card antes de iniciar' };
    if (from === 'PLANNING' || from === 'IN_REVIEW' || from === 'IN_PROGRESS') return { allowed: true };
    return { allowed: false, reason: `Transição ${from} → IN_PROGRESS proibida` };
  }

  if (toStatus === 'IN_REVIEW') {
    if (from === 'IN_PROGRESS' || from === 'IN_REVIEW') return { allowed: true };
    return { allowed: false, reason: `Só é possível mover para Revisão a partir de Em Execução` };
  }

  if (toStatus === 'READY_TO_COMMIT') {
    if (task.meta?.tier === 'Prototype') {
      return { allowed: false, reason: 'Protótipos precisam ser promovidos para T2/T3 antes de Pronto' };
    }
    if (from === 'IN_REVIEW' || from === 'READY_TO_COMMIT') return { allowed: true };
    return { allowed: false, reason: `Transição ${from} → READY_TO_COMMIT proibida` };
  }

  if (toStatus === 'COMMITTED') {
    if (from === 'COMMITTED') return { allowed: true };
    return { allowed: false, reason: 'Somente @committer pode mover para COMMITTED' };
  }

  if (toStatus === 'SHIPPED') {
    if (from === 'COMMITTED') return { allowed: true, levelC: true };
    return { allowed: false, reason: 'Somente tarefas COMMITTED podem ser publicadas (SHIPPED)' };
  }

  return { allowed: true };
}

export function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatTimeShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatElapsed(isoStart) {
  if (!isoStart) return '00:00';
  const diff = Math.max(0, Math.floor((Date.now() - new Date(isoStart).getTime()) / 1000));
  const mins = String(Math.floor(diff / 60)).padStart(2, '0');
  const secs = String(diff % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'agora';
  if (diffSec < 3600) return `há ${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `há ${Math.floor(diffSec / 3600)}h`;
  return `há ${Math.floor(diffSec / 86400)}d`;
}

export function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIso() {
  return toIsoDate(new Date());
}

export function getWeekDays(offsetWeeks = 0) {
  const now = new Date();
  const day = now.getDay(); // 0=Sun..6=Sat
  const diffToMon = (day === 0 ? -6 : 1 - day) + offsetWeeks * 7;
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon);
  const names = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const days = [];
  const todayIso = getTodayIso();
  for (let i = 0; i < 7; i++) {
    const dt = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
    const iso = toIsoDate(dt);
    days.push({
      iso,
      shortName: names[i],
      dayNum: String(dt.getDate()).padStart(2, '0'),
      monthShort: dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''),
      isToday: iso === todayIso,
    });
  }
  return days;
}

export function formatDayShort(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-').map(Number);
  if (parts.length !== 3) return iso;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const wd = dt.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  return `${wd} ${String(parts[2]).padStart(2, '0')}/${String(parts[1]).padStart(2, '0')}`;
}

export function isOverdue(task) {
  const day = task?.meta?.schedule?.day;
  if (!day) return false;
  if (['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED'].includes(task.status)) return false;
  return day < getTodayIso();
}

function prioClass(prio) {
  const p = String(prio || 'P2').toLowerCase();
  if (['p0', 'p1', 'p2', 'p3'].includes(p)) return `badge-${p}`;
  return 'badge-p2';
}

function getPlatformStatusInfo(platform) {
  const raw = String(platform?.status || '').toLowerCase();
  if (raw === 'in_parity' || raw === 'synced' || raw === 'ok') {
    return { cls: 'badge-pass', label: platform.id === 'claude' ? 'Em paridade (canônica)' : 'Em paridade', iconName: 'check-circle' };
  }
  if (raw === 'drift' || raw === 'drifted') {
    return { cls: 'badge-warn', label: 'Drift detectado', iconName: 'alert-triangle' };
  }
  return { cls: 'badge-neutral', label: 'Não gerado', iconName: 'x-circle' };
}

/* ==========================================================================
   Reusable Collapsible Section ("Gaveta") — Progressive Disclosure
   ========================================================================== */

export function isAccordionOpen(ui, id, defaultOpen = false) {
  if (ui?.accordions && Object.prototype.hasOwnProperty.call(ui.accordions, id)) {
    return Boolean(ui.accordions[id]);
  }
  return Boolean(defaultOpen);
}

function renderAccordion({
  id,
  title,
  subtitle = '',
  iconName = '',
  badgesHtml = '',
  actionsHtml = '',
  bodyHtml = '',
  open = false,
  domId = '',
  className = '',
}) {
  const safeId = escapeHtml(id);
  const panelId = `acc-panel-${safeId}`;
  return `
    <section class="hub-accordion ${open ? 'is-open' : ''}${className ? ` ${escapeHtml(className)}` : ''}" ${domId ? `id="${escapeHtml(domId)}"` : ''} data-accordion="${safeId}">
      <div class="hub-accordion-head">
        <button
          type="button"
          class="hub-accordion-trigger"
          data-action="toggle-accordion"
          data-accordion-id="${safeId}"
          data-accordion-open="${open ? 'true' : 'false'}"
          aria-expanded="${open ? 'true' : 'false'}"
          aria-controls="${panelId}"
        >
          <span class="hub-accordion-chevron" aria-hidden="true">${icon('chevron-right', 15)}</span>
          ${iconName ? `<span class="hub-accordion-icon" aria-hidden="true">${icon(iconName, 15)}</span>` : ''}
          <span class="hub-accordion-heading">
            <span class="hub-accordion-title">${escapeHtml(title)}</span>
            ${subtitle ? `<span class="hub-accordion-sub">${escapeHtml(subtitle)}</span>` : ''}
          </span>
          ${badgesHtml ? `<span class="hub-accordion-badges">${badgesHtml}</span>` : ''}
        </button>
        ${actionsHtml ? `<div class="hub-accordion-actions">${actionsHtml}</div>` : ''}
      </div>
      <div class="hub-accordion-body" id="${panelId}" ${open ? '' : 'hidden'}>
        ${bodyHtml}
      </div>
    </section>
  `;
}

/* ==========================================================================
   View 1: Mission Control
   ========================================================================== */

function greetingForNow() {
  const h = new Date().getHours();
  return h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

export function renderLoading() {
  return `<div class="empty-state" role="status"><div class="empty-state-icon">${icon('spinner', 24, 'spin')}</div><div class="empty-state-title">Lendo o projeto…</div></div>`;
}

export function renderMissionControl(state, ui) {
  const tasks = (state.tasks || []).filter((t) => !t.meta?.archived);
  const activeRuns = state.activeRuns || [];
  const working = tasks.filter((t) => !isClosedStatus(t.status) && !activeRuns.some((r) => r.taskId === t.id) && (t.tracking?.agents?.length || t.lock));
  const gates = state.gates || [];
  const incidents = state.incidents || { open: [], fixedCount: 0 };
  const activity = state.activity || [];

  const inProgressCount = tasks.filter((t) => t.status === 'IN_PROGRESS').length;
  const inReviewCount = tasks.filter((t) => t.status === 'IN_REVIEW').length;
  const blockedTasks = tasks.filter((t) => isBlockedStatus(t.status));
  const waitingUser = tasks.filter(isWaitingUser);
  const held = [...new Set([...blockedTasks, ...waitingUser])];
  const p0Open = tasks.filter((t) => t.meta?.priority === 'P0' && !['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED'].includes(t.status)).length;
  const acTotal = tasks.reduce((acc, t) => acc + (t.acceptanceCriteria?.length || 0), 0);
  const acDone = tasks.reduce((acc, t) => acc + (t.acceptanceCriteria?.filter((a) => a.done).length || 0), 0);
  const acPct = acTotal > 0 ? Math.round((acDone / acTotal) * 100) : 0;

  const anyGateFail = gates.some((g) => g.status === 'fail');
  const passGateCount = gates.filter((g) => g.status === 'pass').length;
  const allGatesPass = gates.length > 0 && passGateCount === gates.length;
  const gateSummaryLabel = anyGateFail ? 'FAIL' : allGatesPass ? 'PASS' : 'Aguardando';
  const gateSummaryClass = anyGateFail ? 'is-danger' : allGatesPass ? 'is-pass' : '';

  const gatesPillHtml = anyGateFail
    ? `<span class="badge badge-danger mono">FAIL ${passGateCount}/${gates.length}</span>`
    : allGatesPass
    ? `<span class="badge badge-pass mono">PASS ${passGateCount}/${gates.length}</span>`
    : `<span class="badge badge-neutral mono">${passGateCount}/${gates.length}</span>`;

  const mcGatesOpen = isAccordionOpen(ui, 'mc-gates', anyGateFail);
  const mcIncidentsOpen = isAccordionOpen(ui, 'mc-incidents', (incidents.open || []).length > 0);
  const mcActivityOpen = isAccordionOpen(ui, 'mc-activity', false);

  const countsByStatus = {
    PLANNING: 0,
    IN_PROGRESS: 0,
    IN_REVIEW: 0,
    READY_TO_COMMIT: 0,
    COMMITTED: 0,
    SHIPPED: 0,
    BLOCKED: 0,
    CANCELLED: 0,
    SUPERSEDED: 0,
  };
  let bugCount = 0;
  let protoCount = 0;
  for (const t of tasks) {
    if (isBlockedStatus(t.status)) countsByStatus.BLOCKED += 1;
    else if (countsByStatus[t.status] !== undefined) countsByStatus[t.status] += 1;
    if (t.meta?.type === 'Bug' || t.meta?.type === 'Hotfix') bugCount += 1;
    if (t.meta?.tier === 'Prototype' || t.meta?.type === 'Prototype') protoCount += 1;
  }

  const lifecycleItems = [
    { key: 'PLANNING', label: 'Planejamento', color: 'var(--life-planning)', count: countsByStatus.PLANNING },
    { key: 'IN_PROGRESS', label: 'Em Execução', color: 'var(--life-in-progress)', count: countsByStatus.IN_PROGRESS },
    { key: 'IN_REVIEW', label: 'Em Revisão', color: 'var(--life-in-review)', count: countsByStatus.IN_REVIEW },
    { key: 'READY_TO_COMMIT', label: 'Pronto', color: 'var(--life-ready)', count: countsByStatus.READY_TO_COMMIT },
    { key: 'COMMITTED', label: 'Comitado', color: 'var(--life-committed)', count: countsByStatus.COMMITTED },
    { key: 'SHIPPED', label: 'Publicado', color: 'var(--life-shipped)', count: countsByStatus.SHIPPED },
    { key: 'BLOCKED', label: 'Bloqueadas', color: 'var(--life-blocked)', count: countsByStatus.BLOCKED },
    { key: 'CANCELLED', label: 'Canceladas', color: 'var(--life-terminal)', count: countsByStatus.CANCELLED + countsByStatus.SUPERSEDED },
  ];

  const writeDisabled = writeBlock(state, ui) ? 'disabled' : '';

  return `
    <div class="mc-stack">
      <header class="mc-greeting">
        <div>
          <h2 class="mc-greeting-title">${greetingForNow()}</h2>
          <p class="mc-greeting-sub">Tudo o que precisa de você agora, em ordem de urgência.${p0Open > 0 ? ` ${p0Open} P0 abertas.` : ''}</p>
        </div>
        <div class="mc-greeting-actions">
          <button type="button" class="btn btn-secondary" data-action="run-gates" ${ui.runningGate || ui.disconnected ? 'disabled' : ''}>
            ${icon(ui.runningGate ? 'spinner' : 'play', 14, ui.runningGate ? 'spin' : '')} Rodar gates
          </button>
          <button type="button" class="btn btn-primary" data-action="open-new-task" ${writeDisabled}>${icon('plus', 14)} Nova tarefa</button>
        </div>
      </header>

      ${renderReconcileBanner(state, ui)}

      <div class="stat-grid">
        <button type="button" class="stat-tile" data-action="open-preview" data-tab="IN_PROGRESS" aria-haspopup="dialog">
          <span class="stat-label"><i class="stat-dot" style="background:var(--life-in-progress)"></i>Em execução</span>
          <span class="stat-value ${inProgressCount + activeRuns.length > 0 ? 'is-running' : ''}">${inProgressCount}</span>
          <span class="stat-sub">${inReviewCount} em revisão · ${activeRuns.length} ${activeRuns.length === 1 ? 'run' : 'runs'}</span>
        </button>
        <button type="button" class="stat-tile" data-action="goto-kanban-filter" data-filter="waiting">
          <span class="stat-label"><i class="stat-dot" style="background:var(--life-in-review)"></i>Aguardando você</span>
          <span class="stat-value ${waitingUser.length + blockedTasks.length > 0 ? 'is-warn' : ''}">${waitingUser.length}</span>
          <span class="stat-sub">${blockedTasks.length} ${blockedTasks.length === 1 ? 'bloqueada' : 'bloqueadas'}</span>
        </button>
        <button type="button" class="stat-tile" data-action="open-preview" data-tab="DONE" aria-haspopup="dialog">
          <span class="stat-label"><i class="stat-dot" style="background:var(--life-ready)"></i>Prontas p/ commit</span>
          <span class="stat-value">${countsByStatus.READY_TO_COMMIT}</span>
          <span class="stat-sub">${countsByStatus.COMMITTED} comitadas · ${countsByStatus.SHIPPED} publicadas</span>
        </button>
        <button type="button" class="stat-tile" data-action="goto-kanban-filter" data-filter="all">
          <span class="stat-label"><i class="stat-dot" style="background:var(--life-committed)"></i>ACs comprovados</span>
          <span class="stat-value">${acDone}<span class="stat-of"> / ${acTotal}</span></span>
          <span class="stat-sub">${acPct}% · <span class="stat-bar"><span class="stat-bar-fill" style="width:${acPct}%"></span></span></span>
        </button>
      </div>

      <!-- Asymmetric 2-Column Operational Grid -->
      <div class="mc-grid">
        <div class="mc-col">
          <!-- Em execução agora -->
          <section class="panel" aria-label="Em execução agora">
            <div class="panel-header">
              <h2 class="panel-title">${icon('play', 16)} Em execução agora</h2>
              <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-console">Abrir Console</button>
            </div>
            ${
              tasks.length === 0
                ? `<div class="empty-state">
                    <div class="empty-state-icon">${icon('columns', 28)}</div>
                    <div class="empty-state-title">Nenhuma tarefa no repositório ainda</div>
                    <div class="empty-state-desc">Crie sua primeira tarefa ou importe issues abertas diretamente do GitHub Inbox.</div>
                    <div class="empty-state-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-action="open-new-task" ${writeDisabled}>${icon('plus', 14)} Criar primeira tarefa</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-nav-jump="github">${icon('github', 14)} Importar do GitHub Inbox</button>
                    </div>
                  </div>`
                : activeRuns.length === 0 && working.length > 0
                ? `<div class="live-list">${working.slice(0, 8).map((t) => `
                    <div class="live-row"><div class="live-row-main"><div class="live-row-title">${escapeHtml(t.title)}</div>${renderTrackingRow(t)}</div>
                    <button type="button" class="btn btn-secondary btn-sm" data-action="open-task" data-task-id="${escapeHtml(t.id)}">Abrir</button></div>`).join('')}</div>`
                : activeRuns.length === 0
                ? `<div class="empty-state">
                    <div class="empty-state-icon">${icon('terminal', 24)}</div>
                    <div class="empty-state-title">Nenhuma execução ativa no momento</div>
                    <div class="empty-state-desc">Arraste um card para Em Execução no Kanban com Auto-executar ativo para iniciar um agente.</div>
                    <div class="empty-state-actions">
                      <button type="button" class="btn btn-secondary btn-sm" data-nav-jump="kanban">Ir para o Kanban</button>
                    </div>
                  </div>`
                : `<div class="live-list">
                    ${activeRuns
                      .slice(0, 5)
                      .map((run) => {
                        const task = tasks.find((t) => t.id === run.taskId);
                        return `
                        <div class="live-row">
                          <div class="live-row-main">
                            <div class="live-row-title">${escapeHtml(task?.title || run.taskId)}</div>
                            <div class="live-row-meta">
                              <span class="badge badge-running"><span class="pulse-dot"></span> ${escapeHtml(run.step || 'Executando')}</span>
                              <span class="mono">${escapeHtml(run.agent || '@developer')}</span>
                              <span class="badge badge-neutral mono">${escapeHtml(run.engine || 'mock')}</span>
                              <span class="mono tabular" data-elapsed-start="${escapeHtml(run.startedAt)}">${formatElapsed(run.startedAt)}</span>
                            </div>
                          </div>
                          <div style="display:flex;gap:6px;">
                            <button type="button" class="btn btn-secondary btn-sm" data-action="focus-run" data-run-id="${escapeHtml(run.runId)}">Ver log</button>
                            <button type="button" class="btn btn-danger-outline btn-sm" data-action="stop-run" data-run-id="${escapeHtml(run.runId)}">${icon('stop', 12)} Parar</button>
                          </div>
                        </div>`;
                      })
                      .join('')}
                  </div>`
            }
          </section>

          <!-- Bloqueadas & Aguardando decisão -->
          <section class="panel" aria-label="Bloqueadas e aguardando decisão">
            <div class="panel-header">
              <h2 class="panel-title">${icon('ban', 16)} Bloqueadas &amp; Aguardando decisão</h2>
              <span class="badge ${blockedTasks.length > 0 ? 'badge-danger' : held.length > 0 ? 'badge-warn' : 'badge-neutral'} mono">${held.length}</span>
            </div>
            ${
              held.length === 0
                ? `<div class="panel-body"><p class="panel-subtitle">Nenhuma tarefa bloqueada ou aguardando decisão humana.</p></div>`
                : `<div class="live-list">
                    ${held
                      .slice(0, 6)
                      .map(
                        (t) => `
                      <div class="live-row">
                        <div class="live-row-main">
                          <div class="live-row-title">${escapeHtml(t.title)}</div>
                          <div class="live-row-meta">
                            ${t.blockedFrom ? `<span class="badge badge-danger">estava em ${escapeHtml(t.blockedFrom)}</span>` : '<span class="badge badge-warn">Aguardando você</span>'}
                            <span>${escapeHtml(t.blockedReason || needFromUser(t) || 'Sem motivo registrado')}</span>
                          </div>
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm" data-action="open-task" data-task-id="${escapeHtml(t.id)}">Abrir tarefa</button>
                      </div>
                    `
                      )
                      .join('')}
                    ${held.length > 6 ? `<div class="live-row"><span class="panel-subtitle">E mais ${held.length - 6} no Quadro.</span></div>` : ''}
                  </div>`
            }
          </section>

          <!-- Gates de Qualidade (Gaveta) -->
          ${renderAccordion({
            id: 'mc-gates',
            domId: 'mc-gates-panel',
            title: 'Gates de Qualidade',
            iconName: 'check-circle',
            badgesHtml: gatesPillHtml,
            open: mcGatesOpen,
            actionsHtml: `<button type="button" class="btn btn-secondary btn-sm" data-action="run-gates" ${ui.runningGate || ui.disconnected ? 'disabled' : ''}>
              ${icon(ui.runningGate ? 'spinner' : 'play', 13, ui.runningGate ? 'spin' : '')} Rodar todos
            </button>`,
            bodyHtml:
              gates.length === 0
                ? `<div class="panel-body"><p class="panel-subtitle">Nenhum gate declarado em CLAUDE.md.</p></div>`
                : `<div style="overflow-x:auto;">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Gate</th>
                          <th>Comando</th>
                          <th>Resultado</th>
                          <th>Última execução</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        ${gates
                          .map((g) => {
                            const badge =
                              g.status === 'pass'
                                ? `<span class="badge badge-pass">${icon('check-circle', 12)} PASS${g.warnings ? ` · ${g.warnings}w` : ''}</span>`
                                : g.status === 'fail'
                                ? `<span class="badge badge-danger">${icon('x-circle', 12)} FAIL</span>`
                                : g.status === 'unrecorded'
                                ? `<span class="badge badge-warn" title="Há log, mas o código de saída não foi registrado. Rode de novo.">Resultado não registrado</span>`
                                : `<span class="badge badge-neutral">Nunca executado</span>`;
                            return `
                            <tr>
                              <td><strong>${escapeHtml(g.name)}</strong></td>
                              <td class="mono" style="font-size:11px;color:var(--text-secondary)">${escapeHtml(g.command)}</td>
                              <td>${badge}</td>
                              <td class="mono tabular" style="font-size:11px;color:var(--text-muted)">${g.lastRunAt ? formatTimeShort(g.lastRunAt) : '—'}</td>
                              <td style="text-align:right">
                                <button type="button" class="btn btn-secondary btn-sm" data-action="run-gate-one" data-gate="${escapeHtml(g.name)}" ${ui.runningGate || ui.disconnected ? 'disabled' : ''}>Rodar</button>
                              </td>
                            </tr>
                            ${
                              g.status === 'fail' && g.tail
                                ? `<tr><td colspan="5"><details open><summary style="cursor:pointer;font-size:12px;color:var(--status-danger-text);font-weight:600;">Saída do erro (últimas linhas)</summary><pre class="gate-tail">${escapeHtml(g.tail)}</pre></details></td></tr>`
                                : ''
                            }`;
                          })
                          .join('')}
                      </tbody>
                    </table>
                  </div>`,
          })}
        </div>

        <div class="mc-col">
          <section class="panel pipeline-panel" aria-label="Pipeline">
            <div class="panel-header"><h2 class="panel-title">Pipeline</h2><span class="panel-subtitle">Clique para ver os cards</span></div>
            <ul class="pipeline-rows">
${lifecycleItems
  .filter((i) => !['CANCELLED'].includes(i.key))
  .map((item) => {
    const maxCount = Math.max(1, ...lifecycleItems.map((i) => i.count));
    const tab = PREVIEW_TAB_FOR[item.key];
    return `<li><button type="button" class="pipeline-row" ${tab ? `data-action="open-preview" data-tab="${tab}" aria-haspopup="dialog"` : `data-action="goto-kanban-filter" data-filter="status:${escapeHtml(item.key)}"`}>
      <span class="pipeline-row-label"><i class="stat-dot" style="background:${item.color}"></i>${escapeHtml(item.label)}</span>
      <span class="pipeline-row-bar"><span class="pipeline-row-fill" style="width:${Math.round((item.count / maxCount) * 100)}%;background:${item.color}"></span></span>
      <span class="mono tabular pipeline-row-count">${item.count}</span>${icon('chevron-right', 13)}
    </button></li>`;
  })
  .join('')}
            </ul>
          </section>
          <!-- Incidentes Recentes (Gaveta) -->
          ${renderAccordion({
            id: 'mc-incidents',
            title: 'Incidentes Recentes',
            iconName: 'alert-triangle',
            badgesHtml: `<span class="badge ${(incidents.open || []).length > 0 ? 'badge-danger' : 'badge-pass'} mono">${(incidents.open || []).length} abertos</span>${incidents.fixedCount ? `<span class="badge badge-neutral mono">${incidents.fixedCount} resolvidos</span>` : ''}`,
            open: mcIncidentsOpen,
            actionsHtml: `<button type="button" class="btn btn-ghost btn-sm" data-nav-jump="agents">Ver todos</button>`,
            bodyHtml:
              (incidents.open || []).length === 0
                ? `<div class="panel-body"><p class="panel-subtitle">Nenhum incidente aberto em <span class="mono">.specs/harness/incidents.jsonl</span>.</p></div>`
                : `<div class="live-list">
                    ${(incidents.open || [])
                      .slice(0, 4)
                      .map(
                        (inc) => `
                      <div class="live-row">
                        <div class="live-row-main">
                          <div class="live-row-title mono" style="font-size:12px;">${escapeHtml(inc.key || inc.id || 'incidente')}</div>
                          <div class="live-row-meta">
                            <span class="badge badge-warn">${escapeHtml(inc.layer || 'harness')}</span>
                            <span>${escapeHtml(inc.what || inc.summary || inc.description || '')}</span>
                          </div>
                        </div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>`,
          })}

          <!-- Atividade Recente (Gaveta) -->
          ${renderAccordion({
            id: 'mc-activity',
            title: 'Atividade Recente',
            iconName: 'radar',
            badgesHtml: `<span class="badge badge-neutral mono">${Math.min(activity.length, 20)} eventos</span>`,
            open: mcActivityOpen,
            bodyHtml:
              activity.length === 0
                ? `<div class="panel-body"><p class="panel-subtitle">Nenhuma atividade registrada ainda.</p></div>`
                : `<div class="activity-feed">
                    ${activity
                      .slice(0, 20)
                      .map(
                        (evt) => `
                      <div class="activity-item">
                        <span class="activity-time mono">${formatTimeShort(evt.ts)}</span>
                        <div class="activity-body">
                          <span class="activity-actor">${escapeHtml(evt.actor === 'user' ? 'Usuário' : evt.actor || 'Sistema')}</span>
                          ${evt.engine ? `<span class="mono" style="color:var(--text-muted)"> · ${escapeHtml(evt.engine)}</span>` : ''}
                          — ${escapeHtml(evt.message || evt.type)}
                        </div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>`,
          })}
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   View 2: Kanban & Backlog (Dual-Board + Unified)
   ========================================================================== */

function formatExpirationHint(task) {
  const exp = task?.meta?.expiresAt;
  if (!exp) return 'Sem expiração automática';
  const diffMs = Date.parse(exp) - Date.now();
  if (!Number.isFinite(diffMs)) return 'Sem expiração automática';
  const days = Math.ceil(diffMs / 86400000);
  if (days <= 0) return 'Expira em breve';
  return `Expira em ${days}d`;
}

/** Project and place of origin of a card, always derived (never typed). */
function renderOriginTag(task) {
  const o = task.origin || {};
  const parts = [task.project?.name, o.parentTitle || o.front, o.milestone].filter(Boolean);
  if (!parts.length) return '';
  return `<div class="origin-tag mono" title="Projeto e origem do card">${icon('folder', 11)}<strong>${escapeHtml(parts[0])}</strong>${parts.slice(1).map((p) => `<span>${escapeHtml(p)}</span>`).join('')}</div>`;
}

const keeperOf = (state, taskId) => (state.keeper || []).find((k) => k.taskId === taskId) || null;
const taskOf = (state, taskId) => (state.tasks || []).find((t) => t.id === taskId) || null;

const isClosedStatus = (status) => isTerminalStatus(status) || status === 'COMMITTED' || status === 'SHIPPED';
const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0] || '');

/** Why nothing can be saved now; '' when it can. */
export const writeBlock = (state, ui) => (ui.disconnected || state.boardProblem ? 'As ações estão desligadas: o Hub não consegue gravar agora.' : '');

/** Who works on an open card right now: the agents the tracker sees and the runs of this hub. A reservation alone is not work. */
function liveAgents(task, state) {
  if (!task || isClosedStatus(task.status)) return [];
  const seen = task.tracking?.agents || [];
  const runs = [...(state.activeRuns || []).filter((r) => r.taskId === task.id), ...(task.activeRun ? [task.activeRun] : [])]
    .filter((r) => !r.status || r.status === 'running')
    .map((r) => ({ agent: r.agent || '@developer', startedAt: r.startedAt }));
  return [...seen, ...runs.filter((r, i) => ![...seen, ...runs.slice(0, i)].some((a) => a.agent === r.agent))];
}

/** Why the card is where it is, what is missing, who acts and the action, with the answers the user can give. */
function renderKeeperNote(keeper, { writeDisabled = '', agents = [] } = {}) {
  if (!keeper) return '';
  let k = keeper;
  if (agents.length) {
    k = { ...k, now: `Agora: ${agents.map((a) => `${a.agent}, ${formatRelativeTime(a.startedAt)}`).join(', e ')}`, options: (k.options || []).filter((o) => o.action !== 'archive-task') };
    // A block still needs its answer; everything else becomes a notice while somebody works.
    if (k.code !== 'blocked') {
      k = { ...k, kind: 'wait', why: '', who: joinNames([...new Set(agents.map((a) => a.agent))]), action: 'Nenhuma: espere o trabalho terminar', others: [keeper.why, ...(k.others || [])] };
    }
  }
  return `<div class="keeper-note is-${escapeHtml(k.kind)}">
    ${k.now ? `<p class="keeper-why">${escapeHtml(k.now)}</p>` : ''}
    ${k.why ? `<p class="keeper-why">${escapeHtml(k.why)}</p>` : ''}
    <dl class="keeper-facts">
      <div><dt>Falta</dt><dd>${escapeHtml(k.missing)}</dd></div>
      <div><dt>Quem age</dt><dd>${escapeHtml(k.who)}</dd></div>
      <div><dt>Ação</dt><dd>${escapeHtml(k.action)}</dd></div>
    </dl>
    ${k.others?.length ? `<p class="keeper-others">Também: ${escapeHtml(k.others.join(' '))}</p>` : ''}
    ${k.options?.length ? `<div class="keeper-options">${k.options.map((o) => `<button type="button" class="btn btn-secondary btn-sm" data-action="${escapeHtml(o.action)}" data-task-id="${escapeHtml(k.taskId)}" ${o.dep ? `data-dep="${escapeHtml(o.dep)}"` : ''} ${writeDisabled}>${escapeHtml(o.label)}</button>`).join('')}</div>` : ''}
  </div>`;
}

/** Fronts, parents and milestones present on the board, for the filter. */
function originOptions(tasks) {
  const map = new Map();
  for (const t of tasks) {
    const o = t.origin || {};
    if (o.front) map.set(`front:${o.front}`, `Frente ${o.front}`);
    if (o.parentId) map.set(`parent:${o.parentId}`, o.parentTitle || o.parentId);
    if (o.milestone) map.set(`milestone:${o.milestone}`, `Marco ${o.milestone}`);
  }
  return [...map].sort((a, b) => a[1].localeCompare(b[1]));
}
function matchesOrigin(task, value) {
  const at = value.indexOf(':');
  const o = task.origin || {};
  return { front: o.front, parent: o.parentId, milestone: o.milestone }[value.slice(0, at)] === value.slice(at + 1);
}

function renderScopeSelects(state, ui) {
  const origins = originOptions(state.tasks || []);
  return `<select class="select select-sm" data-project-scope="true" aria-label="Projeto">
      <option value="active" ${ui.projectScope !== 'all' ? 'selected' : ''}>${escapeHtml(state.workspace?.name || 'Este projeto')}</option>
      <option value="all" ${ui.projectScope === 'all' ? 'selected' : ''}>Todos os projetos</option>
    </select>
    ${ui.projectScope !== 'all' && origins.length ? `<select class="select select-sm" data-filter-select="origin" aria-label="Filtrar por frente, épico ou marco">
      <option value="">Todas as frentes</option>
      ${origins.map(([v, label]) => `<option value="${escapeHtml(v)}" ${ui.kanbanFilters.origin === v ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
    </select>` : ''}`;
}

const ALL_COLUMNS = [
  ['Planejado', ['PLANNING']],
  ['Em execução', ['IN_PROGRESS']],
  ['Em revisão', ['IN_REVIEW', 'READY_TO_COMMIT']],
  ['Bloqueado', ['BLOCKED']],
  ['Entregue', ['COMMITTED', 'SHIPPED']],
];
/** The families the board groups by; null shows every subtask as a card of its own, as when the server sends none. */
export const boardFamilies = (families, ui, projectId) => (ui.looseSubtasks?.[projectId] ? null : families || null);

/** Every project side by side, read-only: opening a card switches to its project. */
function renderAllProjects(state, ui) {
  if (!ui.allProjects) return renderLoading();
  if (!ui.allProjects.length) return '<section class="panel"><div class="panel-body"><p class="panel-subtitle">Nenhum projeto com cards nesta pasta.</p></div></section>';
  return ui.allProjects
    .map((p) => {
      const cards = groupBoard(p.tasks, p.tasks, boardFamilies(p.families, ui, p.id));
      const columns = ALL_COLUMNS.map(([label, statuses]) => ({ label, cards: cards.filter((t) => statuses.includes(t.status)) })).filter((c) => c.cards.length);
      return `<section class="panel all-project">
        <div class="panel-header">
          <h2 class="panel-title">${icon('folder', 16)} ${escapeHtml(p.name)}</h2>
          <span class="panel-subtitle">${cards.length} ${cards.length === 1 ? 'card' : 'cards'}${p.isActive ? ', projeto aberto' : ''}</span>
        </div>
        <div class="all-columns">${columns
          .map((c) => `<div class="all-column"><h3 class="all-column-title">${c.label} <span class="mono tabular">${c.cards.length}</span></h3>
            ${c.cards.slice(0, 12).map((t) => t.family ? renderFamilyRow(t, p.id) : `<button type="button" class="all-card" data-action="open-project-task" data-workspace-id="${escapeHtml(p.id)}" data-task-id="${escapeHtml(t.id)}">
              ${renderOriginTag(t)}
              <span class="all-card-title">${escapeHtml(t.title)}</span>
              <span class="track-row"><span class="mono">${escapeHtml(t.priority)}</span><span>${escapeHtml(t.assignee || 'Sem agente')}</span><span class="mono tabular">${t.acDone}/${t.acTotal}</span>${t.valid === false ? '<span class="track-stale">Arquivo com erro</span>' : ''}</span>
            </button>`).join('')}
            ${c.cards.length > 12 ? `<p class="panel-subtitle">Mais ${c.cards.length - 12}. Abra o projeto para ver todos.</p>` : ''}</div>`)
          .join('')}</div>
      </section>`;
    })
    .join('');
}

const SYNC_LABEL = { in_sync: ['badge-pass', 'Em dia'], pending: ['badge-warn', 'Pendente'], conflict: ['badge-danger', 'Conflito'], not_applicable: ['badge-neutral', 'Não se aplica'] };
const syncBadge = (state) => `<span class="badge ${(SYNC_LABEL[state] || SYNC_LABEL.pending)[0]}">${(SYNC_LABEL[state] || SYNC_LABEL.pending)[1]}</span>`;

/** Improvement loop: incidents with their cards, and the harness copy of each project. */
function renderImprovements(ui, writeDisabled) {
  const data = ui.improvements;
  if (!data) return '<div class="panel-body"><p class="panel-subtitle">Comparando os projetos com o harness…</p></div>';
  if (data.error) return `<div class="panel-body"><p class="panel-subtitle">${escapeHtml(data.error)}</p></div>`;
  const targets = data.targets.length
    ? data.targets
        .map((t) => `<li class="imp-row">
          <div class="imp-main"><strong>${escapeHtml(t.name)}</strong> ${syncBadge(t.state)}
            <span class="panel-subtitle">${t.files.length ? `${t.files.length} ${t.files.length === 1 ? 'arquivo diferente' : 'arquivos diferentes'}` : `${t.same} arquivos iguais`}${t.lastSync ? `, última sincronização ${t.lastSync.ok ? 'validada' : 'sem prova'} ${escapeHtml(formatRelativeTime(t.lastSync.finishedAt))}` : ', nunca sincronizado por aqui'}</span></div>
          ${t.files.length ? `<details><summary>Ver arquivos</summary><ul class="imp-files">${t.files.slice(0, 30).map((f) => `<li><code>${escapeHtml(f.path)}</code> ${escapeHtml({ outdated: 'versão antiga', missing: 'falta no projeto', changed_in_target: 'mudado no projeto', removed_upstream: 'removido do harness' }[f.kind])}, ${escapeHtml(f.direction)}</li>`).join('')}</ul></details>
          <button type="button" class="btn btn-ghost btn-sm" data-action="copy-text" data-copy="${escapeHtml(t.command)}">${icon('copy', 13)} Copiar comando de sincronização</button>` : ''}
          ${t.manual.length ? `<p class="panel-subtitle">Comparar à mão: ${escapeHtml(t.manual.join(', '))}</p>` : ''}
        </li>`)
        .join('')
    : '<li class="imp-row"><span class="panel-subtitle">Nenhum projeto desta pasta usa o harness.</span></li>';
  const items = data.items.length
    ? data.items
        .map((i) => `<li class="imp-row">
          <div class="imp-main"><strong class="mono">${escapeHtml(i.key)}</strong>${i.count > 1 ? ` <span class="badge badge-warn">${i.count} vezes</span>` : ''}${i.canClose ? ' <span class="badge badge-pass">Provado em todos</span>' : ''}
            <span>${escapeHtml(i.what)}</span>
            <span class="panel-subtitle">Visto em ${escapeHtml(i.projects.join(', ') || 'incidente já fechado')}${i.localFix ? '. Corrigido só no projeto, falta levar ao harness' : ''}</span></div>
          ${i.card ? `<div class="imp-states"><span class="badge badge-accent">${escapeHtml(getStatusLabel(i.card.status))}</span>${i.targets.map((t) => `<span>${escapeHtml(t.name)} ${syncBadge(t.state)}</span>`).join('')}</div>${i.gaps?.length ? `<p class="panel-subtitle">Falta: ${escapeHtml(i.gaps.join('; '))}</p>` : ''}` : `<button type="button" class="btn btn-secondary btn-sm" data-action="create-improvement" data-key="${escapeHtml(i.key)}" ${writeDisabled}>Criar card no harness</button>`}
        </li>`)
        .join('')
    : '<li class="imp-row"><span class="panel-subtitle">Nenhum incidente aberto.</span></li>';
  return `<div class="panel-body imp"><h3 class="all-column-title">Cópia do harness em cada projeto</h3><ul class="imp-list">${targets}</ul>
    <h3 class="all-column-title">Incidentes e seus cards</h3><ul class="imp-list">${items}</ul></div>`;
}

/** When a saved card was saved and its commit, read from the log of the card; '' when the log does not say. */
function savedText(task) {
  const log = (task.log || []).map(String);
  const day = log.findLast((l) => /→ (COMMITTED|SHIPPED)/.test(l))?.match(/\d{4}-(\d{2})-(\d{2})/);
  const commit = log.filter((l) => /commit|merge/i.test(l)).map((l) => l.match(/\b(?=\d*[a-f])(?=[a-f]*\d)[0-9a-f]{7,40}\b/)?.[0]).findLast(Boolean);
  return [day && `Gravado em ${day[2]}/${day[1]}`, commit && `commit ${commit.slice(0, 7)}`].filter(Boolean).join(' · ');
}

/** Who is on the card now, and whether it went quiet. A closed card has nobody on it, whatever was left behind. */
function renderTrackingRow(task) {
  if (isClosedStatus(task.status)) {
    const saved = isTerminalStatus(task.status) ? '' : savedText(task);
    return saved ? `<div class="track-row"><span class="track-facts">${escapeHtml(saved)}</span></div>` : '';
  }
  const t = task.tracking || {};
  const agents = t.agents?.length ? t.agents : task.lock ? [{ agent: task.lock.agent, startedAt: task.lock.acquiredAt, claimed: true }] : [];
  const bits = agents.map((a) => `<span class="track-agent"><span class="pulse-dot"></span>${escapeHtml(a.agent)} ${a.claimed ? 'reservou' : 'trabalhando'} · ${escapeHtml(formatRelativeTime(a.startedAt))}</span>`);
  if (t.stale) bits.push(`<span class="track-stale" title="Nenhum fato observado neste card">${icon('clock', 12)} Parado ${escapeHtml(formatRelativeTime(t.lastActivityAt))}</span>`);
  if (t.verified || t.claims) bits.push(`<span class="track-facts" title="Fatos vistos pelo Hub e relatos de agentes">${t.verified} ${t.verified === 1 ? 'fato' : 'fatos'}${t.claims ? ` · ${t.claims} ${t.claims === 1 ? 'relato' : 'relatos'}` : ''}</span>`);
  return bits.length ? `<div class="track-row">${bits.join('')}</div>` : '';
}

const EVENT_SOURCES = { files: 'Arquivos', git: 'Git', gate: 'Gate', agent: 'Agente', keeper: 'Zelador do quadro' };

function renderEventDetail(e) {
  const v = e.evidence || {};
  const list = (label, items) => (items?.length ? `<div class="tl-files"><span>${label}</span> ${items.slice(0, 8).map((f) => `<code>${escapeHtml(f)}</code>`).join(' ')}${items.length > 8 ? ` +${items.length - 8}` : ''}</div>` : '');
  return [
    e.change ? `<div class="tl-change">${escapeHtml(getStatusLabel(e.change.from))} ${icon('chevron-right', 11)} ${escapeHtml(getStatusLabel(e.change.to))}</div>` : '',
    v.command ? `<div class="tl-files"><span>Comando</span> <code>${escapeHtml(v.command)}</code></div>` : '',
    list('Existem', v.filesFound),
    list('Não encontrados', v.filesMissing),
    list('Fora deste projeto, não conferidos', v.filesOutside),
    list('Arquivos', v.files),
    v.needs?.length ? `<div class="tl-files"><span>Pede</span> ${escapeHtml(v.needs.join(', '))}</div>` : '',
    e.note ? `<div class="tl-note">${escapeHtml(e.note)}</div>` : '',
  ].join('');
}

function renderTimeline(events, { writeDisabled = '', only = null } = {}) {
  if (!events) return '<p class="panel-subtitle">Carregando…</p>';
  const shown = only ? events.filter(only) : events;
  if (!shown.length) return '<p class="panel-subtitle">Nada observado ainda. O Hub registra aqui mudanças no git, gates e agentes.</p>';
  return `<ol class="tl">${shown
    .map((e) => `<li class="tl-item ${e.undoneAt ? 'is-undone' : ''}">
        <div class="tl-head">
          <span class="tl-kind ${e.verified ? 'is-verified' : 'is-claim'}">${e.verified ? 'Verificado' : 'Relato'}</span>
          <span class="tl-source">${escapeHtml(EVENT_SOURCES[e.source] || e.source)}</span>
          <time class="mono" datetime="${escapeHtml(e.ts)}">${escapeHtml(formatRelativeTime(e.ts))} · ${escapeHtml(formatTimeShort(e.ts))}</time>
          ${e.undoneAt ? '<span class="tl-undone">Desfeito</span>' : e.change || e.patch || e.type === 'draft_created' ? `<button type="button" class="btn btn-ghost btn-sm" data-action="undo-event" data-event-id="${escapeHtml(e.id)}" ${writeDisabled}>Desfazer</button>` : ''}
        </div>
        <div class="tl-summary">${escapeHtml(e.summary)}</div>
        ${renderEventDetail(e)}
      </li>`)
    .join('')}</ol>`;
}

function filterTasks(tasks, filters) {
  return tasks.filter((t) => {
    const isArchived = Boolean(t.meta?.archived);
    if (filters.quick === 'archived') {
      if (!isArchived) return false;
    } else if (isArchived) {
      return false;
    }
    if (filters.quick === 'blocked' && !isBlockedStatus(t.status)) return false;
    if (filters.quick === 'bug' && t.meta?.type !== 'Bug' && t.meta?.type !== 'Hotfix') return false;
    if (filters.quick === 'prototype' && t.meta?.tier !== 'Prototype' && t.meta?.type !== 'Prototype') return false;
    if (filters.quick === 'waiting' && !isWaitingUser(t)) return false;
    if (filters.quick === 'p0' && t.meta?.priority !== 'P0') return false;
    if (filters.quick === 'closed' && !isTerminalStatus(t.status)) return false;
    if (filters.quick === 'in_review' && t.status !== 'IN_REVIEW') return false;
    if (filters.quick.startsWith('status:')) {
      const target = filters.quick.slice(7);
      if (target === 'BLOCKED') {
        if (!isBlockedStatus(t.status)) return false;
      } else if (target === 'CANCELLED') {
        if (!isTerminalStatus(t.status)) return false;
      } else if (t.status !== target) {
        return false;
      }
    }

    if (filters.origin && !matchesOrigin(t, filters.origin)) return false;
    if (filters.agent && (t.meta?.assignee || '') !== filters.agent) return false;
    if (filters.priority && (t.meta?.priority || '') !== filters.priority) return false;
    if (filters.tier && (t.meta?.tier || '') !== filters.tier) return false;
    if (filters.engine && (t.meta?.aiEngine || '') !== filters.engine) return false;
    return true;
  });
}

/** Where a run of the simulator must not read as work done. */
const isSimulated = (run) => (run?.engine || 'mock') === 'mock';

/** How the last run of a card ended, kept in the card's own data. */
function renderLastRun(task) {
  const run = task.meta?.lastRun;
  if (!run || task.activeRun) return '';
  const when = formatRelativeTime(run.finishedAt);
  const log = run.logFile ? `<div><button type="button" class="btn btn-secondary btn-sm" data-action="focus-run" data-run-id="${escapeHtml(run.runId)}">Ver log</button></div>` : '';
  if (run.status === 'failed') {
    return `<div class="error-box"><strong>A última execução falhou (${escapeHtml(run.engine)}, ${when})</strong><span>${escapeHtml(run.error || `Código de saída ${run.exitCode ?? 'desconhecido'}`)}</span>${log}</div>`;
  }
  const text = run.status === 'stopped' ? 'interrompida' : isSimulated(run) ? 'simulação, nenhum arquivo foi alterado' : 'terminou sem erro';
  return `<div class="section-block"><div class="field-hint">Última execução ${escapeHtml(when)}: ${text} (${escapeHtml(run.engine)}, ${escapeHtml(run.agent)})</div>${log}</div>`;
}

export function renderTaskCard(task, state, ui, { compact = false } = {}) {
  if (task.family) return renderFamilyCard(task);
  const activeRun = (state.activeRuns || []).find((r) => r.taskId === task.id && r.status === 'running') || task.activeRun;
  const isRunning = Boolean(activeRun);
  const isTerminal = isTerminalStatus(task.status);
  const isInvalid = task.valid === false && !isTerminal; // nobody will fix a cancelled card
  const draggable = !isTerminal && !writeBlock(state, ui);
  const prio = task.meta?.priority || 'P2';
  const tier = task.meta?.tier || 'T2';
  const env = task.meta?.environment || 'work';
  const labels = Array.isArray(task.meta?.labels) ? task.meta.labels : [];
  const deps = Array.isArray(task.meta?.dependsOn) ? task.meta.dependsOn : [];
  const parentTaskId = task.meta?.parentTaskId || null;
  const acTotal = task.acceptanceCriteria?.length || 0;
  const acDone = task.acceptanceCriteria?.filter((a) => a.done).length || 0;
  const dest = task.meta?.schedule?.destination;
  const showLevelC = isLevelCDestination(dest) || task.status === 'COMMITTED';
  const overdue = isOverdue(task);

  const classes = ['task-card'];
  if (isRunning) classes.push('is-running');
  if (isInvalid) classes.push('is-invalid');

  return `
    <article
      class="${classes.join(' ')}"
      data-task-card="${escapeHtml(task.id)}"
      data-priority="${escapeHtml(prio)}"
      draggable="${draggable ? 'true' : 'false'}"
      tabindex="0"
      aria-label="${escapeHtml(task.title)} (${escapeHtml(prio)}, ${escapeHtml(getStatusLabel(task.status))})"
    >
      <div class="task-card-top">
        <div class="task-card-badges">
          <span class="prio-pill is-${escapeHtml(String(prio).toLowerCase())} mono"><i class="prio-dot"></i>${escapeHtml(prio)}</span>
          <span class="task-card-tier mono">${escapeHtml(tier)}</span>
          ${task.meta?.type === 'Bug' || task.meta?.type === 'Hotfix' ? `<span class="badge badge-warn">${icon('bug', 11)} Correção</span>` : ''}
          ${task.meta?.tier === 'Prototype' ? `<span class="badge badge-info">${icon('flask', 11)} Protótipo</span>` : ''}
          ${task.status === 'COMMITTED' ? `<span class="badge badge-pass">${icon('lock', 11)} Comitado</span>` : ''}
          ${task.status === 'SHIPPED' ? `<span class="badge badge-pass">${icon('rocket', 11)} Publicado</span>` : ''}
          ${task.filesPending ? '<span class="badge badge-neutral" title="Os arquivos ainda não foram definidos">Falta detalhar</span>' : ''}
          ${showLevelC && task.status !== 'COMMITTED' ? `<span class="badge badge-warn">Level C</span>` : ''}
        </div>
        <span class="task-card-avatar" title="${escapeHtml(task.meta?.assignee || 'Sem agente')}" aria-hidden="true">${escapeHtml(String(task.meta?.assignee || '?').replace(/^@/, '').charAt(0).toUpperCase())}</span>
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          data-action="open-card-menu"
          data-task-id="${escapeHtml(task.id)}"
          aria-label="Ações da tarefa ${escapeHtml(task.title)}"
          title="Mover ou gerenciar tarefa (M)"
        >${icon('more-vertical', 14)}</button>
      </div>

      ${renderOriginTag(task)}
      <div class="task-card-title" title="${escapeHtml(task.title)} (${escapeHtml(task.id)})">${escapeHtml(task.title)}</div>
      ${labels.length > 0 || task.meta?.githubIssue?.number || parentTaskId ? `<div class="task-card-labels mono">${escapeHtml(labels.slice(0, 3).join(' · '))}${task.meta?.githubIssue?.number ? ` #${escapeHtml(task.meta.githubIssue.number)}` : ''}${parentTaskId ? ' · sub' : ''}</div>` : ''}

      ${
        isInvalid
          ? `<div class="task-card-invalid-msg">
              <span>${icon('x-circle', 12)} <strong>Arquivo com erro.</strong> ${escapeHtml(keeperOf(state, task.id)?.missing || task.validationErrors?.[0] || '')}</span>
              <span class="mono" style="opacity:0.85">${escapeHtml(task.filePath || '')}</span>
            </div>`
          : ''
      }

      ${
        isRunning
          ? `<div class="task-card-running-bar">
              <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;">
                <span class="pulse-dot"></span>
                <span>${escapeHtml(activeRun.step || 'Executando')}</span>
              </span>
              <span style="display:inline-flex;align-items:center;gap:6px;">
                <span class="mono tabular" data-elapsed-start="${escapeHtml(activeRun.startedAt)}">${formatElapsed(activeRun.startedAt)}</span>
                <button type="button" class="btn btn-ghost btn-sm" style="height:20px;padding:0 6px;color:inherit;" data-action="focus-run" data-run-id="${escapeHtml(activeRun.runId)}">Log</button>
              </span>
            </div>`
          : ''
      }

      ${
        task.meta?.lastRun?.status === 'failed' && !isRunning && !isTerminal && !['COMMITTED', 'SHIPPED'].includes(task.status)
          ? `<div class="task-card-invalid-msg"><span>${icon('x-circle', 12)} <strong>A última execução falhou.</strong> ${escapeHtml(String(task.meta.lastRun.error || '').slice(0, 160))}</span></div>`
          : ''
      }

      ${renderTrackingRow(task)}

      ${
        !compact
          ? `<div class="task-card-footer">
              <div class="task-card-progress" title="Critérios de aceite">
                <span class="task-card-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${acTotal}" aria-valuenow="${acDone}" aria-label="Critérios de aceite concluídos"><span class="task-card-bar-fill" style="width:${acTotal ? Math.round((acDone / acTotal) * 100) : 0}%"></span></span>
                <span class="mono tabular">${acDone}/${acTotal} ACs</span>
              </div>
              <div class="task-card-footer-right">
                ${task.meta?.schedule?.day ? `<span class="badge ${overdue ? 'badge-danger' : 'badge-neutral'} mono">${overdue ? 'Atrasada · ' : ''}${escapeHtml(formatDayShort(task.meta.schedule.day))}</span>` : ''}
                ${deps.length > 0 ? `<span class="task-card-deps mono" title="Depende de: ${escapeHtml(deps.join(', '))}">${icon('link', 12)} ${deps.length}</span>` : ''}
              </div>
            </div>`
          : ''
      }
    </article>
  `;
}

function renderInlineQuickCreate(laneId, roster) {
  const assignable = (roster || []).filter((a) => !a.readOnly && a.name !== '@committer');
  return `
    <form class="quick-create-card" data-quick-create-form="${escapeHtml(laneId)}">
      <input
        type="text"
        name="title"
        class="input input-sm"
        placeholder="Título da tarefa… (Enter cria)"
        required
        autocomplete="off"
        data-autofocus="true"
      />
      <div class="quick-create-row">
        <select name="priority" class="select select-sm" aria-label="Prioridade">
          <option value="P0">P0</option>
          <option value="P1">P1</option>
          <option value="P2" selected>P2</option>
          <option value="P3">P3</option>
        </select>
        <select name="assignee" class="select select-sm" aria-label="Agente responsável">
          <option value="">Sem agente</option>
          ${assignable.map((a) => `<option value="${escapeHtml(a.name)}" ${a.name === '@developer' ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
        </select>
      </div>
      <div class="quick-create-actions">
        <div style="display:flex;gap:6px;">
          <button type="submit" class="btn btn-primary btn-sm">Criar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="close-quick-create">Cancelar</button>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-action="open-new-task" data-lane="${escapeHtml(laneId)}">Formulário</button>
      </div>
    </form>
  `;
}

function renderKanbanColumn(col, cards, state, ui, { allowQuickCreate = false } = {}) {
  const autoRunOn = Boolean(state.config?.autoRunOnInProgress);
  const isQuickOpen = ui.quickCreateLane === col.id;
  const writeDisabled = writeBlock(state, ui) ? 'disabled' : '';

  return `
    <div
      class="kanban-col"
      data-drop-lane="${escapeHtml(col.lane || col.id)}"
      data-drop-status="${escapeHtml(col.status)}"
      aria-label="Coluna ${escapeHtml(col.title)} (${cards.length})"
    >
      <div class="kanban-col-header" style="border-top-color:${col.accent};">
        <div class="kanban-col-title-wrap">
          <span class="kanban-col-title">${escapeHtml(col.title)}</span>
          <span class="kanban-col-count mono">${cards.length}</span>
        </div>
        ${
          allowQuickCreate
            ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="open-quick-create" data-lane="${escapeHtml(col.id)}" title="Nova tarefa em ${escapeHtml(col.title)}" aria-label="Nova tarefa em ${escapeHtml(col.title)}" ${writeDisabled}>${icon('plus', 14)}</button>`
            : ''
        }
      </div>
      ${
        (col.id === 'in_progress' || col.id === 'IN_PROGRESS') && autoRunOn
          ? `<div class="kanban-col-hint">Solte aqui para auto-executar agente</div>`
          : ''
      }
      <div class="kanban-col-body">
        ${isQuickOpen ? renderInlineQuickCreate(col.id, state.roster) : ''}
        ${
          cards.length === 0 && !isQuickOpen
            ? `<div class="kanban-col-empty">${escapeHtml(col.hint || 'Solte uma tarefa aqui')}</div>`
            : cards.map((t) => renderTaskCard(t, state, ui)).join('')
        }
      </div>
      ${
        allowQuickCreate && !isQuickOpen
          ? `<div class="kanban-col-footer">
              <button type="button" class="btn btn-ghost btn-sm col-quick-add-btn" data-action="open-quick-create" data-lane="${escapeHtml(col.id)}" ${writeDisabled}>
                ${icon('plus', 13)} Nova tarefa
              </button>
            </div>`
          : ''
      }
    </div>
  `;
}


/* ---- Visão geral: preview pop-up (Planejado / Em execução / Em revisão / Concluído) ---- */
const PREVIEW_TAB_FOR = { PLANNING: 'PLANNING', IN_PROGRESS: 'IN_PROGRESS', IN_REVIEW: 'IN_REVIEW', READY_TO_COMMIT: 'DONE', COMMITTED: 'DONE', SHIPPED: 'DONE' };
const PREVIEW_TABS = [
  { id: 'PLANNING', label: 'Planejado', statuses: ['PLANNING'] },
  { id: 'IN_PROGRESS', label: 'Em execução', statuses: ['IN_PROGRESS'] },
  { id: 'IN_REVIEW', label: 'Em revisão', statuses: ['IN_REVIEW'] },
  { id: 'DONE', label: 'Concluído', statuses: ['READY_TO_COMMIT', 'COMMITTED', 'SHIPPED'] },
];

export function renderPreviewModal(state, tabId = 'IN_PROGRESS') {
  const live = (state.tasks || []).filter((t) => !t.meta?.archived);
  const tabs = PREVIEW_TABS.map((tab) => ({ ...tab, items: live.filter((t) => tab.statuses.includes(t.status)) }));
  const current = tabs.find((t) => t.id === tabId) || tabs[1];
  const rows = current.items
    .map((t) => {
      const prio = t.meta?.priority || 'P2';
      const total = t.acceptanceCriteria?.length || 0;
      const done = t.acceptanceCriteria?.filter((a) => a.done).length || 0;
      const pct = total ? Math.round((done / total) * 100) : 0;
      return `
        <li>
          <button type="button" class="preview-row" data-action="open-task" data-task-id="${escapeHtml(t.id)}">
            <span class="prio-pill is-${escapeHtml(String(prio).toLowerCase())} mono"><i class="prio-dot"></i>${escapeHtml(prio)}</span>
            <span class="preview-row-main">
              <span class="preview-row-title">${escapeHtml(t.title)}</span>
              <span class="preview-row-meta mono">${escapeHtml(t.meta?.assignee || 'Sem agente')} · ${escapeHtml(t.id)}</span>
            </span>
            <span class="preview-row-progress"><span class="task-card-bar"><span class="task-card-bar-fill" style="width:${pct}%"></span></span><span class="mono tabular">${done}/${total} ACs</span></span>
            <span class="preview-row-go" aria-hidden="true">${icon('chevron-right', 15)}</span>
          </button>
        </li>`;
    })
    .join('');
  return `
    <section class="modal preview-modal" role="dialog" aria-modal="true" aria-labelledby="preview-title">
      <header class="preview-head">
        <h2 id="preview-title" class="preview-title">Pipeline</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </header>
      <div class="preview-tabs" role="tablist" aria-label="Etapas do pipeline">
        ${tabs.map((t) => `<button type="button" role="tab" aria-selected="${t.id === current.id}" class="preview-tab ${t.id === current.id ? 'is-active' : ''}" data-action="open-preview" data-tab="${t.id}">${escapeHtml(t.label)} <span class="mono">${t.items.length}</span></button>`).join('')}
      </div>
      <div class="preview-body">
        ${rows ? `<ul class="preview-list">${rows}</ul>` : `<div class="fnav-empty"><strong>Nenhum card em ${escapeHtml(current.label)}</strong><span>Quando houver cards nesta etapa, eles aparecem aqui.</span></div>`}
      </div>
      <footer class="preview-foot">
        <button type="button" class="btn btn-secondary btn-sm" data-action="goto-kanban-filter" data-filter="all">Abrir no Quadro</button>
      </footer>
    </section>`;
}

const PIPELINE_COLUMNS = [
  { id: 'in_progress', title: 'Em execução', lane: 'in_progress', status: 'IN_PROGRESS', accent: 'var(--life-in-progress)', hint: 'Agente trabalhando' },
  { id: 'in_review', title: 'Em revisão', lane: 'in_review', status: 'IN_REVIEW', accent: 'var(--life-in-review)', hint: 'Revisão independente' },
  { id: 'done', title: 'Concluído', lane: 'ready', status: 'READY_TO_COMMIT', accent: 'var(--life-committed)', hint: 'Pronto ou comitado' },
];

function isDepSatisfied(depId, allTasks) {
  const dep = allTasks.find((t) => t.id === depId);
  if (!dep) return true; // unknown dependency never blocks
  return dep.status === 'COMMITTED' || dep.status === 'SHIPPED';
}

function renderPipelinePlanned(planned, allTasks, state, ui) {
  const ready = [];
  const waiting = [];
  const cannotStart = (t) => {
    // A main card can start when one of its subtasks can.
    if (t.family?.total) return t.family.children.filter((c) => c.counted).every((c) => cannotStart(allTasks.find((x) => x.id === c.id) || c));
    const deps = Array.isArray(t.meta?.dependsOn) ? t.meta.dependsOn : [];
    return Boolean(t.filesPending) || deps.some((d) => !isDepSatisfied(d, allTasks));
  };
  for (const t of planned) (cannotStart(t) ? waiting : ready).push(t);
  const writeDisabled = writeBlock(state, ui) ? 'disabled' : '';
  const expanded = isAccordionOpen(ui, 'pipeline-waiting', false);
  const shown = expanded ? waiting : waiting.slice(0, 3);
  const hidden = waiting.length - shown.length;
  const isQuickOpen = ui.quickCreateLane === 'planned';
  return `
    <div class="kanban-col pipeline-col" data-drop-lane="planned" data-drop-status="PLANNING" aria-label="Coluna Planejado (${planned.length})">
      <div class="kanban-col-header" style="border-top-color:var(--life-planning);">
        <div class="kanban-col-title-wrap">
          <span class="kanban-col-title">Planejado</span>
          <span class="kanban-col-count mono">${planned.length}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="open-quick-create" data-lane="planned" title="Nova tarefa em Planejado" aria-label="Nova tarefa em Planejado" ${writeDisabled}>${icon('plus', 14)}</button>
      </div>
      <div class="kanban-col-body">
        ${isQuickOpen ? renderInlineQuickCreate('planned', state.roster) : ''}
        <div class="pipeline-group-label is-ready">Pronto para começar <span class="mono">${ready.length}</span></div>
        ${ready.length === 0 ? '<div class="kanban-col-empty">Nada pronto para começar</div>' : ready.map((t) => renderTaskCard(t, state, ui)).join('')}
        ${waiting.length > 0 ? `<div class="pipeline-group-label is-waiting">Ainda não pode começar <span class="mono">${waiting.length}</span></div>
        ${shown.map((t) => renderTaskCard(t, state, ui)).join('')}
        ${waiting.length > 3 ? `<button type="button" class="pipeline-more" data-action="toggle-accordion" data-accordion-id="pipeline-waiting" data-accordion-open="${expanded ? 'true' : 'false'}" aria-expanded="${expanded ? 'true' : 'false'}">${expanded ? 'Recolher cadeia' : `+ ${hidden} aguardando · ver cadeia`}</button>` : ''}` : ''}
      </div>
    </div>`;
}

export function renderKanban(state, ui) {
  return renderReconcileBanner(state, ui) + renderKanbanBoard(state, ui);
}

/* ---- Reconcile with git (never auto-applies: the user selects and confirms) ---- */
const RECON_STATUS = { PLANNING: 'Planejado', IN_PROGRESS: 'Em execução', IN_REVIEW: 'Em revisão', READY_TO_COMMIT: 'Pronto', COMMITTED: 'Comitado', SHIPPED: 'Publicado' };
const RECON_CONF = { high: 'Alta', medium: 'Média', low: 'Baixa' };

export function reconcileCounts(ui) {
  const d = ui.reconcile?.data;
  return { proposals: d?.proposals?.length || 0, blocked: d?.blocked?.length || 0 };
}

export function renderReconcileBanner(state, ui) {
  const r = ui.reconcile || {};
  const { proposals, blocked } = reconcileCounts(ui);
  const undo = r.undo;
  const undoBar = undo
    ? `<div class="recon-undo" role="status">
        <span>${icon('check-circle', 15)} ${undo.applied} ${undo.applied === 1 ? 'card atualizado' : 'cards atualizados'} a partir do git${undo.skipped ? ` · ${undo.skipped} ignorado(s)` : ''}.</span>
        <span class="recon-undo-actions">
          ${undo.token ? `<button type="button" class="btn btn-secondary btn-sm" data-action="reconcile-undo" ${r.busy ? 'disabled' : ''}>Desfazer</button>` : ''}
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="reconcile-dismiss-undo" aria-label="Fechar aviso">${icon('x', 14)}</button>
        </span>
      </div>`
    : '';
  if (proposals === 0 && blocked === 0) return undoBar;
  const d = r.data;
  const parts = [];
  if (proposals) parts.push(`${proposals} ${proposals === 1 ? 'card pode' : 'cards podem'} mudar de coluna`);
  if (blocked) parts.push(`${blocked} ${blocked === 1 ? 'bloqueado' : 'bloqueados'} para revisão manual`);
  const since = d?.commitsSinceOldestOpenCard;
  return `${undoBar}
    <section class="recon-banner" aria-label="Divergências entre o repositório e o quadro">
      <span class="recon-icon" aria-hidden="true">${icon('git-branch', 20)}</span>
      <div class="recon-text">
        <h2 class="recon-title">O repositório avançou além do quadro</h2>
        <p class="recon-sub">${escapeHtml(parts.join(' · '))}${typeof since === 'number' && since > 0 ? ` · ${since} commits desde o card aberto mais antigo` : ''}. Nada é alterado sem a sua confirmação.</p>
      </div>
      <div class="recon-actions">
        <button type="button" class="btn btn-secondary" data-action="open-reconcile">${icon('list-ordered', 14)} Ver divergências</button>
        <button type="button" class="btn btn-primary" data-action="open-reconcile" ${ui.disconnected ? 'disabled' : ''}>${icon('refresh', 14)} Reconciliar com git</button>
      </div>
    </section>`;
}

export function renderReconcileModal(state, ui) {
  const d = ui.reconcile?.data || { proposals: [], blocked: [] };
  const selected = ui.reconcile?.selected || new Set();
  const item = (p) => {
    const conf = ['high', 'medium', 'low'].includes(p.confidence) ? p.confidence : 'low';
    const commits = Array.isArray(p.commits) ? p.commits : [];
    const ev = Array.isArray(p.acEvidence) ? p.acEvidence : [];
    return `
      <li class="recon-item">
        <label class="recon-check">
          <input type="checkbox" data-action="reconcile-toggle" data-task-id="${escapeHtml(p.taskId)}" ${selected.has(p.taskId) ? 'checked' : ''} aria-label="Reconciliar ${escapeHtml(p.title)}" />
        </label>
        <div class="recon-item-main">
          <div class="recon-item-head">
            <strong class="recon-item-title">${escapeHtml(p.title)}</strong>
            <span class="recon-conf is-${conf}">Confiança ${RECON_CONF[conf]}</span>
          </div>
          <div class="recon-move mono">${escapeHtml(RECON_STATUS[p.fromStatus] || p.fromStatus)} ${icon('chevron-right', 12)} ${escapeHtml(RECON_STATUS[p.toStatus] || p.toStatus)}${p.desiredStatus && p.desiredStatus !== p.toStatus ? ` (alvo: ${escapeHtml(RECON_STATUS[p.desiredStatus] || p.desiredStatus)})` : ''}</div>
          ${p.reason ? `<p class="recon-reason">${escapeHtml(p.reason)}</p>` : ''}
          ${commits.length ? `<ul class="recon-commits mono">${commits.slice(0, 5).map((c) => `<li><span class="recon-hash">${escapeHtml(String(c.hash || '').slice(0, 7))}</span> ${escapeHtml(c.subject)}</li>`).join('')}${commits.length > 5 ? `<li>+${commits.length - 5} commits</li>` : ''}</ul>` : ''}
          ${ev.length ? `<p class="recon-ev mono">${ev.length} ${ev.length === 1 ? 'AC com evidência' : 'ACs com evidência'}</p>` : ''}
        </div>
      </li>`;
  };
  const blocked = (d.blocked || [])
    .map((b) => `<li class="recon-item is-blocked"><span class="recon-lock" aria-hidden="true">${icon('lock', 14)}</span><div class="recon-item-main"><strong class="recon-item-title">${escapeHtml(b.title)}</strong><p class="recon-reason">${escapeHtml(b.reason || 'Sem motivo informado')}</p></div></li>`)
    .join('');
  const n = selected.size;
  return `
    <section class="modal recon-modal" role="dialog" aria-modal="true" aria-labelledby="recon-title">
      <header class="preview-head">
        <h2 id="recon-title" class="preview-title">Divergências com o git</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </header>
      <div class="preview-body">
        <h3 class="recon-section">Propostas <span class="mono">${(d.proposals || []).length}</span></h3>
        ${(d.proposals || []).length ? `<ul class="recon-list">${d.proposals.map(item).join('')}</ul>` : '<p class="recon-reason">Nenhuma proposta.</p>'}
        ${blocked ? `<h3 class="recon-section">Bloqueados <span class="mono">${d.blocked.length}</span></h3><p class="recon-reason">Somente leitura: precisam de decisão manual.</p><ul class="recon-list">${blocked}</ul>` : ''}
      </div>
      <footer class="preview-foot recon-foot">
        <span class="recon-note">Confiança baixa vem desmarcada. Nada é aplicado sem este botão.</span>
        <button type="button" class="btn btn-secondary btn-sm" data-action="close-modal">Cancelar</button>
        <button type="button" class="btn btn-primary btn-sm" id="recon-apply-btn" data-action="reconcile-apply" ${n === 0 || ui.reconcile?.busy || ui.disconnected ? 'disabled' : ''}>Reconciliar selecionados (${n})</button>
      </footer>
    </section>`;
}

function renderKanbanBoard(state, ui) {
  const families = boardFamilies(state.families, ui, state.workspace?.id);
  const allTasks = withFamilyStatus(state.tasks || [], families);
  const matched = filterTasks(allTasks, ui.kanbanFilters);
  // The lists of archived and of cancelled cards stay one by one.
  const filtered = ['archived', 'closed'].includes(ui.kanbanFilters.quick) ? matched : groupBoard(allTasks, matched, families);
  const archivedAll = allTasks.filter((t) => Boolean(t.meta?.archived));
  const blockedAll = allTasks.filter((t) => !t.meta?.archived && isBlockedStatus(t.status) && !families?.[t.id]?.total); // a main card is blocked by subtasks already counted
  const closedAll = allTasks.filter((t) => !t.meta?.archived && isTerminalStatus(t.status));
  const filteredBlocked = filtered.filter((t) => !t.meta?.archived && isBlockedStatus(t.status));
  const filteredClosed = filtered.filter((t) => !t.meta?.archived && isTerminalStatus(t.status));

  const autoRun = Boolean(state.config?.autoRunOnInProgress);
  const roster = state.roster || [];
  const hasFilters =
    ui.kanbanFilters.quick !== 'all' ||
    ui.kanbanFilters.origin ||
    ui.kanbanFilters.agent ||
    ui.kanbanFilters.priority ||
    ui.kanbanFilters.tier ||
    ui.kanbanFilters.engine;

  const ghCount = githubCount(ui.github);

  const toolbar = `
    <div class="kanban-toolbar">
      <div class="kanban-toolbar-row">
        <div class="segmented" role="tablist" aria-label="Modo de visualização do Kanban">
          <button type="button" role="tab" aria-selected="${ui.kanbanMode === 'pipeline'}" class="segmented-btn ${ui.kanbanMode === 'pipeline' ? 'is-active' : ''}" data-action="set-kanban-mode" data-mode="pipeline">
            Pipeline
          </button>
          <button type="button" role="tab" aria-selected="${ui.kanbanMode === 'dual'}" class="segmented-btn ${ui.kanbanMode === 'dual' ? 'is-active' : ''}" data-action="set-kanban-mode" data-mode="dual">
            Dois Quadros: Planejamento + Execução
          </button>
          <button type="button" role="tab" aria-selected="${ui.kanbanMode === 'unified'}" class="segmented-btn ${ui.kanbanMode === 'unified' ? 'is-active' : ''}" data-action="set-kanban-mode" data-mode="unified">
            Kanban Unificado
          </button>
        </div>

        <div class="kanban-ops">
          <button type="button" class="btn btn-secondary btn-sm" data-action="open-github-drawer">
            ${icon('github', 14)} GitHub Inbox <span class="badge badge-neutral mono">${escapeHtml(ghCount)}</span>
          </button>
        </div>
      </div>

      <div class="kanban-toolbar-row">
        <div class="filter-pills" role="group" aria-label="Filtros rápidos">
          ${[
            { id: 'all', label: 'Todas' },
            { id: 'blocked', label: `Bloqueadas (${blockedAll.length})` },
            { id: 'bug', label: 'Em correção' },
            { id: 'prototype', label: 'Em prototipagem' },
            { id: 'waiting', label: `Aguardando você (${allTasks.filter(isWaitingUser).length})` },
            { id: 'p0', label: 'P0' },
            { id: 'closed', label: `Canceladas / Descartadas (${closedAll.length})` },
            { id: 'archived', label: `Arquivadas (${archivedAll.length})` },
          ]
            .map(
              (f) => `<button type="button" class="filter-pill ${ui.kanbanFilters.quick === f.id ? 'is-active' : ''}" data-action="set-quick-filter" data-filter="${f.id}">${escapeHtml(f.label)}</button>`
            )
            .join('')}
          ${Object.keys(state.families || {}).length ? looseSwitch(!families) : ''}
        </div>

        <div class="filter-selects">
          ${renderScopeSelects(state, ui)}
          <select class="select select-sm" data-filter-select="agent" aria-label="Filtrar por agente">
            <option value="">Todos agentes</option>
            ${roster.map((a) => `<option value="${escapeHtml(a.name)}" ${ui.kanbanFilters.agent === a.name ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
          </select>
          <select class="select select-sm" data-filter-select="priority" aria-label="Filtrar por prioridade">
            <option value="">Prioridade</option>
            ${['P0', 'P1', 'P2', 'P3'].map((p) => `<option value="${p}" ${ui.kanbanFilters.priority === p ? 'selected' : ''}>${p}</option>`).join('')}
          </select>
          <select class="select select-sm" data-filter-select="tier" aria-label="Filtrar por tier">
            <option value="">Tier</option>
            ${['T2', 'T3', 'Hotfix', 'Prototype'].map((t) => `<option value="${t}" ${ui.kanbanFilters.tier === t ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
          <select class="select select-sm" data-filter-select="engine" aria-label="Filtrar por IA alvo">
            <option value="">IA alvo</option>
            ${ENGINES.map((e) => `<option value="${e.id}" ${ui.kanbanFilters.engine === e.id ? 'selected' : ''}>${e.id}</option>`).join('')}
          </select>
          ${hasFilters ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-kanban-filters">Limpar</button>` : ''}
        </div>
      </div>
    </div>
  `;

  if (ui.projectScope === 'all') return `<div class="all-toolbar">${renderScopeSelects(state, ui)}</div>${renderAllProjects(state, ui)}`;

  // If user specifically filtered for Arquivadas
  if (ui.kanbanFilters.quick === 'archived') {
    const autoArchiveDays = Number(state.config?.autoArchiveDays ?? 7);
    const autoExpireDays = Number(state.config?.autoExpireDays ?? 30);
    const writeDisabled = ui.disconnected ? 'disabled' : '';
    return `
      ${toolbar}
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">${icon('layers', 16)} Arquivadas (${filtered.length})</h2>
            <span class="panel-subtitle">Cards arquivados manualmente ou via TTL (excluídos da fila e do board ativo)</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--text-secondary);">
              Auto-arquivar:
              <select class="select select-sm" data-config-ttl="autoArchiveDays" aria-label="Auto-arquivar após dias" ${writeDisabled}>
                ${[0, 3, 7, 14, 30].map((d) => `<option value="${d}" ${autoArchiveDays === d ? 'selected' : ''}>${d === 0 ? 'Desativado' : `${d}d`}</option>`).join('')}
              </select>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--text-secondary);">
              Auto-expirar:
              <select class="select select-sm" data-config-ttl="autoExpireDays" aria-label="Auto-expirar após dias" ${writeDisabled}>
                ${[0, 7, 14, 30, 60, 90].map((d) => `<option value="${d}" ${autoExpireDays === d ? 'selected' : ''}>${d === 0 ? 'Nunca' : `${d}d`}</option>`).join('')}
              </select>
            </label>
            <button type="button" class="btn btn-secondary btn-sm" data-action="prune-tasks" ${writeDisabled}>
              ${icon('trash', 13)} Limpar expiradas
            </button>
          </div>
        </div>
        <div class="panel-body">
          ${
            filtered.length === 0
              ? `<div class="empty-state"><div class="empty-state-title">Nenhum card arquivado</div></div>`
              : `<div class="closed-grid">${filtered
                  .map(
                    (t) => `
                  <div class="task-card" data-task-card="${escapeHtml(t.id)}" data-priority="${escapeHtml(t.meta?.priority || 'P2')}">
                    <div class="task-card-top">
                      <div class="task-card-badges">
                        <span class="badge ${prioClass(t.meta?.priority || 'P2')} mono">${escapeHtml(t.meta?.priority || 'P2')}</span>
                        <span class="badge badge-neutral">${escapeHtml(getStatusLabel(t.status))}</span>
                        <span class="badge badge-neutral mono">${escapeHtml(formatExpirationHint(t))}</span>
                      </div>
                      <button type="button" class="btn btn-secondary btn-sm" data-action="unarchive-task" data-task-id="${escapeHtml(t.id)}" ${writeDisabled}>Desarquivar</button>
                    </div>
                    <div class="task-card-title">${escapeHtml(t.title)}</div>
                    <div class="task-card-footer">
                      <span class="mono" style="color:var(--text-muted);">${escapeHtml(t.id)}</span>
                      <span class="mono">${escapeHtml(t.meta?.assignee || 'Sem agente')}</span>
                    </div>
                  </div>
                `,
                  )
                  .join('')}</div>`
          }
        </div>
      </section>
    `;
  }

  // If user specifically filtered for Canceladas / Descartadas
  if (ui.kanbanFilters.quick === 'closed') {
    return `
      ${toolbar}
      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title">${icon('ban', 16)} Canceladas &amp; Descartadas (${filteredClosed.length})</h2>
          <span class="panel-subtitle">Tarefas que você escolheu não executar ou substituiu por outra</span>
        </div>
        <div class="panel-body">
          ${
            filteredClosed.length === 0
              ? `<div class="empty-state"><div class="empty-state-title">Nenhuma tarefa cancelada ou supersedida</div></div>`
              : `<div class="closed-grid">${filteredClosed.map((t) => renderTaskCard(t, state, ui)).join('')}</div>`
          }
        </div>
      </section>
    `;
  }

  const blockedStrip =
    filteredBlocked.length > 0
      ? `
      <div class="blocked-strip" aria-label="Tarefas bloqueadas">
        <div class="blocked-strip-header">
          <span>${icon('ban', 15)} Bloqueadas (${filteredBlocked.length})</span>
          <span style="font-weight:500;font-size:12px;">Resolva o bloqueio e clique em Desbloquear para restaurar o status anterior</span>
        </div>
        <div class="blocked-cards-row">
          ${filteredBlocked
            .map(
              (t) => t.family ? renderFamilyCard(t) : `
            <div class="task-card" data-task-card="${escapeHtml(t.id)}" data-priority="${escapeHtml(t.meta?.priority || 'P2')}">
              <div class="task-card-top">
                <div class="task-card-badges">
                  <span class="badge badge-danger">estava em ${escapeHtml(t.blockedFrom || 'PLANNING')}</span>
                  <span class="badge ${prioClass(t.meta?.priority)} mono">${escapeHtml(t.meta?.priority || 'P2')}</span>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-action="unblock-task" data-task-id="${escapeHtml(t.id)}" ${writeBlock(state, ui) ? 'disabled' : ''}>Desbloquear</button>
              </div>
              <div class="task-card-title">${escapeHtml(t.title)}</div>
              <div style="font-size:12px;color:var(--status-danger-text);">${escapeHtml(t.blockedReason || 'Motivo não informado')}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>`
      : '';

  const closedOpen = isAccordionOpen(ui, 'kanban-closed', Boolean(filteredClosed.length > 0 && ui.showClosed));
  const closedCollapsible = renderAccordion({
    id: 'kanban-closed',
    title: 'Canceladas / Descartadas',
    subtitle: 'O que você escolheu não fazer',
    iconName: 'ban',
    badgesHtml: `<span class="badge badge-neutral mono">${filteredClosed.length}</span>`,
    open: closedOpen,
    bodyHtml: `<div class="closed-grid" style="padding-top:12px;">
      ${
        filteredClosed.length === 0
          ? `<p class="panel-subtitle">Nenhuma tarefa cancelada ou supersedida.</p>`
          : filteredClosed.map((t) => renderTaskCard(t, state, ui)).join('')
      }
    </div>`,
  });

  if (ui.kanbanMode === 'pipeline') {
    const planned = filtered.filter((t) => t.status === 'PLANNING' && !t.meta?.archived);
    const flagged = filteredBlocked.length;
    return `
      ${toolbar}
      <div class="boards-stack">
        <div class="pipeline-board">
          ${renderPipelinePlanned(planned, allTasks, state, ui)}
          ${PIPELINE_COLUMNS.map((col) => {
            const cards = filtered.filter((t) => !t.meta?.archived && (col.id === 'done' ? ['READY_TO_COMMIT', 'COMMITTED', 'SHIPPED'].includes(t.status) : t.status === col.status));
            return renderKanbanColumn(col, cards, state, ui);
          }).join('')}
        </div>
        ${flagged > 0 ? blockedStrip : ''}
        ${closedCollapsible}
      </div>
    `;
  }

  if (ui.kanbanMode === 'unified') {
    return `
      ${toolbar}
      <div class="boards-stack">
        <section class="board-section board-unified">
          <div class="board-section-header">
            <div class="board-section-title-group">
              <h2 class="board-section-title">Kanban Unificado do Ciclo</h2>
              <span class="board-section-sub">6 colunas estritas do harness</span>
            </div>
          </div>
          <div class="kanban-columns">
            ${UNIFIED_COLUMNS.map((col) => {
              const cards = filtered.filter((t) => t.status === col.status);
              return renderKanbanColumn(col, cards, state, ui, { allowQuickCreate: col.status === 'PLANNING' });
            }).join('')}
          </div>
          ${blockedStrip}
        </section>
        ${closedCollapsible}
      </div>
    `;
  }

  // Dual-board default
  const planningTasksCount = filtered.filter((t) => ['planned', 'scheduled', 'to_fix'].includes(getTaskLane(t))).length;
  const execTasksCount = filtered.filter((t) => ['queued', 'in_progress', 'in_review', 'ready', 'done'].includes(getTaskLane(t))).length;
  const planningOpen = isAccordionOpen(ui, 'kanban-planning', true);
  const executionOpen = isAccordionOpen(ui, 'kanban-execution', true);

  return `
    ${toolbar}
    <div class="boards-stack">
      <!-- Quadro 1: Planejamento -->
      <section class="board-section board-planning ${planningOpen ? '' : 'is-collapsed'}" aria-label="Quadro de Planejamento">
        <div class="board-section-header">
          <div class="board-section-head-left">
            <button
              type="button"
              class="board-collapse-btn"
              data-action="toggle-accordion"
              data-accordion-id="kanban-planning"
              data-accordion-open="${planningOpen ? 'true' : 'false'}"
              aria-expanded="${planningOpen ? 'true' : 'false'}"
              aria-controls="board-body-planning"
              title="${planningOpen ? 'Recolher Quadro de Planejamento' : 'Expandir Quadro de Planejamento'}"
              aria-label="${planningOpen ? 'Recolher Quadro de Planejamento' : 'Expandir Quadro de Planejamento'}"
            >
              <span class="board-collapse-chevron" aria-hidden="true">${icon('chevron-right', 15)}</span>
            </button>
            <div class="board-section-title-group">
              <h2 class="board-section-title">Planejamento — O que eu quero fazer</h2>
              <span class="badge badge-neutral mono">${planningTasksCount}</span>
              <span class="board-section-sub">${planningOpen ? 'Arraste livremente entre colunas ou para Execução' : 'Recolhido · clique na seta para expandir'}</span>
            </div>
          </div>
          <div class="board-section-head-right">
            <button type="button" class="btn btn-secondary btn-sm" data-action="open-quick-create" data-lane="planned" ${writeBlock(state, ui) ? 'disabled' : ''}>
              ${icon('plus', 13)} Adição rápida
            </button>
          </div>
        </div>
        <div id="board-body-planning" ${planningOpen ? '' : 'hidden'}>
          <div class="kanban-columns">
            ${PLANNING_LANES.map((col) => {
              const cards = filtered.filter((t) => getTaskLane(t) === col.id);
              return renderKanbanColumn(col, cards, state, ui, { allowQuickCreate: true });
            }).join('')}
          </div>
        </div>
      </section>

      <!-- Quadro 2: Execução -->
      <section class="board-section board-execution ${executionOpen ? '' : 'is-collapsed'}" aria-label="Quadro de Execução dos Agentes">
        <div class="board-section-header">
          <div class="board-section-head-left">
            <button
              type="button"
              class="board-collapse-btn"
              data-action="toggle-accordion"
              data-accordion-id="kanban-execution"
              data-accordion-open="${executionOpen ? 'true' : 'false'}"
              aria-expanded="${executionOpen ? 'true' : 'false'}"
              aria-controls="board-body-execution"
              title="${executionOpen ? 'Recolher Quadro de Execução' : 'Expandir Quadro de Execução'}"
              aria-label="${executionOpen ? 'Recolher Quadro de Execução' : 'Expandir Quadro de Execução'}"
            >
              <span class="board-collapse-chevron" aria-hidden="true">${icon('chevron-right', 15)}</span>
            </button>
            <div class="board-section-title-group">
              <h2 class="board-section-title">Execução — O que está sendo feito pelos agentes</h2>
              <span class="badge badge-neutral mono">${execTasksCount}</span>
              <span class="board-section-sub">${executionOpen ? 'Pipeline vivo de agentes' : 'Recolhido · clique na seta para expandir'}</span>
            </div>
          </div>
          <div class="board-section-head-right">
            ${
              blockedAll.length > 0
                ? `<button type="button" class="badge badge-pill badge-danger" data-action="set-quick-filter" data-filter="blocked">${icon('ban', 12)} Bloqueadas (${blockedAll.length})</button>`
                : ''
            }
          </div>
        </div>
        <div id="board-body-execution" ${executionOpen ? '' : 'hidden'}>
          <div class="kanban-columns">
            ${EXECUTION_LANES.map((col) => {
              const cards = filtered.filter((t) => getTaskLane(t) === col.id);
              return renderKanbanColumn(col, cards, state, ui, { allowQuickCreate: col.id === 'queued' });
            }).join('')}
          </div>
          ${blockedStrip}
        </div>
      </section>

      ${closedCollapsible}
    </div>
  `;
}

/* ==========================================================================
   View 3: GitHub Inbox (Full View & Side Drawer)
   ========================================================================== */

/** State of the inbox after a request. An answer that does not say its mode is an error, never a demo. */
export function githubState(res, err = null) {
  const known = !err && ['live', 'demo', 'offline', 'error'].includes(res?.mode);
  if (!known || res.mode === 'error') {
    return { loading: false, loaded: known, mode: known ? 'error' : null, issues: [], hint: '', error: err?.message || res?.message || res?.error || 'Resposta inesperada do Hub.' };
  }
  return { loading: false, loaded: true, mode: res.mode, issues: res.issues || [], hint: res.hint || res.message || '', error: null };
}

/** Number shown in the badges: real items only, unknown otherwise. */
export const githubCount = (gh) => (gh?.loaded && gh.mode === 'live' ? String((gh.issues || []).length) : '—');

const GH_EXAMPLE_BADGE = '<span class="badge badge-warn">Exemplo, não existe no GitHub</span>';

function ghIsPr(iss) {
  return iss.kind === 'pr_review' || Boolean(iss.pull_request) || Boolean(iss.isPullRequest);
}

function ghLabelName(l) {
  return typeof l === 'string' ? l : l?.name || '';
}

export function renderGithubInbox(state, ui, { isDrawer = false } = {}) {
  const gh = ui.github || { loading: false, loaded: false, mode: null, issues: [], error: null, hint: '' };
  const waiting = gh.loading || (!gh.loaded && !gh.error);
  const importedNums = new Set(
    (state.tasks || [])
      .map((t) => t.meta?.githubIssue ? `${t.meta.githubIssue.repo || ''}#${t.meta.githubIssue.number}` : null)
      .filter(Boolean)
  );

  const search = (ui.ghFilterSearch || '').toLowerCase();
  const kindFilter = ui.ghFilterKind || 'all';
  const all = waiting || gh.error ? [] : gh.issues || [];
  const matchesSearch = (iss) =>
    !search || `#${iss.number} ${iss.title} ${iss.repo || ''} ${(iss.labels || []).map(ghLabelName).join(' ')}`.toLowerCase().includes(search);

  // Repositories present in the (searched) inbox, busiest first.
  const repoCounts = new Map();
  for (const iss of all) {
    if (!matchesSearch(iss)) continue;
    const r = iss.repo || '—';
    repoCounts.set(r, (repoCounts.get(r) || 0) + 1);
  }
  const repos = [...repoCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const repoFilter = repoCounts.has(ui.ghFilterRepo) ? ui.ghFilterRepo : 'all';
  const inRepo = (iss) => repoFilter === 'all' || (iss.repo || '—') === repoFilter;

  // Type counts are scoped to the selected repository.
  const kindCounts = { all: 0, issue: 0, pr_review: 0 };
  for (const iss of all) {
    if (!matchesSearch(iss) || !inRepo(iss)) continue;
    kindCounts.all += 1;
    kindCounts[ghIsPr(iss) ? 'pr_review' : 'issue'] += 1;
  }

  const issues = all.filter(
    (iss) => matchesSearch(iss) && inRepo(iss) && (kindFilter === 'all' || (kindFilter === 'pr_review') === ghIsPr(iss))
  );

  // owner/name -> name, unless two owners share a repo name.
  const shortNames = repos.map(([r]) => r.split('/').pop());
  const repoLabel = (r) => (shortNames.filter((n) => n === r.split('/').pop()).length > 1 ? r : r.split('/').pop());

  const writeDisabled = ui.disconnected ? 'disabled' : '';

  const examplesNote = '<strong>Os itens abaixo são exemplos: não existem no GitHub e ninguém os criou.</strong>';
  const demoBanner =
    waiting || gh.error
      ? ''
      : gh.mode === 'demo'
      ? `
      <div class="gh-banner">
        <div style="display:flex;flex-direction:column;gap:4px;">
          <div style="display:flex;align-items:center;gap:6px;">
            ${icon('alert-triangle', 15)}
            <strong>GitHub não configurado neste Hub</strong>
          </div>
          ${examplesNote}
          <span>${escapeHtml(gh.hint || 'Defina GITHUB_TOKEN ou faça login com gh auth login para sincronizar issues reais.')}</span>
          <code class="mono" style="font-size:11px;opacity:0.9;">$env:GITHUB_TOKEN="ghp_..."</code>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="refresh-github">Testar conexão</button>
      </div>`
      : gh.mode === 'offline'
      ? `
      <div class="gh-banner">
        <div style="display:flex;flex-direction:column;gap:4px;">
          <div style="display:flex;align-items:center;gap:6px;">
            ${icon('alert-triangle', 15)}
            <strong>GitHub fora do alcance</strong>
          </div>
          ${examplesNote}
          <span>${escapeHtml(gh.hint || 'Sem conexão com a API do GitHub no momento.')}</span>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="refresh-github">Tentar novamente</button>
      </div>`
      : '';

  const kindOptions = [
    { id: 'all', label: 'Todos' },
    { id: 'issue', label: 'Issues' },
    { id: 'pr_review', label: 'PRs p/ review' },
  ];

  const filtersBar = `
    <div class="gh-filters">
      <input type="search" class="input input-sm" style="flex:1;min-width:150px;" placeholder="Filtrar por #número, título ou label…" value="${escapeHtml(ui.ghFilterSearch || '')}" data-gh-search="true" />
      <button type="button" class="btn btn-secondary btn-sm" data-action="refresh-github" ${gh.loading ? 'disabled' : ''}>
        ${icon(gh.loading ? 'spinner' : 'refresh', 13, gh.loading ? 'spin' : '')} Atualizar
      </button>
    </div>
    ${
      repos.length > 0
        ? `<div class="gh-chipbar" role="group" aria-label="Filtrar por repositório">
            <button type="button" class="gh-chip ${repoFilter === 'all' ? 'is-active' : ''}" data-action="gh-set-repo" data-repo="all" aria-pressed="${repoFilter === 'all'}">
              Todos <span class="gh-chip-count tabular">${[...repoCounts.values()].reduce((a, b) => a + b, 0)}</span>
            </button>
            ${repos
              .map(
                ([r, n]) => `
              <button type="button" class="gh-chip ${repoFilter === r ? 'is-active' : ''}" data-action="gh-set-repo" data-repo="${escapeHtml(r)}" title="${escapeHtml(r)}" aria-pressed="${repoFilter === r}">
                ${icon('github', 12)} ${escapeHtml(repoLabel(r))} <span class="gh-chip-count tabular">${n}</span>
              </button>`
              )
              .join('')}
          </div>
          <div class="gh-kindbar" role="group" aria-label="Filtrar por tipo">
            ${kindOptions
              .map(
                (k) => `
              <button type="button" class="gh-kind ${kindFilter === k.id ? 'is-active' : ''}" data-action="gh-set-kind" data-kind="${k.id}" aria-pressed="${kindFilter === k.id}">
                ${k.label} <span class="gh-chip-count tabular">${kindCounts[k.id]}</span>
              </button>`
              )
              .join('')}
          </div>`
        : ''
    }
  `;

  const listHtml = waiting
    ? `<p class="panel-subtitle" role="status">Consultando o GitHub…</p><div class="skeleton-page"><div class="skeleton-box" style="height:64px;"></div><div class="skeleton-box" style="height:64px;"></div><div class="skeleton-box" style="height:64px;"></div></div>`
    : gh.error
    ? `<div class="error-box"><strong>Não foi possível consultar o GitHub</strong><span>${escapeHtml(gh.error)}</span><div><button type="button" class="btn btn-secondary btn-sm" data-action="refresh-github">Tentar novamente</button></div></div>`
    : issues.length === 0
    ? `<div class="empty-state">
        <div class="empty-state-icon">${icon('github', 28)}</div>
        <div class="empty-state-title">Nenhum item encontrado no Inbox</div>
        <div class="empty-state-desc">Nenhuma issue aberta ou PR aguardando review corresponde ao filtro atual.</div>
      </div>`
    : `<div class="gh-list">
        ${issues
          .map((iss) => {
            const key = `${iss.repo || ''}#${iss.number}`;
            const isPr = ghIsPr(iss);
            const already = importedNums.has(key);
            const labels = (iss.labels || []).map(ghLabelName).filter(Boolean).slice(0, 3);
            const safeUrl = iss.demo ? '' : safeHttpUrl(iss.url);
            return `
            <article class="gh-item" data-gh-select="${escapeHtml(key)}" ${iss.demo ? '' : `draggable="${!already && !ui.disconnected ? 'true' : 'false'}" data-gh-drag="${escapeHtml(key)}"`}>
              <div class="gh-item-main">
                <div class="gh-item-meta">
                  ${isPr ? `<span class="badge badge-info">${icon('git-pr', 11)} PR</span>` : `<span class="badge badge-neutral">Issue</span>`}
                  <span class="mono">#${escapeHtml(iss.number)}</span>
                  ${iss.repo && repoFilter === 'all' ? `<span class="mono gh-item-repo" title="${escapeHtml(iss.repo)}">${escapeHtml(repoLabel(iss.repo))}</span>` : ''}
                  ${iss.demo ? GH_EXAMPLE_BADGE : ''}
                  ${iss.updatedAt ? `<span class="gh-item-time">${formatRelativeTime(iss.updatedAt)}</span>` : ''}
                </div>
                <div class="gh-item-title">${escapeHtml(iss.title)}</div>
                ${labels.length > 0 ? `<div class="gh-item-labels">${labels.map((l) => `<span class="badge badge-neutral">${escapeHtml(l)}</span>`).join('')}</div>` : ''}
              </div>
              <div class="gh-item-actions">
                ${
                  already
                    ? `<span class="badge badge-pass">${icon('check-circle', 11)} Importada</span>`
                    : iss.demo
                    ? ''
                    : `<button type="button" class="btn btn-secondary btn-sm" data-action="gh-import" data-gh-key="${escapeHtml(key)}" data-auto-run="false" ${writeDisabled}>${icon('plus', 12)} Importar</button>`
                }
                <button type="button" class="btn btn-ghost btn-sm" data-action="open-gh-preview" data-gh-key="${escapeHtml(key)}">Prévia</button>
                ${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-icon btn-sm" aria-label="Abrir no GitHub" title="Abrir no GitHub">${icon('external-link', 13)}</a>` : ''}
              </div>
            </article>`;
          })
          .join('')}
      </div>`;

  if (isDrawer) {
    return `
      <div class="drawer-header">
        <div>
          <h2 class="modal-title">${icon('github', 18)} GitHub Inbox</h2>
          <p class="panel-subtitle">Importe em 1 clique ou arraste para Planejamento</p>
        </div>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-drawers" aria-label="Fechar GitHub Inbox">${icon('x', 16)}</button>
      </div>
      <div class="drawer-body">
        ${demoBanner}
        ${filtersBar}
        ${listHtml}
      </div>
    `;
  }

  return `
    <div class="gh-stack">
      ${demoBanner}
      ${filtersBar}
      ${listHtml}
    </div>
  `;
}

/* Shared navigation for detail modals: back link + prev/next within the list the modal was opened from. */
export function modalBackLink(nav) {
  if (!nav?.backLabel) return '';
  return `<button type="button" class="btn btn-ghost btn-sm modal-back" data-action="modal-back">${icon('chevron-left', 13)} ${escapeHtml(nav.backLabel)}</button>`;
}

export function modalNavTools(nav) {
  if (!nav || nav.total < 2) return '';
  return `
    <div class="modal-header-tools" role="group" aria-label="Navegar entre itens">
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="modal-prev" aria-label="Anterior" title="Anterior (←)" ${nav.pos <= 1 ? 'disabled' : ''}>${icon('chevron-left', 15)}</button>
      <span class="modal-nav-pos mono tabular">${nav.pos}/${nav.total}</span>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="modal-next" aria-label="Próximo" title="Próximo (→)" ${nav.pos >= nav.total ? 'disabled' : ''}>${icon('chevron-right', 15)}</button>
    </div>`;
}

export function renderGithubPreviewModal(iss, { imported = false, disabled = false, nav = null } = {}) {
  if (!iss) return '';
  const key = `${iss.repo || ''}#${iss.number}`;
  const labels = (iss.labels || []).map(ghLabelName).filter(Boolean);
  const safeUrl = iss.demo ? '' : safeHttpUrl(iss.url);
  return `
    <div class="modal modal-wide" role="dialog" aria-label="Prévia da issue">
      <div class="modal-header">
        <div class="modal-heading">
          <div class="gh-item-meta">
            ${ghIsPr(iss) ? `<span class="badge badge-info">${icon('git-pr', 11)} PR aguardando review</span>` : `<span class="badge badge-neutral">Issue</span>`}
            <span class="mono">#${escapeHtml(iss.number)}</span>
            ${iss.repo ? `<span class="mono gh-item-repo">${escapeHtml(iss.repo)}</span>` : ''}
            ${iss.mode === 'live' ? `<span class="badge badge-pass">Live GitHub</span>` : ''}
            ${iss.demo ? GH_EXAMPLE_BADGE : ''}
          </div>
          <h2 class="modal-title">${escapeHtml(iss.title)}</h2>
        </div>
        <div class="modal-header-end">
          ${modalNavTools(nav)}
          <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
        </div>
      </div>
      <div class="modal-body">
        ${iss.updatedAt || labels.length > 0 ? `
          <div class="gh-item-meta">
            ${iss.updatedAt ? `<span class="gh-item-time">Atualizada ${formatRelativeTime(iss.updatedAt)}</span>` : ''}
            ${labels.map((l) => `<span class="badge badge-neutral">${escapeHtml(l)}</span>`).join('')}
          </div>` : ''}
        <div class="gh-preview-body">${escapeHtml(iss.body || 'Sem descrição detalhada.')}</div>
      </div>
      <div class="modal-footer is-split">
        ${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">${icon('external-link', 14)} Abrir no GitHub</a>` : '<span></span>'}
        <div class="modal-footer-group">
          ${
            imported
              ? `<span class="badge badge-pass">${icon('check-circle', 11)} Já importada</span>`
              : iss.demo
              ? ''
              : `<button type="button" class="btn btn-secondary" data-action="gh-import" data-gh-key="${escapeHtml(key)}" data-auto-run="false" ${disabled ? 'disabled' : ''}>${icon('plus', 14)} Importar p/ Planejamento</button>
                 <button type="button" class="btn btn-primary" data-action="gh-import" data-gh-key="${escapeHtml(key)}" data-auto-run="true" ${disabled ? 'disabled' : ''}>${icon('play', 14)} Importar e Executar</button>`
          }
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   View 4: Fila de Demanda
   ========================================================================== */

/** Why the server would refuse to run this card, or '' (also while the engine list is not loaded). */
function engineBlockReason(state, ui, task) {
  const engine = task?.meta?.aiEngine || state.config?.defaultEngine || 'mock';
  if (ui.engines?.find((e) => e.id === engine)?.approved !== false) return '';
  return `IA ${engine} não aprovada: execuções com IA real exigem aprovação explícita do usuário.`;
}

export function renderQueueView(state, ui) {
  if (ui.projectScope === 'all') return `<div class="all-toolbar">${renderScopeSelects(state, ui)}</div>${renderAllProjects(state, ui)}`;
  const queue = state.queue || { eligible: [], ineligible: [] };
  const agentFilter = ui.queueAgentFilter || '';
  const typeFilter = ui.queueTypeFilter || 'all';
  const roster = state.roster || [];

  const filterItem = (item) => {
    const agent = item.targetAgent || item.agent;
    const dType = item.kind || item.demandType || item.type || 'build';
    if (agentFilter && agent !== agentFilter) return false;
    if (typeFilter !== 'all' && dType !== typeFilter) return false;
    if (ui.kanbanFilters?.origin && !matchesOrigin(taskOf(state, item.taskId) || {}, ui.kanbanFilters.origin)) return false;
    return true;
  };

  const eligible = (queue.eligible || []).filter(filterItem);
  const ineligible = (queue.ineligible || []).filter(filterItem);

  const seenAgentFirst = new Set();

  return `
    <div style="display:flex;flex-direction:column;gap:var(--space-4);">
      <div class="queue-toolbar">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${renderScopeSelects(state, ui)}
          <select class="select select-sm" style="width:auto;" data-queue-agent="true" aria-label="Filtrar fila por agente">
            <option value="">Todos os agentes</option>
            ${roster.map((a) => `<option value="${escapeHtml(a.name)}" ${agentFilter === a.name ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
          </select>
          <div class="filter-pills">
            ${[
              { id: 'all', label: 'Todos' },
              { id: 'build', label: 'Construir' },
              { id: 'review', label: 'Revisar' },
              { id: 'commit', label: 'Comitar' },
            ]
              .map(
                (t) => `<button type="button" class="filter-pill ${typeFilter === t.id ? 'is-active' : ''}" data-action="set-queue-type" data-type="${t.id}">${t.label}</button>`
              )
              .join('')}
          </div>
        </div>
        <span class="queue-legend">Ordenação: Prioridade P0→P3 · Hoje primeiro · Ordem manual · Mais antiga</span>
      </div>

      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title">${icon('list-ordered', 16)} Elegíveis na Fila (${eligible.length})</h2>
        </div>
        ${
          eligible.length === 0
            ? `<div class="empty-state">
                <div class="empty-state-icon">${icon('list-ordered', 28)}</div>
                <div class="empty-state-title">Fila vazia — nenhuma tarefa elegível no momento</div>
                <div class="empty-state-desc">Atribua um agente a uma tarefa válida em Planejamento para que ela apareça aqui.</div>
                <div class="empty-state-actions"><button type="button" class="btn btn-secondary btn-sm" data-nav-jump="kanban">Ir para o Kanban</button></div>
              </div>`
            : `<div style="overflow-x:auto;">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Posição</th>
                      <th>Demanda</th>
                      <th>Tarefa</th>
                      <th>Agente</th>
                      <th>IA / Agenda</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    ${eligible
                      .map((item, idx) => {
                        const agent = item.targetAgent || item.agent;
                        const dType = item.kind || item.demandType || item.type || 'build';
                        const isFirstForAgent = Boolean(item.isNext) || (Boolean(agent) && !seenAgentFirst.has(agent));
                        if (agent) seenAgentFirst.add(agent);
                        const schedDay = item.scheduleDay || item.scheduledDay;
                        const blockReason = dType === 'commit' ? '' : engineBlockReason(state, ui, taskOf(state, item.taskId));
                        const agents = liveAgents(taskOf(state, item.taskId), state);
                        const typeBadge =
                          dType === 'commit'
                            ? `<span class="badge badge-pass">${icon('lock', 11)} Comitar</span>`
                            : dType === 'review'
                            ? `<span class="badge badge-warn">Revisar</span>`
                            : `<span class="badge badge-accent">Construir</span>`;
                        return `
                        <tr>
                          <td class="mono tabular">
                            #${idx + 1}
                            ${isFirstForAgent ? `<span class="badge badge-pass" style="margin-left:4px;">Próximo</span>` : ''}
                          </td>
                          <td>${typeBadge}</td>
                          <td>
                            ${renderOriginTag(taskOf(state, item.taskId) || {})}
                            <div style="font-weight:600;">${escapeHtml(item.title || item.taskId)}</div>
                            ${agents.length ? `<div class="queue-why">Agora: ${escapeHtml(joinNames(agents.map((a) => a.agent)))}</div>` : keeperOf(state, item.taskId) ? `<div class="queue-why">${escapeHtml(keeperOf(state, item.taskId).why)}</div>` : ''}
                            ${blockReason ? `<div class="queue-why">${escapeHtml(blockReason)}</div>` : ''}
                            <div style="display:flex;gap:5px;margin-top:3px;">
                              <span class="badge ${prioClass(item.priority)} mono">${escapeHtml(item.priority || 'P2')}</span>
                              <span class="badge badge-neutral mono">${escapeHtml(item.tier || 'T2')}</span>
                            </div>
                          </td>
                          <td class="mono">${escapeHtml(agent || '—')}</td>
                          <td class="mono" style="font-size:12px;color:var(--text-secondary)">
                            ${escapeHtml(item.aiEngine || 'mock')} ${schedDay ? `· ${escapeHtml(formatDayShort(schedDay))}` : ''}
                          </td>
                          <td style="text-align:right;white-space:nowrap;">
                            <button type="button" class="btn btn-secondary btn-sm" data-action="open-task" data-task-id="${escapeHtml(item.taskId)}">Abrir</button>
                            ${
                              dType === 'commit'
                                ? `<button type="button" class="btn btn-primary btn-sm" data-action="commit-task-now" data-task-id="${escapeHtml(item.taskId)}" ${writeBlock(state, ui) ? 'disabled' : ''}>${icon('git-commit', 12)} Comitar</button>`
                                : agents.length
                                ? ''
                                : `<button type="button" class="btn btn-primary btn-sm" data-action="run-task-now" data-task-id="${escapeHtml(item.taskId)}" data-agent="${escapeHtml(agent || '')}" ${blockReason ? `disabled title="${escapeHtml(blockReason)}"` : writeBlock(state, ui) ? 'disabled' : ''}>${icon('play', 12)} Executar</button>`
                            }
                          </td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>

      <details class="panel" ${ineligible.length > 0 ? 'open' : ''}>
        <summary class="panel-header" style="cursor:pointer;list-style:none;">
          <h2 class="panel-title">${icon('alert-triangle', 16)} Não Elegíveis (${ineligible.length})</h2>
          <span class="panel-subtitle">${(() => {
            const kinds = ineligible.map((i) => keeperOf(state, i.taskId)?.kind);
            const n = (k) => kinds.filter((x) => x === k).length;
            return [`${n('ask')} ${n('ask') === 1 ? 'espera' : 'esperam'} uma decisão`, `${n('work')} ${n('work') === 1 ? 'precisa' : 'precisam'} ser ${n('work') === 1 ? 'completado' : 'completados'}`, `${n('wait')} ${n('wait') === 1 ? 'libera' : 'liberam'} sozinhos`].join(', ');
          })()}</span>
        </summary>
        ${
          ineligible.length === 0
            ? `<div class="panel-body"><p class="panel-subtitle">Nenhum item inelegível.</p></div>`
            : `<div class="live-list">
                ${[...ineligible]
                  .sort((a, b) => ['ask', 'work', 'fix', 'wait', 'ok'].indexOf(keeperOf(state, a.taskId)?.kind) - ['ask', 'work', 'fix', 'wait', 'ok'].indexOf(keeperOf(state, b.taskId)?.kind))
                  .map(
                    (item) => `
                  <div class="live-row queue-row">
                    <div class="live-row-main">
                      ${renderOriginTag(taskOf(state, item.taskId) || {})}
                      <div class="live-row-title">${escapeHtml(item.title || item.taskId)}</div>
                      ${renderKeeperNote(keeperOf(state, item.taskId), { writeDisabled: writeBlock(state, ui) ? 'disabled' : '', agents: liveAgents(taskOf(state, item.taskId), state) }) || `<p class="keeper-why">${escapeHtml(item.reason || '')}</p>`}
                    </div>
                    <button type="button" class="btn btn-secondary btn-sm" data-action="open-task" data-task-id="${escapeHtml(item.taskId)}">Abrir</button>
                  </div>
                `
                  )
                  .join('')}
              </div>`
        }
      </details>
    </div>
  `;
}

/* ==========================================================================
   View 5: Agenda Semanal (Seg–Dom)
   ========================================================================== */

export function renderScheduleView(state, ui) {
  const days = getWeekDays(ui.scheduleWeekOffset || 0);
  const rangeLabel = `${days[0].dayNum} ${days[0].monthShort} – ${days[6].dayNum} ${days[6].monthShort}`;
  const tasks = (state.tasks || []).filter((t) => !t.meta?.archived && !isTerminalStatus(t.status));
  const isCompletedStatus = (status) => status === 'COMMITTED' || status === 'SHIPPED';
  const unscheduled = tasks.filter((t) => !t.meta?.schedule?.day && !isCompletedStatus(t.status));
  const weekIso = new Set(days.map((d) => d.iso));
  const scheduledInWeek = tasks.filter((t) => weekIso.has(t.meta?.schedule?.day)).length;

  const search = (ui.scheduleSearch || '').toLowerCase();
  const filteredUnscheduled = unscheduled.filter((t) =>
    !search || t.title.toLowerCase().includes(search) || t.id.toLowerCase().includes(search)
  );

  const draggable = !ui.disconnected ? 'true' : 'false';

  const calEvents = Array.isArray(ui.calendar?.events) ? ui.calendar.events : [];
  const card = (t, { scheduled }) => {
    const sch = t.meta?.schedule || {};
    const dest = sch.destination || 'working_tree';
    const levelC = scheduled && isLevelCDestination(dest);
    const overdue = scheduled && isOverdue(t);
    const done = t.status === 'COMMITTED' || t.status === 'SHIPPED';
    const agent = (scheduled ? sch.agent : null) || t.meta?.assignee || 'Sem agente';
    const prio = t.meta?.priority || 'P2';
    return `
      <article class="sched-card" draggable="${draggable}" data-schedule-drag="${escapeHtml(t.id)}" data-action="open-schedule-modal" data-task-id="${escapeHtml(t.id)}" tabindex="0" aria-label="${escapeHtml(t.title)}: abrir agendamento">
        <div class="sched-card-top">
          <span class="sched-grip" aria-hidden="true">${icon('grip', 12)}</span>
          <span class="prio-pill is-${escapeHtml(String(prio).toLowerCase())} mono"><i class="prio-dot"></i>${escapeHtml(prio)}</span>
          ${done ? `<span class="badge badge-pass">Concluída</span>` : overdue ? `<span class="badge badge-danger">Atrasada</span>` : ''}
          <span class="task-card-avatar" title="${escapeHtml(agent)}" aria-hidden="true">${escapeHtml(String(agent).replace(/^@/, '').charAt(0).toUpperCase() || '?')}</span>
        </div>
        ${renderOriginTag(t)}
        <div class="sched-card-title">${escapeHtml(t.title)}</div>
        <div class="sched-card-agent mono">${escapeHtml(agent)}</div>
        ${scheduled ? `<span class="sched-dest ${levelC ? 'is-levelc' : ''}" title="${levelC ? 'Destino Level C: pede confirmação antes de executar' : escapeHtml(getDestinationLabel(dest))}">${levelC ? icon('alert-triangle', 12) : '<i class="fnav-dot"></i>'} ${escapeHtml(getDestinationLabel(dest))}${levelC ? ' · pede confirmação' : ''}</span>` : ''}
      </article>`;
  };

  const levelCCount = tasks.filter((t) => weekIso.has(t.meta?.schedule?.day) && isLevelCDestination(t.meta?.schedule?.destination)).length;
  const dayLoad = days.map((d) => tasks.filter((t) => t.meta?.schedule?.day === d.iso).length);
  const freeDays = days.filter((d, i) => dayLoad[i] === 0 && !d.isToday).length;
  const trayOpen = isAccordionOpen(ui, 'sched-tray', true);
  const firstUnscheduled = filteredUnscheduled[0] || unscheduled[0];

  return `
    <div class="sched-stack">
      <div class="schedule-header">
        <p class="page-sub">Quando cada card será executado, por qual agente e com qual destino.</p>
        <div class="schedule-controls">
          <div class="schedule-nav">
            <button type="button" class="btn btn-secondary btn-icon btn-sm" data-action="schedule-week" data-delta="-1" aria-label="Semana anterior">${icon('chevron-left', 14)}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="schedule-week" data-delta="0" title="Voltar para a semana atual"><strong class="schedule-range">${escapeHtml(rangeLabel)}</strong></button>
            <button type="button" class="btn btn-secondary btn-icon btn-sm" data-action="schedule-week" data-delta="1" aria-label="Próxima semana">${icon('chevron-right', 14)}</button>
          </div>
          <button type="button" class="btn btn-primary" data-action="open-schedule-modal" data-task-id="${escapeHtml(firstUnscheduled?.id || '')}" ${!firstUnscheduled || ui.disconnected ? 'disabled' : ''} title="${firstUnscheduled ? 'Agendar o primeiro card sem data' : 'Todos os cards abertos já têm data'}">${icon('plus', 14)} Agendar card</button>
        </div>
      </div>

      <div class="sched-chips" role="list" aria-label="Resumo da semana">
        <span class="sched-chip" role="listitem"><i class="stat-dot" style="background:var(--life-in-progress)"></i>${scheduledInWeek} ${scheduledInWeek === 1 ? 'card na semana' : 'cards na semana'}</span>
        <span class="sched-chip ${levelCCount ? 'is-warn' : ''}" role="listitem"><i class="stat-dot" style="background:var(--life-in-review)"></i>${levelCCount} pede confirmação</span>
        <span class="sched-chip" role="listitem"><i class="stat-dot" style="background:var(--life-committed)"></i>${freeDays} ${freeDays === 1 ? 'dia livre' : 'dias livres'} para encaixar</span>
      </div>

      <div class="schedule-grid sched-lanes">
        ${days
          .map((day, i) => {
            const dayTasks = tasks.filter((t) => t.meta?.schedule?.day === day.iso);
            const rotina = calEvents.filter((ev) => ev.date === day.iso && ev.status !== 'done');
            const empty = dayTasks.length === 0 && rotina.length === 0;
            const mode = day.isToday ? 'is-today' : empty ? 'is-free' : 'has-cards';
            return `
            <div class="day-col sched-lane ${mode}" data-schedule-drop-day="${escapeHtml(day.iso)}" role="group" aria-label="${escapeHtml(day.shortName)} ${escapeHtml(day.dayNum)}${day.isToday ? ', hoje' : ''}">
              <div class="day-col-header">
                <span class="day-col-name"><strong class="sched-daynum">${escapeHtml(String(Number(day.dayNum)))}</strong> ${escapeHtml(day.shortName.toUpperCase())}</span>
                ${day.isToday ? `<span class="sched-today">HOJE</span>` : ''}
              </div>
              <div class="day-col-body">
                ${rotina
                  .map((ev) => `<div class="sched-rotina"><span class="sched-rotina-kind">Rotina</span><span class="sched-rotina-title">${escapeHtml(ev.title)}</span>${ev.startTime ? `<span class="mono">${escapeHtml(ev.startTime)}${ev.endTime ? ` - ${escapeHtml(ev.endTime)}` : ''}</span>` : ''}</div>`)
                  .join('')}
                ${dayTasks.map((t) => card(t, { scheduled: true })).join('')}
                ${day.isToday ? `<div class="sched-drop-hint">${icon('plus', 13)} Solte um card aqui</div>` : ''}
                ${empty && !day.isToday ? `<div class="sched-free"><span class="sched-free-plus" aria-hidden="true">${icon('plus', 14)}</span><span>Livre</span></div>` : ''}
              </div>
            </div>`;
          })
          .join('')}
      </div>

      <section class="panel sched-tray" data-schedule-drop-tray="true" aria-label="Tarefas não agendadas">
        <div class="panel-header">
          <h2 class="panel-title">
            <button type="button" class="fnav-section-toggle sched-tray-toggle" data-action="toggle-accordion" data-accordion-id="sched-tray" data-accordion-open="${trayOpen ? 'true' : 'false'}" aria-expanded="${trayOpen ? 'true' : 'false'}">
              <span class="fnav-section-chevron ${trayOpen ? 'is-open' : ''}" aria-hidden="true">${icon('chevron-right', 14)}</span>
              Não agendadas <span class="mono tabular sched-tray-count">${unscheduled.length}</span>
            </button>
          </h2>
          ${trayOpen ? `<input type="search" class="input input-sm sched-tray-search" placeholder="Buscar tarefa…" aria-label="Buscar tarefa não agendada" value="${escapeHtml(ui.scheduleSearch || '')}" data-schedule-search="true" />` : ''}
          <span class="sched-tray-note">arraste um card até o dia desejado</span>
        </div>
        ${
          trayOpen
            ? `<div class="sched-tray-body">
          ${
            filteredUnscheduled.length === 0
              ? `<p class="sched-tray-empty">${unscheduled.length === 0 ? 'Todas as tarefas abertas estão agendadas.' : 'Nenhuma tarefa corresponde à busca.'}</p>`
              : filteredUnscheduled.map((t) => card(t, { scheduled: false })).join('')
          }
        </div>
        <div class="sched-tray-hint">${icon('arrow-up-right', 14)} Solte aqui para remover o agendamento</div>`
            : ''
        }
      </section>
    </div>
  `;
}

/* ==========================================================================
   View 6: Agentes & Incidentes
   ========================================================================== */

export function renderAgentsView(state, ui = {}) {
  const roster = state.roster || [];
  const incidents = state.incidents || { open: [], fixed: [], fixedCount: 0 };
  const openIncidents = Array.isArray(incidents.open) ? incidents.open : [];
  const fixedIncidents = Array.isArray(incidents.fixed) ? incidents.fixed : [];
  const fixedCount = incidents.fixedCount ?? fixedIncidents.length;
  const activeRuns = state.activeRuns || [];
  const tasks = state.tasks || [];

  const enrichedRoster = roster.map((agent) => {
    const run = activeRuns.find((r) => r.agent === agent.name && r.status === 'running');
    const isRunning = Boolean(run) || agent.status === 'active' || agent.status === 'running';
    const isBlocked = agent.status === 'blocked';
    const currentTask = tasks.find((t) => t.id === (run?.taskId || agent.currentTaskId));
    return { agent, run, isRunning, isBlocked, currentTask };
  });

  const activeCount = enrichedRoster.filter((x) => x.isRunning).length;
  const idleCount = Math.max(0, enrichedRoster.length - activeCount);

  const rosterOpen = isAccordionOpen(ui, 'agents-roster', true);
  const openIncOpen = isAccordionOpen(ui, 'agents-incidents-open', openIncidents.length > 0);
  const fixedIncOpen = isAccordionOpen(ui, 'agents-incidents-fixed', false);

  // Active agents first, then alphabetical/roster order
  const sortedRoster = [
    ...enrichedRoster.filter((x) => x.isRunning),
    ...enrichedRoster.filter((x) => !x.isRunning && x.isBlocked),
    ...enrichedRoster.filter((x) => !x.isRunning && !x.isBlocked),
  ];

  const sortedFixed = [...fixedIncidents].sort((a, b) =>
    String(b.fixed || b.last || b.date || '').localeCompare(String(a.fixed || a.last || a.date || ''))
  );

  const rosterBody =
    sortedRoster.length === 0
      ? `<div class="panel-body"><p class="panel-subtitle">Nenhum agente encontrado em <span class="mono">AGENTS.md</span>.</p></div>`
      : `<div class="agent-roster-list" role="list">
          ${sortedRoster
            .map(({ agent, isRunning, isBlocked, currentTask }) => {
              const statusBadge = isRunning
                ? `<span class="badge badge-running"><span class="pulse-dot"></span> Executando</span>`
                : isBlocked
                ? `<span class="badge badge-danger">${icon('ban', 11)} Bloqueado</span>`
                : `<span class="badge badge-neutral">Ocioso</span>`;

              const roleText = currentTask
                ? `${agent.role || 'Especialista'} · ${currentTask.title}`
                : agent.role || 'Especialista do time';
              const permBadge = agent.readOnly
                ? '<span class="badge badge-info">Read-only</span>'
                : agent.reportsOnly
                  ? '<span class="badge badge-neutral">Relatórios</span>'
                  : '<span class="badge badge-neutral">Escrita</span>';
              const openCount = Number(agent.openCount || 0);
              const completedCount = Number(agent.completedCount || 0);

              return `
              <button type="button" class="agent-row ${isRunning ? 'is-running' : ''}" role="listitem" data-action="open-agent-drawer" data-agent="${escapeHtml(agent.name)}" title="Abrir perfil completo e histórico de ${escapeHtml(agent.name)}">
                <span class="agent-row-name mono">${escapeHtml(agent.name)}</span>
                <span class="agent-row-role">${escapeHtml(roleText)}</span>
                <span class="agent-row-status">
                  <span class="badge badge-neutral mono">${escapeHtml(agent.model || 'inherit')}</span>
                  ${permBadge}
                  ${openCount > 0 ? `<span class="badge badge-accent mono">${openCount} aberta(s)</span>` : ''}
                  ${completedCount > 0 ? `<span class="badge badge-pass mono">${completedCount} entregue(s)</span>` : ''}
                  ${statusBadge}
                  <span class="agent-row-chevron" aria-hidden="true">${icon('chevron-right', 14)}</span>
                </span>
              </button>`;
            })
            .join('')}
        </div>`;

  const openIncBody =
    openIncidents.length === 0
      ? `<div class="panel-body"><p class="panel-subtitle">Nenhum incidente aberto em <span class="mono">.specs/harness/incidents.jsonl</span>.</p></div>`
      : `<div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Chave</th>
                <th>Camada</th>
                <th>Descrição</th>
                <th>Local</th>
              </tr>
            </thead>
            <tbody>
              ${openIncidents
                .map(
                  (inc) => `
                <tr>
                  <td class="mono" style="font-size:11px;color:var(--text-muted);white-space:nowrap;">${escapeHtml(String(inc.last || inc.first || inc.ts || inc.date || '').slice(0, 10) || '—')}</td>
                  <td class="mono" style="font-weight:600;">${escapeHtml(inc.key || inc.id || '—')}</td>
                  <td><span class="badge badge-warn">${escapeHtml(inc.layer || 'harness')}</span></td>
                  <td>${escapeHtml(inc.what || inc.summary || inc.description || inc.message || '')}</td>
                  <td class="mono" style="font-size:11px;color:var(--text-muted)">${escapeHtml(inc.where || inc.location || inc.file || '—')}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>`;

  const fixedIncBody =
    sortedFixed.length === 0
      ? `<div class="panel-body"><p class="panel-subtitle">${fixedCount > 0 ? `${fixedCount} incidentes corrigidos registrados no histórico.` : 'Nenhum incidente resolvido registrado.'}</p></div>`
      : `<div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Corrigido</th>
                <th>Chave</th>
                <th>Camada</th>
                <th>Correção / Descrição</th>
              </tr>
            </thead>
            <tbody>
              ${sortedFixed
                .map(
                  (inc) => `
                <tr>
                  <td class="mono" style="font-size:11px;color:var(--text-muted);white-space:nowrap;">${escapeHtml(String(inc.fixed || inc.last || inc.date || '').slice(0, 10) || '—')}</td>
                  <td class="mono" style="font-weight:600;">${escapeHtml(inc.key || inc.id || '—')}</td>
                  <td><span class="badge badge-neutral">${escapeHtml(inc.layer || 'harness')}</span></td>
                  <td>${escapeHtml(inc.fix || inc.what || inc.summary || inc.description || '—')}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>`;

  return `
    <div class="agents-stack">
      <!-- Compact Top Summary Bar -->
      <div class="agents-summary-strip" aria-label="Resumo de agentes e incidentes">
        <div class="agents-stat-chip">
          <span class="agents-stat-label">Ativos</span>
          <span class="agents-stat-val mono tabular ${activeCount > 0 ? 'is-running' : ''}">${activeCount}</span>
        </div>
        <div class="agents-stat-chip">
          <span class="agents-stat-label">Ociosos</span>
          <span class="agents-stat-val mono tabular">${idleCount}</span>
        </div>
        <div class="agents-stat-chip">
          <span class="agents-stat-label">Incidentes Abertos</span>
          <span class="agents-stat-val mono tabular ${openIncidents.length > 0 ? 'is-danger' : 'is-pass'}">${openIncidents.length}</span>
        </div>
        <div class="agents-stat-chip">
          <span class="agents-stat-label">Resolvidos</span>
          <span class="agents-stat-val mono tabular">${fixedCount}</span>
        </div>
      </div>

      <!-- Gaveta 1: Elenco de Agentes -->
      ${renderAccordion({
        id: 'agents-roster',
        title: 'Elenco de Agentes',
        subtitle: 'Clique em um especialista para ver histórico, modelo e governança',
        iconName: 'users',
        badgesHtml: `<span class="badge badge-neutral mono">${roster.length} especialistas</span>${
          activeCount > 0
            ? `<span class="badge badge-running"><span class="pulse-dot"></span> ${activeCount} ${activeCount === 1 ? 'ativo' : 'ativos'}</span>`
            : ''
        }`,
        open: rosterOpen,
        bodyHtml: rosterBody,
      })}

      <!-- Gaveta 2: Incidentes Abertos -->
      ${renderAccordion({
        id: 'agents-incidents-open',
        title: 'Incidentes Abertos',
        subtitle: openIncidents.length > 0 ? 'Falhas de harness pendentes de correção' : 'Nenhum bloqueio de harness aberto',
        iconName: 'alert-triangle',
        badgesHtml: `<span class="badge ${openIncidents.length > 0 ? 'badge-danger' : 'badge-pass'} mono">${openIncidents.length}</span>`,
        open: openIncOpen,
        bodyHtml: openIncBody,
      })}

      ${renderAccordion({
        id: 'agents-improvements',
        title: 'Melhorias do harness',
        subtitle: 'Falhas viram cards no harness, e cada correção precisa chegar aos projetos',
        iconName: 'refresh',
        badgesHtml: ui.improvements?.items ? `<span class="badge badge-neutral mono">${ui.improvements.items.length}</span>` : '',
        open: isAccordionOpen(ui, 'agents-improvements', true),
        bodyHtml: renderImprovements(ui, ui.disconnected ? 'disabled' : ''),
      })}

      <!-- Gaveta 3: Histórico de Incidentes Resolvidos -->
      ${renderAccordion({
        id: 'agents-incidents-fixed',
        title: 'Histórico de Incidentes Resolvidos',
        subtitle: 'Registro histórico de correções aplicadas ao harness',
        iconName: 'check-circle',
        badgesHtml: `<span class="badge badge-pass mono">${fixedCount}</span>`,
        open: fixedIncOpen,
        bodyHtml: fixedIncBody,
      })}
    </div>
  `;
}

/* ==========================================================================
   Multi-AI — pop-up aberto pelo indicador do topo (sem aba própria)
   ========================================================================== */

export function renderAdaptersModal(state, ui) {
  const adapters = state.adapters || { inParityCount: 0, total: 4, platforms: [] };
  const platforms = adapters.platforms || [];
  const ok = adapters.inParityCount === adapters.total;
  const busy = ui.syncingAdapters || ui.disconnected;

  const fileBadge = (f) => {
    const s = String(f.state || 'ok').toLowerCase();
    if (s === 'in_parity' || s === 'synced' || s === 'ok') return '<span class="badge badge-pass">igual à fonte</span>';
    if (s === 'missing') return '<span class="badge badge-neutral">não gerado</span>';
    return `<span class="badge badge-warn">${f.manuallyEdited ? 'editado à mão' : 'desatualizado'}</span>`;
  };

  return `
    <div class="modal modal-wide" role="dialog" aria-label="Multi-AI">
      <div class="modal-header">
        <div class="modal-heading">
          <div class="mcp-modal-badges">
            <span class="badge ${ok ? 'badge-pass' : 'badge-warn'}">${adapters.inParityCount}/${adapters.total} em paridade</span>
          </div>
          <h2 class="modal-title">${icon('cpu', 18)} Multi-AI</h2>
          <p class="mcp-modal-sub">Regras do harness iguais em todas as ferramentas de IA</p>
        </div>
        <div class="modal-header-end">
          <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
        </div>
      </div>
      <div class="modal-body">
        <p class="mcp-modal-text">
          O harness vive em <code class="mono">CLAUDE.md</code> e <code class="mono">.claude/</code> (Claude Code).
          Codex, Antigravity e Cursor leem cópias geradas desses arquivos: aqui você confere se continuam iguais à fonte e regenera quando houver diferença.
          O mesmo pode ser feito pelo terminal com <code class="mono">node scripts/sync-adapters.mjs</code>.
        </p>
        <ul class="ma-list">
          ${platforms
            .map((p) => {
              const st = getPlatformStatusInfo(p);
              const files = p.files || [];
              const hashLines = [
                ...(files.length === 0 && adapters.canonicalHash ? [['Fonte canônica', adapters.canonicalHash]] : []),
                ...files.flatMap((f) => [
                  [`${f.path} · canônico`, f.canonicalSha256],
                  [`${f.path} · em disco`, f.actualSha256 || 'ausente'],
                ]),
              ].filter(([, h]) => h);
              return `
              <li class="ma-row">
                <div class="ma-row-head">
                  <div class="ma-id">
                    <span class="ma-name">${escapeHtml(p.name || p.id)}</span>
                    <span class="ma-meta mono">${escapeHtml(p.binary || p.id)}${p.installed === true ? ` · ${p.version ? escapeHtml(p.version) : 'instalada'}` : p.installed === false ? ' · CLI ausente' : ' · não verificado'}</span>
                  </div>
                  <div class="ma-row-end">
                    <span class="badge ${st.cls}">${icon(st.iconName, 11)} ${escapeHtml(st.label)}</span>
                    ${p.id !== 'claude'
                      ? `<button type="button" class="btn btn-secondary btn-sm" data-action="sync-one-adapter" data-platform="${escapeHtml(p.id)}" ${busy ? 'disabled' : ''}>${icon('refresh', 12)} Sincronizar</button>`
                      : ''}
                  </div>
                </div>
                <div class="ma-files">
                  ${files.length === 0
                    ? `<div class="ma-file"><span class="mono">CLAUDE.md + .claude/rules/*.md</span><span class="badge badge-pass">fonte</span></div>`
                    : files.map((f) => `<div class="ma-file"><span class="mono">${escapeHtml(f.path)}</span>${fileBadge(f)}</div>`).join('')}
                </div>
                ${hashLines.length > 0 ? `
                  <details class="ma-details">
                    <summary>Hashes SHA-256</summary>
                    <dl class="ma-hashes">
                      ${hashLines.map(([k, h]) => `<dt class="mono">${escapeHtml(k)}</dt><dd class="mono">${escapeHtml(String(h))}</dd>`).join('')}
                    </dl>
                  </details>` : ''}
              </li>`;
            })
            .join('')}
        </ul>
      </div>
      <div class="modal-footer is-split">
        <button type="button" class="btn btn-ghost" data-action="refresh-adapters">${icon('refresh', 14)} Reverificar CLIs</button>
        <div class="modal-footer-group">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
          <button type="button" class="btn btn-primary" data-action="sync-all-adapters" ${busy ? 'disabled' : ''}>
            ${icon(ui.syncingAdapters ? 'spinner' : 'refresh', 14, ui.syncingAdapters ? 'spin' : '')} Sincronizar tudo
          </button>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   Live Execution Console Dock
   ========================================================================== */

const CONSOLE_STEPS = [
  { id: 'amplify', label: '1. Amplificando Prompt', match: /amplif/i },
  { id: 'decompose', label: '2. Decompondo', match: /decomp/i },
  { id: 'execute', label: '3. Executando', match: /execut|run/i },
  { id: 'gate', label: '4. Gate', match: /gate|valid/i },
];

function resolveStepIndex(stepStr) {
  if (!stepStr) return 0;
  for (let i = CONSOLE_STEPS.length - 1; i >= 0; i--) {
    if (CONSOLE_STEPS[i].match.test(stepStr)) return i;
  }
  return 2;
}

export function renderExecConsole(state, ui) {
  const runsMap = ui.runs || {};
  const allRuns = Object.values(runsMap).sort((a, b) => new Date(b.startedAt || b.finishedAt || 0) - new Date(a.startedAt || a.finishedAt || 0));
  const activeRun = allRuns.find((r) => r.runId === ui.activeConsoleRunId) || allRuns[0] || null;
  const isRunning = activeRun?.status === 'running';
  const isCompleted = activeRun?.status === 'finished' || activeRun?.status === 'completed';
  const simulated = Boolean(activeRun) && isSimulated(activeRun);
  const mode = ui.consoleMode || 'collapsed'; // collapsed | expanded | maximized

  const barLeft = activeRun
    ? `
      <span class="badge ${isRunning ? 'badge-running' : isCompleted ? (simulated ? 'badge-neutral' : 'badge-pass') : 'badge-danger'}">
        ${isRunning ? `<span class="pulse-dot"></span> ${simulated ? 'Simulando' : 'Executando'}` : isCompleted ? (simulated ? 'Simulação: nada foi alterado' : 'Concluído') : activeRun.status === 'stopped' ? 'Interrompido' : 'Falhou'}
      </span>
      <span class="mono" style="font-size:12px;color:#F1F5F9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        ${escapeHtml(activeRun.taskId)}
      </span>
      <span class="mono hide-mobile" style="font-size:11px;color:#94A3B8;">
        ${escapeHtml(activeRun.agent || '@developer')} · ${escapeHtml(activeRun.engine || 'mock')}
      </span>
      <span class="mono tabular" style="font-size:11px;color:#94A3B8;" ${isRunning ? `data-elapsed-start="${escapeHtml(activeRun.startedAt)}"` : ''}>
        ${isRunning ? formatElapsed(activeRun.startedAt) : activeRun.durationMs ? `${(activeRun.durationMs / 1000).toFixed(1)}s` : ''}
      </span>
    `
    : `
      ${icon('terminal', 15)}
      <span style="font-size:12px;color:#94A3B8;">Console de Execução ao Vivo · Ocioso</span>
    `;

  const barRight = `
    ${
      isRunning
        ? `<button type="button" class="btn btn-danger btn-sm" data-action="stop-run" data-run-id="${escapeHtml(activeRun.runId)}">
            ${icon('stop', 12)} Parar execução
          </button>`
        : ''
    }
    ${
      mode !== 'collapsed'
        ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" style="color:#CBD5E1;" data-action="set-console-mode" data-mode="${mode === 'maximized' ? 'expanded' : 'maximized'}" title="${mode === 'maximized' ? 'Restaurar tamanho' : 'Maximizar console'}">
            ${icon('maximize', 14)}
          </button>`
        : ''
    }
    <button type="button" class="btn btn-ghost btn-icon btn-sm" style="color:#CBD5E1;" data-action="toggle-console" aria-label="${mode === 'collapsed' ? 'Expandir console' : 'Recolher console'}">
      ${icon(mode === 'collapsed' ? 'chevron-up' : 'chevron-down', 15)}
    </button>
  `;

  if (mode === 'collapsed') {
    return `
      <div class="console-bar">
        <div class="console-bar-left">${barLeft}</div>
        <div class="console-bar-right">${barRight}</div>
      </div>
    `;
  }

  const currentStepIdx = activeRun ? (isCompleted ? 4 : resolveStepIndex(activeRun.step)) : -1;
  const logSearch = (ui.consoleSearch || '').toLowerCase();
  const logFilter = ui.consoleLevel || 'all';
  const rawLogs = activeRun?.logs || [];
  const filteredLogs = rawLogs.filter((entry) => {
    const stream = String(entry.stream || '').toLowerCase();
    if (logFilter === 'stderr' && stream !== 'stderr') return false;
    if (logFilter === 'stdout' && stream !== 'stdout') return false;
    if (logFilter === 'gate' && !/gate|validate|pass|fail/i.test(entry.line || '')) return false;
    if (logSearch && !(entry.line || '').toLowerCase().includes(logSearch)) return false;
    return true;
  });

  return `
    <div class="console-bar">
      <div class="console-bar-left">${barLeft}</div>
      <div class="console-bar-right">${barRight}</div>
    </div>
    ${
      allRuns.length > 1
        ? `<div class="console-tabs">
            ${allRuns
              .slice(0, 8)
              .map(
                (r) => `
              <button type="button" class="console-tab ${r.runId === activeRun?.runId ? 'is-active' : ''}" data-action="focus-run" data-run-id="${escapeHtml(r.runId)}">
                ${r.status === 'running' ? '<span class="pulse-dot"></span>' : ''}
                <span class="mono">${escapeHtml(r.agent || '@dev')} · ${escapeHtml(r.taskId)}</span>
              </button>
            `
              )
              .join('')}
          </div>`
        : ''
    }
    <div class="console-stepper" aria-label="Etapas da execução">
      ${CONSOLE_STEPS.map((st, idx) => {
        let cls = 'stepper-item';
        let ic = '';
        if (activeRun) {
          if (idx < currentStepIdx && !(simulated && isCompleted)) {
            cls += ' is-done';
            ic = icon('check-circle', 13);
          } else if (idx === currentStepIdx) {
            if (activeRun.status === 'failed' || activeRun.status === 'stopped') {
              cls += ' is-failed';
              ic = icon('x-circle', 13);
            } else {
              cls += ' is-active';
              ic = '<span class="pulse-dot"></span>';
            }
          }
        }
        return `${idx > 0 ? '<span class="stepper-sep">→</span>' : ''}<span class="${cls}">${ic} ${escapeHtml(st.label)}</span>`;
      }).join('')}
    </div>
    <div class="console-tools">
      <div class="console-tools-left">
        <input type="search" class="console-search" placeholder="Filtrar logs…" value="${escapeHtml(ui.consoleSearch || '')}" data-console-search="true" />
        ${['all', 'stdout', 'stderr', 'gate']
          .map(
            (lvl) => `<button type="button" class="console-tab ${logFilter === lvl ? 'is-active' : ''}" data-action="set-console-level" data-level="${lvl}">${lvl === 'all' ? 'Todos' : lvl}</button>`
          )
          .join('')}
      </div>
      <div class="console-tools-right">
        <button type="button" class="console-tab ${ui.consoleAutoFollow ? 'is-active' : ''}" data-action="toggle-console-follow">Seguir fim</button>
        <button type="button" class="console-tab" data-action="copy-console-log">${icon('copy', 11)} Copiar</button>
      </div>
    </div>
    <pre class="console-log" id="console-log-stream" role="log" aria-live="off">${
      filteredLogs.length === 0
        ? `<span style="color:#64748B;">${activeRun ? 'Aguardando saída do processo…' : 'Nenhuma execução selecionada. Arraste um card para Em Execução ou clique em Executar.'}</span>`
        : filteredLogs
            .map((entry) => {
              const line = entry.line || '';
              const stream = String(entry.stream || '').toLowerCase();
              let cls = 'log-line';
              if (/\[STEP\]/i.test(line)) cls += ' is-step';
              else if (/\[AMPLIFY\]|Amplified:/i.test(line)) cls += ' is-amplify';
              else if (/PASS|EXIT.*code=0/i.test(line)) cls += ' is-pass';
              else if (stream === 'stderr' || /ERROR|FAIL/i.test(line)) cls += ' is-error';
              return `<div class="${cls}"><span class="log-ts">${formatTime(entry.ts)}</span><span class="log-msg">${escapeHtml(line)}</span></div>`;
            })
            .join('')
    }</pre>
  `;
}

/* ==========================================================================
   Task Detail Drawer (S3)
   ========================================================================== */

/** A text of the card that is saved when the user leaves the field. `ui.drafts` holds what was typed and not saved. */
function renderCardText(task, ui, { field, label, rows, value, placeholder, writeDisabled }) {
  const typed = ui.drafts?.[draftKey(task.id, field)];
  return `<div class="field">
    <label class="field-label" for="td-${field}">${escapeHtml(label)}</label>
    <textarea id="td-${field}" class="textarea ${field === 'problem' ? '' : 'mono'}" rows="${rows}" placeholder="${escapeHtml(placeholder)}" data-task-text="${field}" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>${escapeHtml(typed ?? value)}</textarea>
  </div>`;
}

/** The card file says "TBD: ..." where nobody has written the text yet. */
const isGap = (text) => !String(text || '').trim() || /^TBD\b/.test(String(text).trim());

/** Why the user cannot approve this card yet; '' when he can. */
function approvalBlock(task) {
  if (task.meta?.tier === 'Prototype' || task.meta?.type === 'Prototype') return 'Protótipo não é comitado: mude o tier para T2 ou T3 antes de aprovar.';
  const acs = task.acceptanceCriteria || [];
  const open = acs.filter((a) => !a.done || !a.evidence).length;
  if (!acs.length) return 'O card não tem critério de aceite para aprovar.';
  return open ? `Para aprovar, ${open === 1 ? 'falta marcar 1 critério' : `faltam marcar ${open} critérios`} com a evidência.` : '';
}

export function renderTaskDrawer(task, state, ui) {
  if (!task) return '';
  const roster = state.roster || [];
  const assignable = roster.filter((a) => !a.readOnly && a.name !== '@committer');
  const reviewers = roster.filter((a) => a.name !== '@committer');
  const m = task.meta || {};
  const sch = m.schedule || {};
  const labels = Array.isArray(m.labels) ? m.labels : [];
  const dependsOn = Array.isArray(m.dependsOn) ? m.dependsOn : [];
  const childTasks = (state.tasks || []).filter((t) => t.meta?.parentTaskId === task.id);
  const main = mainOfTask(task.id, state.tasks || [], boardFamilies(state.families, ui, state.workspace?.id));
  const isBlocked = isBlockedStatus(task.status);
  const isTerminal = isTerminalStatus(task.status);
  const cannotWrite = writeBlock(state, ui);
  const writeDisabled = cannotWrite ? 'disabled' : '';
  const agents = liveAgents(task, state);
  const tdTab = ['criteria', 'evidence', 'deps', 'activity'].includes(ui.taskTab) ? ui.taskTab : 'criteria';
  const stageStatus = isBlocked ? task.blockedFrom || 'PLANNING' : task.status;
  const stageIdx = { PLANNING: 0, IN_PROGRESS: 1, IN_REVIEW: 2, READY_TO_COMMIT: 3, COMMITTED: 4, SHIPPED: 4 }[stageStatus] ?? 0;
  const isClosed = isTerminal || ['COMMITTED', 'SHIPPED'].includes(task.status);
  const acDisabled = writeDisabled || isClosed || task.status === 'READY_TO_COMMIT' ? 'disabled' : '';
  const inReview = task.status === 'IN_REVIEW';
  const cannotApprove = inReview ? approvalBlock(task) : '';
  const canRun = !isClosed && !isBlocked && task.status !== 'READY_TO_COMMIT' && !agents.length;
  const blockReason = canRun ? engineBlockReason(state, ui, task) : '';
  const cliCmd = `node scripts/hub.mjs claim ${task.id} --agent ${m.assignee || '@developer'} --engine ${m.aiEngine || 'claude'}`;

  return `${main ? backToFamily(main) : ''}
    <div class="drawer-header">
      <div style="min-width:0;display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="mono" style="font-size:12px;color:var(--text-muted)">${escapeHtml(task.id)}</span>
          <span class="badge ${isBlocked ? 'badge-danger' : 'badge-accent'}">${escapeHtml(getStatusLabel(task.status))}</span>
          ${task.valid === false ? `<span class="badge badge-danger">Arquivo inválido</span>` : ''}
        </div>
        ${renderOriginTag(task)}
        <h2 style="font-size:var(--text-md);line-height:1.3;">${escapeHtml(task.title)}</h2>
        ${renderKeeperNote(keeperOf(state, task.id), { writeDisabled, agents })}
      </div>
      <div style="display:flex;gap:6px;flex-shrink:0;">
        <button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-copy="${escapeHtml(cliCmd)}" title="Copiar comando CLI">
          ${icon('copy', 13)} CLI
        </button>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-drawers" aria-label="Fechar detalhes">${icon('x', 16)}</button>
      </div>
    </div>

    <div class="drawer-body">
      ${
        needFromUser(task)
          ? `<div class="needs-user-card"><strong>Aguardando você:</strong> ${escapeHtml(needFromUser(task))}</div>`
          : ''
      }

      ${renderLastRun(task)}
      ${inReview ? `<div class="needs-user-card">${escapeHtml(cannotApprove || 'Todos os critérios têm evidência. Confira e aprove a revisão.')}</div>` : ''}

      ${
        isBlocked
          ? `<div class="error-box">
              <strong>Tarefa Bloqueada (estava em ${escapeHtml(task.blockedFrom || 'PLANNING')})</strong>
              <span>${escapeHtml(task.blockedReason || 'Motivo não informado')}</span>
            </div>`
          : ''
      }

      <ol class="td-stepper" aria-label="Ciclo de vida">
        ${['Planejado', 'Em execução', 'Em revisão', 'Pronto', 'Commit']
          .map((label, i) => `<li class="td-step ${i < stageIdx ? 'is-done' : i === stageIdx ? 'is-current' : ''}" ${i === stageIdx ? 'aria-current="step"' : ''}><span class="td-step-dot"></span>${label}</li>`)
          .join('')}
      </ol>
      <div class="td-tabs" role="tablist" aria-label="Seções do card">
        ${[
          ['criteria', `Critérios (${(task.acceptanceCriteria || []).filter((a) => a.done).length}/${(task.acceptanceCriteria || []).length})`],
          ['evidence', `Evidências${task.tracking?.verified ? ` (${task.tracking.verified})` : ''}`],
          ['deps', 'Dependências'],
          ['activity', 'Atividade'],
        ]
          .map(([id, label]) => `<button type="button" role="tab" aria-selected="${tdTab === id}" class="td-tab ${tdTab === id ? 'is-active' : ''}" data-action="task-tab" data-tab="${id}">${escapeHtml(label)}</button>`)
          .join('')}
      </div>

      ${tdTab === 'criteria' ? `
      <!-- Problem & Source -->
      <div class="section-block">
        ${
          isGap(task.problem) && !isClosed
            ? renderCardText(task, ui, { field: 'problem', label: 'Problema', rows: 3, value: '', placeholder: 'Ninguém escreveu ainda: quem tem o problema, o que acontece e por que importa.', writeDisabled })
            : `<span class="section-heading">Problema</span>
        <div style="font-size:var(--text-sm);color:var(--text-secondary);white-space:pre-wrap;">${escapeHtml(isGap(task.problem) ? 'Sem descrição de problema.' : task.problem)}</div>`
        }
        ${task.source ? `<div class="field-hint">Origem: <span class="mono">${escapeHtml(task.source)}</span></div>` : ''}
        ${
          isGap(task.proof) && !isClosed
            ? renderCardText(task, ui, { field: 'proof', label: 'Prova', rows: 2, value: '', placeholder: 'Ninguém escreveu ainda: o comando ou a conferência que mostra que funcionou.', writeDisabled })
            : task.proof ? `<div class="field-hint">Prova: <span class="mono">${escapeHtml(task.proof)}</span></div>` : ''
        }
        ${isClosed ? '' : renderCardText(task, ui, { field: 'files', label: task.filesPending ? 'Arquivos em escopo (falta para começar)' : 'Arquivos em escopo', rows: Math.min(Math.max(task.files?.length || 0, 2), 6), value: (task.files || []).join('\n'), placeholder: 'Um por linha: src/pagina.js ou src/api/**', writeDisabled })}
      </div>
      <!-- Interactive Acceptance Criteria -->
      <div class="section-block">
        <span class="section-heading">Critérios de Aceite (${(task.acceptanceCriteria || []).filter((a) => a.done).length}/${(task.acceptanceCriteria || []).length})</span>
        ${
          (task.acceptanceCriteria || []).length === 0
            ? `<p class="panel-subtitle">Nenhum critério de aceite listado.</p>`
            : (task.acceptanceCriteria || [])
                .map(
                  (ac, idx) => `
              <div class="ac-item ${ac.done ? 'is-done' : ''}">
                <input type="checkbox" ${ac.done ? 'checked' : ''} data-ac-toggle="${idx}" data-task-id="${escapeHtml(task.id)}" aria-label="Critério ${idx + 1}" ${acDisabled} />
                <div class="ac-content">
                  <span class="ac-text">${escapeHtml(ac.text)}</span>
                  <input type="text" class="input input-sm mono" placeholder="Evidência obrigatória para concluir…" value="${escapeHtml(ui.drafts?.[draftKey(task.id, 'ac', ac.text)] ?? ac.evidence ?? '')}" data-ac-evidence="${idx}" data-task-id="${escapeHtml(task.id)}" ${acDisabled} />
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
      <details class="td-meta">
        <summary>Metadados &amp; atribuição</summary>
      <!-- Editable Metadata -->
      <div class="section-block">
        <span class="section-heading">Metadados &amp; Atribuição</span>
        <div class="meta-grid">
          <div class="field">
            <label class="field-label" for="td-priority">Prioridade</label>
            <select id="td-priority" class="select select-sm" data-task-meta="priority" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              ${['P0', 'P1', 'P2', 'P3'].map((p) => `<option value="${p}" ${m.priority === p ? 'selected' : ''}>${p}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-tier">Tier</label>
            <select id="td-tier" class="select select-sm" data-task-meta="tier" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              ${['T2', 'T3', 'Hotfix', 'Prototype'].map((t) => `<option value="${t}" ${m.tier === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-assignee">Agente responsável</label>
            <select id="td-assignee" class="select select-sm" data-task-meta="assignee" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              <option value="">Sem agente</option>
              ${assignable.map((a) => `<option value="${escapeHtml(a.name)}" ${m.assignee === a.name ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-reviewer">Revisor</label>
            <select id="td-reviewer" class="select select-sm" data-task-meta="reviewer" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              <option value="">Sem revisor</option>
              ${reviewers.map((a) => `<option value="${escapeHtml(a.name)}" ${m.reviewer === a.name ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-engine">IA alvo</label>
            <select id="td-engine" class="select select-sm" data-task-meta="aiEngine" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              ${ENGINES.map((e) => `<option value="${e.id}" ${(m.aiEngine || 'mock') === e.id ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-type">Tipo</label>
            <select id="td-type" class="select select-sm" data-task-meta="type" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              ${['Feature', 'Bug', 'Hotfix', 'Prototype', 'Docs', 'Ops', 'Harness'].map((tp) => `<option value="${tp}" ${(m.type || 'Feature') === tp ? 'selected' : ''}>${tp}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-sched-day">Dia agendado</label>
            <input id="td-sched-day" type="date" class="input input-sm" value="${escapeHtml(sch.day || '')}" data-task-schedule="day" data-task-id="${escapeHtml(task.id)}" ${writeDisabled} />
          </div>
          <div class="field">
            <label class="field-label" for="td-sched-dest">Destino</label>
            <select id="td-sched-dest" class="select select-sm" data-task-schedule="destination" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              ${DESTINATIONS.map((d) => `<option value="${d.id}" ${(sch.destination || 'working_tree') === d.id ? 'selected' : ''}>${escapeHtml(d.label)}${d.levelC ? ' (Level C)' : ''}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-env">Ambiente</label>
            <select id="td-env" class="select select-sm" data-task-meta="environment" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>
              ${ENVIRONMENTS.map((e) => `<option value="${e.id}" ${(m.environment || 'work') === e.id ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="td-labels">Labels (vírgula)</label>
            <input id="td-labels" type="text" class="input input-sm mono" placeholder="api, auth, backend" value="${escapeHtml(labels.join(', '))}" data-task-meta="labels" data-task-id="${escapeHtml(task.id)}" ${writeDisabled} />
          </div>
        </div>
      </div>
      </details>` : ''}

      ${tdTab === 'evidence' ? `
      <div class="section-block">
        <span class="section-heading">Evidências por critério</span>
        ${(task.acceptanceCriteria || []).length === 0 ? '<p class="panel-subtitle">Nenhum critério de aceite listado.</p>' : (task.acceptanceCriteria || []).map((a) => `<div class="ac-item ${a.done ? 'is-done' : ''}"><span class="td-ev-mark" aria-hidden="true">${a.done ? icon('check-circle', 16) : icon('clock', 16)}</span><div class="ac-content"><span class="ac-text">${escapeHtml(a.text)}</span><span class="mono td-ev-text">${escapeHtml(a.evidence || (a.done ? 'concluído sem evidência registrada' : 'aguardando'))}</span></div></div>`).join('')}
        ${task.proof ? `<div class="field-hint">Prova (oráculo): <span class="mono">${escapeHtml(task.proof)}</span></div>` : ''}
      </div>
      <div class="section-block">
        <span class="section-heading">Coletado pelo Hub</span>
        ${renderTimeline(ui.timeline?.taskId === task.id ? ui.timeline.events : null, { writeDisabled, only: (e) => !e.undoneAt && ['git', 'gate', 'agent'].includes(e.source) && e.type !== 'agent_start' })}
      </div>` : ''}

      ${tdTab === 'deps' ? `
      ${
        m.parentTaskId || dependsOn.length > 0 || childTasks.length > 0
          ? `<div class="section-block">
              <span class="section-heading">Cadeia &amp; Dependências</span>
              <div style="display:flex;flex-direction:column;gap:6px;font-size:12px;">
                ${m.parentTaskId ? `<div><strong>Tarefa pai:</strong> <span class="badge badge-neutral mono">${escapeHtml(m.parentTaskId)}</span></div>` : ''}
                ${
                  dependsOn.length > 0
                    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                        <strong>Depende de:</strong>
                        ${dependsOn.map((d) => `<span class="badge badge-neutral mono">${escapeHtml(d)}</span>`).join('')}
                      </div>`
                    : ''
                }
                ${
                  childTasks.length > 0
                    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                        <strong>Subtarefas (${childTasks.length}):</strong>
                        ${childTasks.map((c) => `<span class="badge badge-info mono">${escapeHtml(c.id)}</span>`).join('')}
                      </div>`
                    : ''
                }
              </div>
            </div>`
          : ''
      }
      <!-- Files -->
      ${
        (task.files || []).length > 0
          ? `<div class="section-block">
              <span class="section-heading">Arquivos em escopo</span>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${task.files.map((f) => `<span class="badge badge-neutral mono">${escapeHtml(f)}</span>`).join('')}
              </div>
            </div>`
          : ''
      }` : ''}

      ${tdTab === 'activity' ? `
      <div class="section-block">
        <span class="section-heading">Linha do tempo</span>
        ${renderTimeline(ui.timeline?.taskId === task.id ? ui.timeline.events : null, { writeDisabled })}
      </div>
      <!-- Log -->
      ${
        (task.log || []).length > 0
          ? `<div class="section-block">
              <span class="section-heading">Histórico do arquivo</span>
              <div style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary);" class="mono">
                ${task.log.slice(-8).map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
              </div>
            </div>`
          : ''
      }` : ''}
    </div>

    <div class="drawer-footer">
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${cannotWrite ? `<div class="queue-why">${escapeHtml(cannotWrite)}</div>` : ''}
        ${blockReason ? `<div class="queue-why">${escapeHtml(blockReason)}</div>` : ''}
        ${
          task.status === 'READY_TO_COMMIT'
            ? `<button type="button" class="btn btn-primary btn-sm" data-action="commit-task-now" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>${icon('git-commit', 13)} Comitar (@committer)</button>`
            : inReview
              ? `<button type="button" class="btn btn-primary btn-sm" data-action="approve-task" data-task-id="${escapeHtml(task.id)}" ${cannotApprove ? 'disabled' : writeDisabled}>${icon('check', 13)} Aprovar revisão</button>`
              : ''
        }
        ${
          canRun
            ? `<button type="button" class="btn ${inReview ? 'btn-secondary' : 'btn-primary'} btn-sm" data-action="run-task-now" data-task-id="${escapeHtml(task.id)}" ${task.filesPending ? 'disabled title="Preencha os arquivos em escopo antes"' : blockReason ? `disabled title="${escapeHtml(blockReason)}"` : writeDisabled}>${icon('play', 13)} Executar agora</button>`
            : ''
        }
        ${
          isBlocked
            ? `<button type="button" class="btn btn-primary btn-sm" data-action="unblock-task" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>Desbloquear</button>`
            : !isTerminal
            ? `<button type="button" class="btn btn-secondary btn-sm" data-action="open-block-modal" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>${icon('ban', 13)} Bloquear</button>`
            : ''
        }
      </div>
      <div style="display:flex;gap:6px;">
        ${
          m.archived
            ? `<button type="button" class="btn btn-secondary btn-sm" data-action="unarchive-task" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>Desarquivar</button>`
            : agents.length
            ? ''
            : `<button type="button" class="btn btn-ghost btn-sm" data-action="archive-task" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>Arquivar</button>`
        }
        ${
          !isTerminal
            ? `<button type="button" class="btn btn-danger-outline btn-sm" data-action="cancel-task" data-task-id="${escapeHtml(task.id)}" ${writeDisabled}>Cancelar tarefa</button>`
            : ''
        }
      </div>
    </div>
  `;
}

/* ==========================================================================
   Modals & Context Menu & Command Palette
   ========================================================================== */

export function renderNtAcRow(value = '') {
  return `<div class="nt-ac-row"><span class="nt-ac-box" aria-hidden="true"></span><input name="ac" class="input" placeholder="Dado …, quando …, então …" value="${escapeHtml(value)}" aria-label="Critério de aceite" /><button type="button" class="btn btn-ghost btn-icon btn-sm" data-action="nt-del-ac" aria-label="Remover critério">${icon('x', 14)}</button></div>`;
}

export function renderDorBox(dor) {
  const missing = dor.total - dor.done;
  const pct = Math.round((dor.done / dor.total) * 100);
  return `
    <div class="nt-dor-head"><strong>Pronta para sair de Planejado?</strong><span class="nt-chip mono ${missing === 0 ? 'is-ok' : 'is-warn'}"><i class="fnav-dot"></i>${dor.done} de ${dor.total}</span></div>
    <div class="nt-dor-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${dor.total}" aria-valuenow="${dor.done}" aria-label="Definition of Ready"><span style="width:${pct}%"></span></div>
    <ul class="nt-dor-list">${dor.items.map((i) => `<li class="${i.ok ? 'is-ok' : ''}"><span class="nt-dor-mark" aria-hidden="true">${i.ok ? icon('check', 12) : ''}</span>${escapeHtml(i.label)}</li>`).join('')}</ul>
    ${dor.missingRequired.length ? `<p class="nt-dor-more">Ainda vazios: ${escapeHtml(dor.missingRequired.join(', '))}</p>` : ''}`;
}

function renderNtSection(sec, draft) {
  const val = draft?.values?.[sec.id];
  // Only the title and one criterion stop the creation; the rest is what the card needs to start well.
  const tag = sec.kind === 'checklist' ? '<span class="nt-req is-required">obrigatório</span>' : `<span class="nt-req">${sec.required ? 'para ficar pronta' : 'opcional'}</span>`;
  const id = `nt-f-${sec.id}`;
  const head = (forId) => `<label class="field-label" ${forId ? `for="${forId}"` : ''}>${escapeHtml(sec.label)} ${tag}</label>`;
  if (sec.kind === 'checklist') {
    const rows = Array.isArray(val) && val.length ? val : [''];
    return `<div class="field nt-field" role="group" aria-label="${escapeHtml(sec.label)}">${head('')}<p class="nt-help">${escapeHtml(sec.guidance)}</p><div class="nt-ac" id="nt-ac-list">${rows.map(renderNtAcRow).join('')}</div><button type="button" class="nt-add" data-action="nt-add-ac">${icon('plus', 13)} Adicionar critério</button></div>`;
  }
  if (sec.kind === 'risk') {
    const ids = new Set(val?.ids || []);
    return `<fieldset class="nt-risks"><legend class="field-label">${icon('lock', 13)} ${escapeHtml(sec.label)} ${tag} <span class="nt-help-inline">“nenhuma” exige justificativa</span></legend>
      <div class="nt-risk-chips">${RISKS.map((r) => `<label class="nt-risk"><input type="checkbox" name="risk" value="${r.id}" ${ids.has(r.id) ? 'checked' : ''} /><span title="${escapeHtml(r.label)}">${escapeHtml(r.short)}</span></label>`).join('')}</div>
      <textarea name="risk_note" class="textarea" rows="2" aria-label="O que pode dar errado e a mitigação" placeholder="Para cada marcação: o que pode dar errado e a mitigação. Para “nenhuma”: justifique em uma frase.">${escapeHtml(val?.note || '')}</textarea></fieldset>`;
  }
  const rows = sec.kind === 'numbered' || sec.kind === 'code' ? 3 : 2;
  return `<div class="field nt-field">${head(id)}<textarea id="${id}" name="f_${sec.id}" class="textarea ${sec.kind === 'code' ? 'mono' : ''}" rows="${rows}" placeholder="${escapeHtml(sec.placeholder)}">${escapeHtml(typeof val === 'string' ? val : '')}</textarea></div>`;
}

export function renderNewTaskModal(state, opts = {}) {
  const roster = (state.roster || []).filter((a) => !a.readOnly && a.name !== '@committer');
  const lane = opts.draft?.meta?.boardLane || opts.lane || 'planned';
  const type = opts.draft?.type || (lane === 'to_fix' ? 'bug' : opts.type || 'feature');
  const tpl = ISSUE_TYPES[type];
  const meta = { ...tpl.defaults, assignee: '@developer', environment: 'work', ...(opts.draft?.meta || {}) };
  if (!opts.draft?.meta) { meta.tier = tpl.defaults.tier; meta.priority = tpl.defaults.priority; }
  const allIds = (state.tasks || []).map((t) => t.id);
  const opt = (list, cur) => list.map((x) => `<option value="${escapeHtml(x)}" ${x === cur ? 'selected' : ''}>${escapeHtml(x)}</option>`).join('');
  return `
    <form class="modal nt-modal" id="form-new-task" novalidate>
      <div class="nt-head">
        <h2 class="nt-title">Nova tarefa</h2>
        <div class="nt-types" role="radiogroup" aria-label="Tipo da tarefa">
          ${TYPE_ORDER.map((t) => `<label class="nt-type"><input type="radio" name="type" value="${t}" ${t === type ? 'checked' : ''} /><span>${escapeHtml(ISSUE_TYPES[t].label)}</span></label>`).join('')}
        </div>
        <span class="nt-defaults mono">Padrão ${escapeHtml(tpl.defaults.tier)} · ${escapeHtml(tpl.defaults.priority)}</span>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <input type="hidden" name="boardLane" value="${escapeHtml(lane)}" />
      <div class="nt-grid">
        <div class="nt-fields">
          <div class="field nt-field">
            <label class="field-label" for="nt-title">Título <span class="nt-req is-required">obrigatório</span></label>
            <input id="nt-title" name="title" class="input" placeholder="Verbo + objeto: o que passa a existir (ex.: Reconciliar quadro com o git)" autocomplete="off" value="${escapeHtml(opts.draft?.title || '')}" />
          </div>
          ${tpl.sections.map((sec) => renderNtSection(sec, opts.draft)).join('')}
          <div class="nt-meta">
            <div class="field"><label class="field-label" for="nt-prio">Prioridade</label><select id="nt-prio" name="priority" class="select">${opt(['P0', 'P1', 'P2', 'P3'], meta.priority)}</select></div>
            <div class="field"><label class="field-label" for="nt-tier">Tier</label><select id="nt-tier" name="tier" class="select">${opt(['T2', 'T3', 'Hotfix', 'Prototype'], meta.tier)}</select></div>
            <div class="field"><label class="field-label" for="nt-assignee">Agente</label><select id="nt-assignee" name="assignee" class="select"><option value="">Sem agente</option>${roster.map((a) => `<option value="${escapeHtml(a.name)}" ${a.name === meta.assignee ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}</select></div>
            <div class="field"><label class="field-label" for="nt-env">Ambiente</label><select id="nt-env" name="environment" class="select">${ENVIRONMENTS.map((e) => `<option value="${e.id}" ${e.id === meta.environment ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}</select></div>
            <div class="field"><label class="field-label" for="nt-engine">IA alvo</label><select id="nt-engine" name="aiEngine" class="select">${ENGINES.map((e) => `<option value="${e.id}" ${e.id === (meta.aiEngine || state.config?.defaultEngine || 'mock') ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}</select></div>
          </div>
          <div class="nt-meta nt-meta-2">
            <div class="field"><label class="field-label" for="nt-labels">Labels (vírgula)</label><input id="nt-labels" name="labels" class="input mono" placeholder="hub, ui" autocomplete="off" value="${escapeHtml((meta.labels || []).join(', '))}" /></div>
            <div class="field"><label class="field-label" for="nt-deps">Depende de (ids, vírgula)</label><input id="nt-deps" name="dependsOn" class="input mono" list="nt-deps-list" placeholder="task-…" autocomplete="off" value="${escapeHtml((meta.dependsOn || []).join(', '))}" /><datalist id="nt-deps-list">${allIds.map((id) => `<option value="${escapeHtml(id)}"></option>`).join('')}</datalist></div>
          </div>
        </div>
        <div class="nt-side">
          <section class="nt-dor" id="nt-dor" aria-live="polite" aria-label="Definition of Ready"></section>
          <aside class="nt-preview" aria-label="Preview da issue">
            <div class="nt-preview-head"><strong>Preview da issue</strong><span class="nt-chip mono">markdown</span></div>
            <pre class="nt-preview-body mono" id="nt-preview"></pre>
          </aside>
        </div>
      </div>
      <fieldset class="nt-publish" disabled>
        <legend class="nt-publish-title"><span class="nt-radio" aria-hidden="true"></span> Publicar no GitHub <span class="nt-chip is-soon">em breve</span></legend>
        <label class="nt-toggle-row"><input type="checkbox" disabled /><span><strong>Criar issue no GitHub</strong><small>Mesmo corpo do preview · repo origin do projeto. Indisponível: nenhuma chamada ao GitHub é feita.</small></span></label>
        <label class="nt-toggle-row"><input type="checkbox" disabled /><span><strong>Abrir PR (draft) a partir de uma branch da tarefa</strong><small>Gerado do task file quando a tarefa chegar a Pronto. Indisponível por enquanto.</small></span></label>
      </fieldset>
      <div class="nt-foot">
        <span class="nt-foot-note" id="nt-foot-note">“Criar no Planejado” nunca chama o GitHub.</span>
        <button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn btn-secondary">${icon('check', 14)} Criar no Planejado</button>
        <button type="button" class="btn btn-primary" data-action="nt-review-publish">${icon('git-branch', 14)} Criar e revisar publicação</button>
      </div>
    </form>
  `;
}

export function renderPublishConfirm(model) {
  const issue = buildIssueMarkdown(model);
  const pr = buildPrMarkdown(model);
  const copy = `# Issue\n\n${issue}\n\n---\n\n# PR (draft)\n\n${pr}`;
  const pre = (t) => `<pre class="nt-confirm-body mono">${escapeHtml(t)}</pre>`;
  return `
    <section class="modal nt-modal nt-confirm" role="dialog" aria-modal="true" aria-labelledby="nt-confirm-title">
      <div class="nt-head"><h2 class="nt-title" id="nt-confirm-title">Revisar publicação</h2><span class="nt-chip mono is-warn"><i class="fnav-dot"></i>nada foi enviado ainda</span></div>
      <div class="nt-confirm-grid">
        <div class="nt-confirm-meta"><span>Repositório</span><strong class="mono">origin do projeto</strong></div>
        <div class="nt-confirm-meta"><span>Base</span><strong class="mono">branch principal</strong></div>
        <div class="nt-confirm-meta"><span>PR</span><strong class="mono">draft</strong></div>
      </div>
      <div class="nt-confirm-scroll">
        <h3 class="nt-confirm-h"><span class="nt-step">1</span> Issue: ${escapeHtml(model.title || 'sem título')}</h3>${pre(issue)}
        <h3 class="nt-confirm-h"><span class="nt-step">2</span> PR (draft), gerado do task file</h3>${pre(pr)}
      </div>
      <div class="nt-confirm-warn" role="note">${icon('alert-triangle', 16)} Publicar envia dados do projeto ao GitHub e não dá para desfazer pelo Hub; passaria pelo @committer. Esta função ainda não existe: nada é enviado.</div>
      <div class="nt-foot">
        <button type="button" class="btn btn-secondary" data-action="copy-text" data-copy="${escapeHtml(copy)}">${icon('copy', 14)} Copiar corpos</button>
        <span class="nt-foot-note"></span>
        <button type="button" class="btn btn-secondary" data-action="nt-back-edit">Voltar e editar</button>
        <button type="button" class="btn btn-primary" disabled title="Em breve: ainda não há integração para publicar">${icon('git-branch', 14)} Confirmar e publicar <span class="nt-chip is-soon">em breve</span></button>
      </div>
    </section>`;
}

export function renderLevelCModal({ title, description, checkboxLabel, confirmLabel, actionId }) {
  return `
    <div class="modal modal-level-c" role="alertdialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="modal-header">
        <h2 class="modal-title" style="color:var(--status-warn-text);">${icon('alert-triangle', 18)} ${escapeHtml(title)}</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <p style="font-size:var(--text-sm);color:var(--text-secondary);line-height:1.5;">${escapeHtml(description)}</p>
        <label style="display:flex;align-items:flex-start;gap:8px;padding:10px;border-radius:var(--radius-md);background:var(--status-warn-bg);border:1px solid var(--status-warn-border);cursor:pointer;font-size:var(--text-sm);">
          <input type="checkbox" id="level-c-checkbox" style="margin-top:3px;" />
          <span>${escapeHtml(checkboxLabel)}</span>
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-action="close-modal" data-autofocus="true">Cancelar</button>
        <button type="button" class="btn btn-danger" id="btn-level-c-confirm" data-action="confirm-level-c" data-level-c-id="${escapeHtml(actionId)}" disabled>
          ${escapeHtml(confirmLabel)}
        </button>
      </div>
    </div>
  `;
}

export function renderBlockModal(task) {
  return `
    <form class="modal" id="form-block-task" data-task-id="${escapeHtml(task.id)}">
      <div class="modal-header">
        <h2 class="modal-title">${icon('ban', 18)} Bloquear Tarefa</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <p class="panel-subtitle">A tarefa <strong class="mono">${escapeHtml(task.id)}</strong> ficará em <code class="mono">BLOCKED(${escapeHtml(task.status)})</code>.</p>
        <div class="field">
          <label class="field-label" for="block-reason">Motivo do bloqueio *</label>
          <textarea id="block-reason" name="reason" class="textarea" required placeholder="Descreva exatamente o que impede o avanço…" data-autofocus="true"></textarea>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:var(--text-sm);cursor:pointer;">
          <input type="checkbox" name="blockedNeedsUser" checked />
          <span>Requer decisão humana (exibir em "Aguardando você")</span>
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn btn-danger">Confirmar bloqueio</button>
      </div>
    </form>
  `;
}

export function renderScheduleModal(task, state, prefillDay = '') {
  const roster = (state.roster || []).filter((a) => !a.readOnly && a.name !== '@committer');
  const sch = task.meta?.schedule || {};
  const dayVal = prefillDay || sch.day || getTodayIso();

  return `
    <form class="modal" id="form-schedule-task" data-task-id="${escapeHtml(task.id)}">
      <div class="modal-header">
        <h2 class="modal-title">${icon('calendar', 18)} Agendar Tarefa</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <div style="font-weight:600;">${escapeHtml(task.title)}</div>
        <div class="meta-grid">
          <div class="field">
            <label class="field-label" for="sch-day">Dia</label>
            <input id="sch-day" name="day" type="date" class="input" value="${escapeHtml(dayVal)}" required />
          </div>
          <div class="field">
            <label class="field-label" for="sch-agent">Agente</label>
            <select id="sch-agent" name="agent" class="select">
              <option value="">Sem agente</option>
              ${roster.map((a) => `<option value="${escapeHtml(a.name)}" ${(sch.agent || task.meta?.assignee) === a.name ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="sch-engine">IA alvo</label>
            <select id="sch-engine" name="aiEngine" class="select">
              ${ENGINES.map((e) => `<option value="${e.id}" ${(sch.aiEngine || task.meta?.aiEngine || 'mock') === e.id ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="sch-dest">Destino</label>
            <select id="sch-dest" name="destination" class="select">
              ${DESTINATIONS.map((d) => `<option value="${d.id}" ${(sch.destination || 'working_tree') === d.id ? 'selected' : ''}>${escapeHtml(d.label)}${d.levelC ? ' (Level C)' : ''}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="sch-note">Observação (opcional)</label>
          <input id="sch-note" name="note" class="input" value="${escapeHtml(sch.note || '')}" placeholder="Ex.: Focar na manhã" />
        </div>
      </div>
      <div class="modal-footer" style="justify-content:space-between;">
        ${
          sch.day
            ? `<button type="button" class="btn btn-danger-outline btn-sm" data-action="remove-schedule" data-task-id="${escapeHtml(task.id)}">Remover agendamento</button>`
            : '<span></span>'
        }
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Salvar agenda</button>
        </div>
      </div>
    </form>
  `;
}

export function renderAssignAndRunModal(task, state) {
  const roster = (state.roster || []).filter((a) => !a.readOnly && a.name !== '@committer');
  return `
    <form class="modal" id="form-assign-run" data-task-id="${escapeHtml(task.id)}">
      <div class="modal-header">
        <h2 class="modal-title">${icon('play', 18)} Escolha o Agente e a IA para Executar</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <p class="panel-subtitle">A tarefa <strong>${escapeHtml(task.title)}</strong> ainda não possui agente atribuído.</p>
        <div class="meta-grid">
          <div class="field">
            <label class="field-label" for="ar-agent">Agente</label>
            <select id="ar-agent" name="assignee" class="select" required>
              ${roster.map((a) => `<option value="${escapeHtml(a.name)}" ${a.name === '@developer' ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="ar-engine">IA alvo</label>
            <select id="ar-engine" name="aiEngine" class="select">
              ${ENGINES.map((e) => `<option value="${e.id}" ${e.id === (state.config?.defaultEngine || 'mock') ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button>
        <button type="submit" class="btn btn-primary">${icon('play', 14)} Mover e Executar</button>
      </div>
    </form>
  `;
}

export function renderConflictModal(taskId) {
  return `
    <div class="modal modal-level-c" role="alertdialog" aria-modal="true" aria-label="Arquivo alterado fora do Hub">
      <div class="modal-header">
        <h2 class="modal-title" style="color:var(--status-warn-text);">${icon('alert-triangle', 18)} Arquivo alterado fora do Hub</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <p style="font-size:var(--text-sm);color:var(--text-secondary);">
          O arquivo <code class="mono">.specs/tasks/${escapeHtml(taskId)}.md</code> foi modificado em disco enquanto você o editava. Para evitar sobrescrita silenciosa, recarregue a versão atual.
        </p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" data-action="reload-after-conflict" data-task-id="${escapeHtml(taskId)}">Recarregar do disco</button>
      </div>
    </div>
  `;
}

export function renderAgentDrawer(agent, state) {
  if (!agent) return '';
  const history = (state.activity || []).filter((e) => e.actor === agent.name).slice(0, 20);
  const allTasks = state.tasks || [];
  const assigned = allTasks.filter(
    (t) =>
      !t.meta?.archived &&
      t.meta?.assignee === agent.name &&
      !['COMMITTED', 'SHIPPED', 'CANCELLED', 'SUPERSEDED'].includes(t.status),
  );
  const completedCount = allTasks.filter(
    (t) => t.meta?.assignee === agent.name && (t.status === 'COMMITTED' || t.status === 'SHIPPED'),
  ).length;
  const tools = Array.isArray(agent.tools) ? agent.tools : [];
  const hardRules = Array.isArray(agent.hardRules) ? agent.hardRules : [];
  const method = Array.isArray(agent.method) ? agent.method : [];
  const queueCli = `node scripts/hub.mjs queue --agent ${agent.name}`;

  return `
    <div class="drawer-header">
      <div style="min-width:0;">
        <h2 class="modal-title mono">${escapeHtml(agent.name)}</h2>
        <p class="panel-subtitle">${escapeHtml(agent.headline || agent.role || '')}</p>
      </div>
      <div style="display:flex;gap:6px;flex-shrink:0;">
        <button type="button" class="btn btn-secondary btn-sm" data-action="copy-text" data-copy="${escapeHtml(queueCli)}" title="Copiar comando de fila CLI">
          ${icon('copy', 13)} CLI
        </button>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-drawers" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
    </div>
    <div class="drawer-body">
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <span class="badge badge-neutral mono">modelo: ${escapeHtml(agent.model || 'inherit')}</span>
        <span class="badge badge-neutral">escreve: ${escapeHtml(agent.writes || '—')}</span>
        ${agent.filePath ? `<span class="badge badge-info mono">${escapeHtml(agent.filePath)}</span>` : ''}
        <span class="badge badge-accent mono">${assigned.length} aberta(s)</span>
        <span class="badge badge-pass mono">${completedCount} entregue(s)</span>
      </div>

      ${
        agent.stance || agent.description || agent.role
          ? `<div class="section-block">
              <span class="section-heading">Sobre &amp; Quando usar</span>
              ${agent.stance ? `<div style="font-size:var(--text-sm);color:var(--text-primary);line-height:1.5;">${escapeHtml(agent.stance)}</div>` : ''}
              ${agent.description ? `<p class="panel-subtitle" style="margin-top:4px;line-height:1.5;">${escapeHtml(agent.description)}</p>` : `<p class="panel-subtitle">${escapeHtml(agent.role || '')}</p>`}
            </div>`
          : ''
      }

      ${
        tools.length > 0
          ? `<div class="section-block">
              <span class="section-heading">Ferramentas liberadas (${tools.length})</span>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${tools.map((tool) => `<span class="badge badge-neutral mono">${escapeHtml(tool)}</span>`).join('')}
              </div>
            </div>`
          : ''
      }

      ${
        hardRules.length > 0
          ? `<div class="section-block">
              <span class="section-heading">Regras duras (${hardRules.length})</span>
              <div style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--text-secondary);line-height:1.45;">
                ${hardRules.map((rule, idx) => `<div><strong class="mono">${idx + 1}.</strong> ${escapeHtml(rule)}</div>`).join('')}
              </div>
            </div>`
          : ''
      }

      ${
        method.length > 0
          ? `<div class="section-block">
              <span class="section-heading">Método de trabalho (${method.length})</span>
              <div style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--text-secondary);line-height:1.45;">
                ${method.map((step, idx) => `<div><strong class="mono">${idx + 1}.</strong> ${escapeHtml(step)}</div>`).join('')}
              </div>
            </div>`
          : ''
      }

      <div class="section-block">
        <span class="section-heading">Tarefas abertas atribuídas (${assigned.length})</span>
        ${
          assigned.length === 0
            ? `<p class="panel-subtitle">Nenhuma tarefa aberta atribuída.</p>`
            : assigned
                .map(
                  (t) => `
              <button type="button" class="live-row" style="width:100%;text-align:left;background:var(--bg-elevated);border:1px solid var(--border-subtle);border-radius:var(--radius-md);cursor:pointer;" data-action="open-task" data-task-id="${escapeHtml(t.id)}">
                <div class="live-row-main">
                  <div class="live-row-title">${escapeHtml(t.title)}</div>
                  <div class="live-row-meta">
                    <span class="badge ${prioClass(t.meta?.priority)} mono">${escapeHtml(t.meta?.priority || 'P2')}</span>
                    <span>${escapeHtml(getStatusLabel(t.status))}</span>
                  </div>
                </div>
              </button>
            `
                )
                .join('')
        }
      </div>

      <div class="section-block">
        <span class="section-heading">Últimas ações (${history.length})</span>
        ${
          history.length === 0
            ? `<p class="panel-subtitle">Nenhuma ação recente registrada.</p>`
            : history
                .map(
                  (evt) => `
              <div class="activity-item" style="padding-left:0;padding-right:0;">
                <span class="activity-time mono">${formatTimeShort(evt.ts)}</span>
                <div class="activity-body">${escapeHtml(evt.message || evt.type)}</div>
              </div>
            `
                )
                .join('')
        }
      </div>
    </div>
  `;
}

export function renderCardContextMenu(task, state = {}, ui = {}) {
  const cannotWrite = writeBlock(state, ui);
  const off = cannotWrite ? 'disabled' : '';
  const agents = liveAgents(task, state);
  const busy = agents.length ? `${joinNames(agents.map((a) => a.agent))} já ${agents.length === 1 ? 'trabalha' : 'trabalham'} neste cartão` : '';
  const destinations = [
    { group: 'Planejamento', items: [
      { lane: 'planned', status: 'PLANNING', label: 'Planejado' },
      { lane: 'scheduled', status: 'PLANNING', label: 'Agendado' },
      { lane: 'to_fix', status: 'PLANNING', label: 'A Corrigir' },
    ]},
    { group: 'Execução', items: [
      { lane: 'queued', status: 'PLANNING', label: 'Executar (Fila)' },
      { lane: 'in_progress', status: 'IN_PROGRESS', label: 'Em Execução' },
      { lane: 'in_review', status: 'IN_REVIEW', label: 'Em Revisão' },
      { lane: 'ready', status: 'READY_TO_COMMIT', label: 'Pronto' },
      { lane: 'done', status: 'COMMITTED', label: 'Comitado (@committer)' },
      { lane: 'done', status: 'SHIPPED', label: 'Publicado (Level C)' },
    ]},
  ];

  return `
    ${cannotWrite ? `<div class="queue-why" style="padding:6px 8px;">${escapeHtml(cannotWrite)}</div>` : ''}
    ${destinations
      .map(
        (grp) => `
      <div class="context-menu-label">Mover para · ${escapeHtml(grp.group)}</div>
      ${grp.items
        .map((it) => {
          const starts = it.lane === 'queued' || it.lane === 'in_progress';
          const check = cannotWrite ? { allowed: false, reason: cannotWrite } : busy && starts ? { allowed: false, reason: busy } : isTransitionAllowed(task, it.lane, it.status);
          return `
          <button
            type="button"
            role="menuitem"
            class="context-menu-item"
            data-action="menu-move-task"
            data-task-id="${escapeHtml(task.id)}"
            data-to-lane="${escapeHtml(it.lane)}"
            data-to-status="${escapeHtml(it.status)}"
            ${check.allowed ? '' : `disabled title="${escapeHtml(check.reason)}"`}
          >
            <span>${escapeHtml(it.label)}</span>
            ${!check.allowed ? `<span style="font-size:10px;color:var(--text-muted);">Bloqueado</span>` : ''}
          </button>`;
        })
        .join('')}
    `
      )
      .join('<div class="context-menu-sep"></div>')}
    <div class="context-menu-sep"></div>
    <button type="button" role="menuitem" class="context-menu-item" data-action="open-task" data-task-id="${escapeHtml(task.id)}">Abrir detalhes</button>
    ${
      task.meta?.archived
        ? `<button type="button" role="menuitem" class="context-menu-item" data-action="unarchive-task" data-task-id="${escapeHtml(task.id)}" ${off}>Desarquivar</button>`
        : agents.length
        ? ''
        : `<button type="button" role="menuitem" class="context-menu-item" data-action="archive-task" data-task-id="${escapeHtml(task.id)}" ${off}>Arquivar</button>`
    }
    <button type="button" role="menuitem" class="context-menu-item" data-action="open-block-modal" data-task-id="${escapeHtml(task.id)}" ${off}>Bloquear…</button>
    <button type="button" role="menuitem" class="context-menu-item is-danger" data-action="cancel-task" data-task-id="${escapeHtml(task.id)}" ${off}>Cancelar tarefa</button>
  `;
}

export function renderCommandPalette(state, ui) {
  const q = (ui.paletteQuery || '').trim().toLowerCase();
  const navItems = [
    { id: 'nav:mission', group: 'Navegar', label: 'Mission Control', hint: 'Visão Geral' },
    { id: 'nav:live', group: 'Navegar', label: 'Execuções', hint: 'Quem está rodando agora', searchText: 'execucoes rodando agora agentes sem sinal acompanhamento' },
    { id: 'nav:kanban', group: 'Navegar', label: 'Kanban & Backlog', hint: 'Dois Quadros' },
    { id: 'nav:github', group: 'Navegar', label: 'GitHub Inbox', hint: 'Issues e PRs' },
    { id: 'nav:queue', group: 'Navegar', label: 'Fila de Demanda', hint: 'Ordem de execução' },
    { id: 'nav:schedule', group: 'Navegar', label: 'Agenda Semanal', hint: 'Seg–Dom' },
    { id: 'nav:agents', group: 'Navegar', label: 'Agentes & Incidentes', hint: '14 agentes' },
    
    { id: 'nav:workspaces', group: 'Navegar', label: 'Projetos / Workspaces', hint: state.workspacesDir || 'C:\\Estudos', searchText: 'projetos workspaces ambientes pastas trocar projeto' },
    { id: 'nav:calendar', group: 'Privado', label: 'Calendário & Rotina', hint: 'Local · fora do Git', searchText: 'privado calendario rotina faculdade pessoal prazos estudo' },
  ];

  const actions = [
    { id: 'act:new-task', group: 'Ações rápidas', label: 'Nova tarefa', hint: 'N' },
    { id: 'act:new-workspace', group: 'Ações rápidas', label: 'Novo projeto / workspace', hint: 'Criar pasta', searchText: 'novo projeto workspace criar pasta git italac-harness' },
    { id: 'act:new-calendar-event', group: 'Privado', label: 'Novo item no Calendário & Rotina', hint: 'Calendário', searchText: 'novo evento prazo estudo rotina privado' },
    { id: 'act:run-gates', group: 'Ações rápidas', label: 'Rodar todos os Gates', hint: 'gate.mjs' },
    { id: 'act:sync-adapters', group: 'Ações rápidas', label: 'Sincronizar todas as IAs', hint: 'Multi-AI' },
    { id: 'act:open-adapters', group: 'Ações rápidas', label: 'Multi-AI: ver paridade', hint: 'Regras nas outras ferramentas de IA' },
    { id: 'act:toggle-autorun', group: 'Ações rápidas', label: 'Alternar Auto-executar', hint: state.config?.autoRunOnInProgress ? 'ON' : 'OFF' },
    { id: 'act:toggle-theme', group: 'Ações rápidas', label: 'Alternar tema Claro / Escuro', hint: 'Tema' },
    { id: 'act:toggle-console', group: 'Ações rápidas', label: 'Abrir / Fechar Console ao Vivo', hint: 'Logs' },
  ];

  const activeWsId = state.workspace?.id || '';
  const mergedWorkspaces = getMergedWorkspaces(state).sort((a, b) => {
    if (a.id === activeWsId) return -1;
    if (b.id === activeWsId) return 1;
    return String(a.name || a.id).localeCompare(String(b.name || b.id));
  });
  const wsItems = mergedWorkspaces.slice(0, 20).map((ws) => ({
    id: `ws:${ws.id}`,
    group: 'Trocar Projeto',
    label: ws.name || ws.id,
    hint: `${ws.id === activeWsId ? 'Ativo · ' : ''}${ws.gitBranch || (ws.isGit ? 'git' : 'local')}`,
    searchText: `projeto workspace abrir ambiente ${ws.name || ''} ${ws.id || ''} ${ws.gitBranch || ''} ${ws.path || ''}`.toLowerCase(),
  }));

  const taskItems = (state.tasks || []).slice(0, 30).map((t) => ({
    id: `task:${t.id}`,
    group: 'Tarefas',
    label: t.title,
    hint: `${t.meta?.priority || 'P2'} · ${t.id}`,
    searchText: `${t.title} ${t.id} ${t.meta?.assignee || ''} ${t.meta?.priority || ''}`.toLowerCase(),
  }));

  const all = [...navItems, ...actions, ...wsItems, ...taskItems].filter((item) => {
    if (!q) return true;
    return `${item.label} ${item.hint} ${item.searchText || ''}`.toLowerCase().includes(q);
  });

  const activeIdx = Math.min(ui.paletteIndex || 0, Math.max(0, all.length - 1));
  const grouped = new Map();
  all.forEach((item, idx) => {
    if (!grouped.has(item.group)) grouped.set(item.group, []);
    grouped.get(item.group).push({ ...item, idx });
  });

  return `
    <div class="palette-input-wrap">
      ${icon('search', 16)}
      <input
        type="text"
        class="palette-input"
        id="palette-search-input"
        placeholder="Digite um comando, visão ou nome de tarefa…"
        value="${escapeHtml(ui.paletteQuery || '')}"
        autocomplete="off"
      />
      <kbd class="kbd">Esc</kbd>
    </div>
    <div class="palette-results" id="palette-results">
      ${
        all.length === 0
          ? `<div class="empty-state" style="padding:24px;"><span class="panel-subtitle">Nenhum resultado para "${escapeHtml(ui.paletteQuery)}"</span></div>`
          : [...grouped.entries()]
              .map(
                ([grp, items]) => `
            <div class="palette-group-label">${escapeHtml(grp)}</div>
            ${items
              .map(
                (it) => `
              <button type="button" class="palette-item ${it.idx === activeIdx ? 'is-active' : ''}" data-palette-exec="${escapeHtml(it.id)}" data-palette-idx="${it.idx}">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.label)}</span>
                <span class="mono" style="font-size:11px;color:var(--text-muted);flex-shrink:0;">${escapeHtml(it.hint)}</span>
              </button>
            `
              )
              .join('')}
          `
              )
              .join('')
      }
    </div>
  `;
}


/* ==========================================================================
   View 8: Privado — Calendário & Rotina
   ========================================================================== */

const WORKSPACE_ICONS = { work: 'briefcase', company: 'folder', study: 'book-open', personal: 'user' };

export const CALENDAR_WORKSPACES = [
  { id: 'all', label: 'Todos', iconName: 'sliders' },
  ...ENVIRONMENTS.map((e) => ({ ...e, iconName: WORKSPACE_ICONS[e.id] })),
];

const workspaceOptions = (selected) => ENVIRONMENTS.map((e) => `<option value="${e.id}" ${selected === e.id ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('');

export const CALENDAR_KINDS = [
  { id: 'deadline', label: 'Prazo', iconName: 'flag' },
  { id: 'study', label: 'Estudo', iconName: 'book-open' },
  { id: 'delivery', label: 'Entrega', iconName: 'check-circle' },
  { id: 'plan', label: 'Plano', iconName: 'file-text' },
  { id: 'reminder', label: 'Lembrete', iconName: 'bell' },
];

const PT_MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const PT_WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const PT_WEEKDAYS_LONG = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

function parseIsoDateLocal(iso) {
  const parts = String(iso || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return new Date();
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function addDaysIso(iso, delta) {
  const dt = parseIsoDateLocal(iso);
  dt.setDate(dt.getDate() + delta);
  return toIsoDate(dt);
}

function formatMonthTitle(ym) {
  const [y, m] = String(ym || getTodayIso().slice(0, 7)).split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return ym || '';
  return `${PT_MONTHS[m - 1]} ${y}`;
}

function formatFullDatePt(iso) {
  const dt = parseIsoDateLocal(iso);
  const wd = PT_WEEKDAYS_LONG[dt.getDay()] || '';
  const day = dt.getDate();
  const mon = PT_MONTHS[dt.getMonth()] || '';
  return `${wd}, ${day} de ${mon}`;
}

function formatRelativeDateChip(iso, todayIso) {
  if (iso === todayIso) return 'Hoje';
  if (iso === addDaysIso(todayIso, 1)) return 'Amanhã';
  const parts = String(iso || '').split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
  return iso || '';
}

function getWorkspaceMeta(ws) {
  return CALENDAR_WORKSPACES.find((w) => w.id === ws) || { id: 'personal', label: 'Pessoal', iconName: 'user' };
}

function getKindMeta(kind) {
  return CALENDAR_KINDS.find((k) => k.id === kind) || { id: 'plan', label: 'Plano', iconName: 'file-text' };
}

function formatTimeRange(startTime, endTime) {
  const s = String(startTime || '').trim();
  const e = String(endTime || '').trim();
  if (s && e) return `${s}–${e}`;
  if (s) return s;
  return 'Dia todo';
}

function sortCalendarEvents(list) {
  return [...(list || [])].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return da.localeCompare(db);
    const ta = String(a.startTime || '99:99');
    const tb = String(b.startTime || '99:99');
    if (ta !== tb) return ta.localeCompare(tb);
    return String(a.title || '').localeCompare(String(b.title || ''));
  });
}

function buildMonthGrid(ym, todayIso, selectedDate) {
  const [year, month] = String(ym || todayIso.slice(0, 7)).split('-').map(Number);
  const firstOfMonth = new Date(year, month - 1, 1);
  const startDow = firstOfMonth.getDay(); // 0=Dom..6=Sáb
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

  const cells = [];
  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(year, month - 1, 1 - startDow + i);
    const iso = toIsoDate(dt);
    cells.push({
      iso,
      dayNum: dt.getDate(),
      inCurrentMonth: dt.getMonth() === month - 1,
      isToday: iso === todayIso,
      isSelected: iso === selectedDate,
    });
  }
  return cells;
}

function buildWeekDaysSunSat(anchorIso, todayIso, selectedDate) {
  const anchor = parseIsoDateLocal(anchorIso || todayIso);
  const dow = anchor.getDay(); // 0=Dom..6=Sáb
  const sunday = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - dow);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + i);
    const iso = toIsoDate(dt);
    days.push({
      iso,
      weekdayShort: PT_WEEKDAYS_SHORT[i],
      dayNum: String(dt.getDate()).padStart(2, '0'),
      monthShort: (PT_MONTHS[dt.getMonth()] || '').slice(0, 3),
      isToday: iso === todayIso,
      isSelected: iso === selectedDate,
    });
  }
  return days;
}

function renderCalendarItemCard(ev, { showDateChip = false, todayIso = '', writeDisabled = '' } = {}) {
  const isDone = ev.status === 'done';
  const ws = getWorkspaceMeta(ev.workspace);
  const kind = getKindMeta(ev.kind);
  const timeLabel = formatTimeRange(ev.startTime, ev.endTime);

  return `
    <article class="cal-item-card is-kind-${escapeHtml(kind.id)} ${isDone ? 'is-done' : ''}" data-cal-card="${escapeHtml(ev.id)}">
      <div class="cal-item-top">
        <label class="cal-check-wrap" title="${isDone ? 'Marcar como pendente' : 'Marcar como concluído'}">
          <input
            type="checkbox"
            class="cal-checkbox"
            data-cal-toggle-done="true"
            data-cal-id="${escapeHtml(ev.id)}"
            ${isDone ? 'checked' : ''}
            ${writeDisabled}
            aria-label="Concluir ${escapeHtml(ev.title)}"
          />
          <span class="cal-checkbox-box" aria-hidden="true">${icon('check', 11)}</span>
        </label>

        <div class="cal-item-main">
          <div class="cal-item-title-row">
            <span class="cal-item-title" title="${escapeHtml(ev.title)}">${escapeHtml(ev.title)}</span>
            ${
              showDateChip
                ? `<button type="button" class="cal-date-chip mono tabular" data-action="cal-select-day" data-date="${escapeHtml(ev.date)}" title="Ir para ${escapeHtml(ev.date)}">${escapeHtml(formatRelativeDateChip(ev.date, todayIso))}</button>`
                : ''
            }
          </div>

          <div class="cal-item-meta">
            <span class="cal-meta-tag is-kind-tag-${escapeHtml(kind.id)}">${escapeHtml(kind.label)}</span>
            <span class="cal-meta-tag">${icon(ws.iconName, 11)} ${escapeHtml(ws.label)}</span>
            <span class="cal-meta-time mono tabular">${icon('clock', 11)} ${escapeHtml(timeLabel)}</span>
            ${ev.subject ? `<span class="cal-meta-subject" title="${escapeHtml(ev.subject)}">${escapeHtml(ev.subject)}</span>` : ''}
          </div>

          ${ev.linkedTaskId ? renderOriginTag(ev.linkedTask || {}) : ''}
          ${ev.notes ? `<p class="cal-item-notes">${escapeHtml(ev.notes)}</p>` : ''}
        </div>
      </div>

      <div class="cal-item-actions">
        ${
          ev.linkedTaskId
            ? `<button type="button" class="btn btn-ghost btn-sm cal-linked-btn" data-action="open-task" data-task-id="${escapeHtml(ev.linkedTaskId)}" title="Abrir tarefa vinculada no Kanban">
                ${icon('columns', 12)}
                <span class="mono">${escapeHtml(ev.linkedTaskId)}</span>
                ${icon('arrow-up-right', 12)}
              </button>`
            : `<button type="button" class="btn btn-secondary btn-sm cal-promote-btn" data-action="cal-promote" data-cal-id="${escapeHtml(ev.id)}" ${writeDisabled} title="Criar tarefa no Kanban (Agendado) vinculada a este item">
                ${icon('arrow-up-right', 12)} Enviar p/ Kanban
              </button>`
        }
        <button type="button" class="btn btn-ghost btn-icon btn-sm cal-delete-btn" data-action="cal-delete" data-cal-id="${escapeHtml(ev.id)}" ${writeDisabled} aria-label="Excluir ${escapeHtml(ev.title)}" title="Excluir item">
          ${icon('trash', 13)}
        </button>
      </div>
    </article>
  `;
}

export function renderCalendarView(state, ui) {
  const cal = ui.calendar || {};
  const todayIso = getTodayIso();
  const selectedDate = cal.selectedDate || todayIso;
  const activeMonth = cal.month || selectedDate.slice(0, 7);
  const viewMode = cal.viewMode === 'week' ? 'week' : 'month';
  const activeWorkspace = cal.workspace || 'all';
  const writeDisabled = ui.disconnected ? 'disabled' : '';

  const allEvents = Array.isArray(cal.events) ? cal.events : [];
  const filteredEvents = activeWorkspace === 'all'
    ? allEvents
    : allEvents.filter((ev) => ev.workspace === activeWorkspace);

  const eventsByDate = new Map();
  for (const ev of sortCalendarEvents(filteredEvents)) {
    const key = String(ev.date || '');
    if (!key) continue;
    if (!eventsByDate.has(key)) eventsByDate.set(key, []);
    eventsByDate.get(key).push(ev);
  }

  const selectedDayEvents = eventsByDate.get(selectedDate) || [];
  const horizonIso = addDaysIso(todayIso, 14);
  const upcomingDeadlines = sortCalendarEvents(
    filteredEvents.filter(
      (ev) => ev.status !== 'done' && ev.date >= todayIso && ev.date <= horizonIso
    )
  ).slice(0, 12);

  const summary = cal.summary || {
    total: allEvents.length,
    upcomingDeadlines: upcomingDeadlines.length,
    todayCount: (eventsByDate.get(todayIso) || []).length,
    studyHoursWeek: 0,
  };

  const weekDays = buildWeekDaysSunSat(selectedDate, todayIso, selectedDate);
  const periodTitle = viewMode === 'month'
    ? formatMonthTitle(activeMonth)
    : `${weekDays[0].dayNum} ${weekDays[0].monthShort} – ${weekDays[6].dayNum} ${weekDays[6].monthShort} ${weekDays[6].iso.slice(0, 4)}`;

  const monthCells = viewMode === 'month' ? buildMonthGrid(activeMonth, todayIso, selectedDate) : [];

  return `
    <div class="cal-view">
      <!-- Top Bar -->
      <div class="cal-toolbar">
        <div class="cal-toolbar-left">
          <div class="cal-ws-pills" role="group" aria-label="Filtrar por ambiente">
            ${CALENDAR_WORKSPACES.map((ws) => `
              <button
                type="button"
                class="cal-ws-pill ${activeWorkspace === ws.id ? 'is-active' : ''}"
                data-action="cal-set-workspace"
                data-workspace="${ws.id}"
                aria-pressed="${activeWorkspace === ws.id ? 'true' : 'false'}"
              >
                ${icon(ws.iconName, 13)}
                <span>${escapeHtml(ws.label)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="cal-toolbar-center">
          <div class="cal-nav-group">
            <button type="button" class="btn btn-secondary btn-icon btn-sm" data-action="cal-nav-period" data-delta="-1" aria-label="${viewMode === 'month' ? 'Mês anterior' : 'Semana anterior'}" title="${viewMode === 'month' ? 'Mês anterior' : 'Semana anterior'}">
              ${icon('chevron-left', 15)}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="cal-nav-period" data-delta="0">Hoje</button>
            <button type="button" class="btn btn-secondary btn-icon btn-sm" data-action="cal-nav-period" data-delta="1" aria-label="${viewMode === 'month' ? 'Próximo mês' : 'Próxima semana'}" title="${viewMode === 'month' ? 'Próximo mês' : 'Próxima semana'}">
              ${icon('chevron-right', 15)}
            </button>
          </div>
          <h2 class="cal-period-title tabular">${escapeHtml(periodTitle)}</h2>
        </div>

        <div class="cal-toolbar-right">
          <div class="cal-mode-toggle" role="group" aria-label="Modo de visualização">
            <button type="button" class="cal-mode-btn ${viewMode === 'month' ? 'is-active' : ''}" data-action="cal-set-mode" data-mode="month" aria-pressed="${viewMode === 'month' ? 'true' : 'false'}">Mês</button>
            <button type="button" class="cal-mode-btn ${viewMode === 'week' ? 'is-active' : ''}" data-action="cal-set-mode" data-mode="week" aria-pressed="${viewMode === 'week' ? 'true' : 'false'}">Semana</button>
          </div>

          <span class="cal-privacy-badge" title="Salvo localmente e ignorado pelo Git (.gitignore)">
            ${icon('lock', 12)}
            <span>Privado · fora do Git</span>
          </span>

          <button type="button" class="btn btn-primary btn-sm" data-action="cal-open-new-modal" ${writeDisabled}>
            ${icon('plus', 14)}
            <span>Novo item</span>
          </button>
        </div>
      </div>

      <!-- Compact Sober KPI Strip -->
      <div class="cal-summary-strip">
        <div class="cal-stat-chip">
          <span class="cal-stat-label">Hoje</span>
          <strong class="cal-stat-val mono tabular">${escapeHtml(summary.todayCount ?? 0)}</strong>
        </div>
        <div class="cal-stat-chip">
          <span class="cal-stat-label">Próximos prazos</span>
          <strong class="cal-stat-val mono tabular">${escapeHtml(summary.upcomingDeadlines ?? 0)}</strong>
        </div>
        <div class="cal-stat-chip">
          <span class="cal-stat-label">Estudo na semana</span>
          <strong class="cal-stat-val mono tabular">${escapeHtml(summary.studyHoursWeek ?? 0)}h</strong>
        </div>
        <div class="cal-stat-chip">
          <span class="cal-stat-label">Itens no filtro</span>
          <strong class="cal-stat-val mono tabular">${filteredEvents.length}</strong>
        </div>
      </div>

      ${
        cal.error
          ? `<div class="cal-error-banner" role="alert">
              <div class="cal-error-main">
                ${icon('alert-triangle', 16)}
                <span>Não foi possível carregar o calendário privado: <span class="mono">${escapeHtml(cal.error)}</span></span>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" data-action="cal-reload">Tentar novamente</button>
            </div>`
          : ''
      }

      ${
        cal.loading && !cal.loaded
          ? `<div class="cal-loading-grid" aria-busy="true" aria-label="Carregando calendário">
              <div class="skeleton-box" style="height: 460px;"></div>
              <div class="skeleton-box" style="height: 460px;"></div>
            </div>`
          : `
      <div class="cal-layout">
        <!-- Left: Monthly or Weekly Calendar -->
        <section class="cal-board" aria-label="${viewMode === 'month' ? 'Calendário mensal' : 'Calendário semanal'}">
          ${
            viewMode === 'month'
              ? `
            <div class="cal-month-head" role="row">
              ${PT_WEEKDAYS_SHORT.map((wd) => `<div class="cal-month-dow" role="columnheader">${wd}</div>`).join('')}
            </div>
            <div class="cal-month-grid" role="grid">
              ${monthCells.map((cell) => {
                const dayEvents = eventsByDate.get(cell.iso) || [];
                const visible = dayEvents.slice(0, 3);
                const overflow = dayEvents.length - visible.length;
                return `
                  <button
                    type="button"
                    class="cal-day-cell ${cell.inCurrentMonth ? '' : 'is-outside'} ${cell.isToday ? 'is-today' : ''} ${cell.isSelected ? 'is-selected' : ''}"
                    data-action="cal-select-day"
                    data-date="${escapeHtml(cell.iso)}"
                    aria-label="${escapeHtml(formatFullDatePt(cell.iso))}, ${dayEvents.length} ${dayEvents.length === 1 ? 'item' : 'itens'}"
                    aria-pressed="${cell.isSelected ? 'true' : 'false'}"
                  >
                    <div class="cal-day-head">
                      <span class="cal-day-num mono tabular">${cell.dayNum}</span>
                      ${dayEvents.length > 0 ? `<span class="cal-day-count mono tabular">${dayEvents.length}</span>` : ''}
                    </div>
                    <div class="cal-day-pills">
                      ${visible.map((ev) => {
                        const kind = getKindMeta(ev.kind);
                        return `
                          <span class="cal-pill is-kind-${escapeHtml(kind.id)} ${ev.status === 'done' ? 'is-done' : ''}" title="${escapeHtml(`${kind.label}: ${ev.title}${ev.startTime ? ` (${formatTimeRange(ev.startTime, ev.endTime)})` : ''}`)}">
                            ${ev.startTime ? `<span class="cal-pill-time mono tabular">${escapeHtml(ev.startTime)}</span>` : ''}
                            <span class="cal-pill-title">${escapeHtml(ev.title)}</span>
                          </span>
                        `;
                      }).join('')}
                      ${overflow > 0 ? `<span class="cal-pill-more mono tabular">+${overflow} mais</span>` : ''}
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          `
              : `
            <div class="cal-week-grid">
              ${weekDays.map((day) => {
                const dayEvents = eventsByDate.get(day.iso) || [];
                return `
                  <div class="cal-week-col ${day.isToday ? 'is-today' : ''} ${day.isSelected ? 'is-selected' : ''}">
                    <button
                      type="button"
                      class="cal-week-col-head"
                      data-action="cal-select-day"
                      data-date="${escapeHtml(day.iso)}"
                      aria-pressed="${day.isSelected ? 'true' : 'false'}"
                    >
                      <span class="cal-week-dow">${day.weekdayShort}</span>
                      <span class="cal-week-date mono tabular">${day.dayNum} ${day.monthShort}</span>
                    </button>
                    <div class="cal-week-col-body">
                      ${
                        dayEvents.length === 0
                          ? `<div class="cal-week-empty" aria-label="Sem itens">—</div>`
                          : dayEvents.map((ev) => {
                              const ws = getWorkspaceMeta(ev.workspace);
                              const kind = getKindMeta(ev.kind);
                              return `
                                <button
                                  type="button"
                                  class="cal-week-block is-kind-${escapeHtml(kind.id)} ${ev.status === 'done' ? 'is-done' : ''}"
                                  data-action="cal-select-day"
                                  data-date="${escapeHtml(day.iso)}"
                                >
                                  <div class="cal-week-block-time mono tabular">${escapeHtml(formatTimeRange(ev.startTime, ev.endTime))}</div>
                                  <div class="cal-week-block-title">${escapeHtml(ev.title)}</div>
                                  <div class="cal-week-block-meta">
                                    <span class="cal-meta-tag">${icon(ws.iconName, 10)} ${escapeHtml(ws.label)}</span>
                                    ${ev.subject ? `<span class="cal-meta-subject">${escapeHtml(ev.subject)}</span>` : ''}
                                  </div>
                                </button>
                              `;
                            }).join('')
                      }
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `
          }
        </section>

        <!-- Right: Painel do Dia & Próximos 14 dias -->
        <aside class="cal-side-panel" aria-label="Painel do dia selecionado e próximos prazos">
          <div class="cal-side-header">
            <div class="cal-side-date-group">
              <span class="cal-side-kicker mono tabular">${escapeHtml(selectedDate)}</span>
              <h3 class="cal-side-title">${escapeHtml(formatFullDatePt(selectedDate))}</h3>
            </div>
            <span class="badge badge-neutral mono tabular">${selectedDayEvents.length} ${selectedDayEvents.length === 1 ? 'item' : 'itens'}</span>
          </div>

          <!-- Inline Quick-Add Form -->
          <form class="cal-quick-form" id="form-cal-quick-add" data-cal-date="${escapeHtml(selectedDate)}">
            <div class="cal-quick-form-head">
              <span class="section-heading">Adicionar ao dia</span>
            </div>
            <input
              type="text"
              name="title"
              class="input"
              placeholder="Título (ex.: Prova de Algoritmos, Revisar PR…)"
              required
              autocomplete="off"
              ${writeDisabled}
            />
            <div class="cal-form-row-2">
              <select name="workspace" class="select" aria-label="Ambiente" ${writeDisabled}>
                ${workspaceOptions(activeWorkspace === 'all' ? 'personal' : activeWorkspace)}
              </select>
              <select name="kind" class="select" aria-label="Tipo" ${writeDisabled}>
                ${CALENDAR_KINDS.map((k) => `<option value="${k.id}">${escapeHtml(k.label)}</option>`).join('')}
              </select>
            </div>
            <div class="cal-form-row-3">
              <input type="text" name="subject" class="input" placeholder="Matéria / Projeto" autocomplete="off" ${writeDisabled} />
              <input type="time" name="startTime" class="input mono" aria-label="Horário início" title="Início" ${writeDisabled} />
              <input type="time" name="endTime" class="input mono" aria-label="Horário fim" title="Fim" ${writeDisabled} />
            </div>
            <input type="text" name="notes" class="input" placeholder="Notas rápidas (opcional)" autocomplete="off" ${writeDisabled} />
            <div class="cal-quick-form-foot">
              <button type="submit" class="btn btn-primary btn-sm" style="width:100%;" ${writeDisabled}>
                ${icon('plus', 13)} Adicionar em ${escapeHtml(formatRelativeDateChip(selectedDate, todayIso))}
              </button>
            </div>
          </form>

          <!-- Selected Day Items -->
          <div class="cal-side-section">
            <div class="cal-side-section-head">
              <span class="section-heading">Itens do dia</span>
              <span class="mono tabular cal-side-count">${selectedDayEvents.length}</span>
            </div>
            ${
              selectedDayEvents.length === 0
                ? `<div class="cal-empty-box">
                    ${icon('calendar', 20)}
                    <span>Nenhum compromisso registrado para este dia.</span>
                  </div>`
                : `<div class="cal-item-list">
                    ${selectedDayEvents.map((ev) => renderCalendarItemCard(ev, { showDateChip: false, todayIso, writeDisabled })).join('')}
                  </div>`
            }
          </div>

          <!-- Upcoming 14 Days -->
          <div class="cal-side-section">
            <div class="cal-side-section-head">
              <span class="section-heading">Próximos prazos (14 dias)</span>
              <span class="mono tabular cal-side-count">${upcomingDeadlines.length}</span>
            </div>
            ${
              upcomingDeadlines.length === 0
                ? `<div class="cal-empty-box">
                    ${icon('check-circle', 20)}
                    <span>Sem prazos pendentes nos próximos 14 dias.</span>
                  </div>`
                : `<div class="cal-item-list">
                    ${upcomingDeadlines.map((ev) => renderCalendarItemCard(ev, { showDateChip: true, todayIso, writeDisabled })).join('')}
                  </div>`
            }
          </div>
        </aside>
      </div>
          `
      }
    </div>
  `;
}

export function renderCalendarEventModal(ui) {
  const cal = ui.calendar || {};
  const defaultDate = cal.selectedDate || getTodayIso();
  const defaultWs = cal.workspace && cal.workspace !== 'all' ? cal.workspace : 'study';

  return `
    <form class="modal" id="form-cal-modal-add">
      <div class="modal-header">
        <h2 class="modal-title">${icon('calendar', 18)} Novo item — Calendário Privado</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="cal-m-title">Título</label>
          <input id="cal-m-title" name="title" class="input" placeholder="Ex.: Entrega do trabalho de Redes, Estudar Cálculo II…" required data-autofocus="true" autocomplete="off" />
        </div>
        <div class="meta-grid">
          <div class="field">
            <label class="field-label" for="cal-m-date">Data</label>
            <input id="cal-m-date" name="date" type="date" class="input mono" value="${escapeHtml(defaultDate)}" required />
          </div>
          <div class="field">
            <label class="field-label" for="cal-m-ws">Ambiente</label>
            <select id="cal-m-ws" name="workspace" class="select">
              ${workspaceOptions(defaultWs)}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="cal-m-kind">Tipo</label>
            <select id="cal-m-kind" name="kind" class="select">
              ${CALENDAR_KINDS.map((k) => `<option value="${k.id}">${escapeHtml(k.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="cal-m-subject">Matéria / Projeto</label>
            <input id="cal-m-subject" name="subject" class="input" placeholder="Ex.: Estruturas de Dados" autocomplete="off" />
          </div>
          <div class="field">
            <label class="field-label" for="cal-m-start">Início</label>
            <input id="cal-m-start" name="startTime" type="time" class="input mono" />
          </div>
          <div class="field">
            <label class="field-label" for="cal-m-end">Fim</label>
            <input id="cal-m-end" name="endTime" type="time" class="input mono" />
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="cal-m-notes">Notas (opcional)</label>
          <textarea id="cal-m-notes" name="notes" class="textarea" rows="3" placeholder="Detalhes, capítulos, links ou observações…"></textarea>
        </div>
      </div>
      <div class="modal-footer" style="justify-content:space-between;">
        <span class="cal-privacy-badge" title="Armazenado localmente e ignorado pelo Git">
          ${icon('lock', 12)}
          <span>Privado · fora do Git</span>
        </span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">${icon('plus', 14)} Salvar item</button>
        </div>
      </div>
    </form>
  `;
}

/* ==========================================================================
   View 9: Projetos / Workspaces (Multi-Workspace Switcher & Directory)
   ========================================================================== */

export const WORKSPACE_FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'git', label: 'Com Git' },
  { id: 'harness', label: 'Com Harness' },
  { id: 'tasks', label: 'Com Tarefas' },
  { id: 'running', label: 'Em Execução' },
];

function getMergedWorkspaces(state) {
  const list = Array.isArray(state.workspaces) ? [...state.workspaces] : [];
  const activeWs = state.workspace || null;
  if (activeWs && activeWs.id && !list.some((w) => w.id === activeWs.id)) {
    list.unshift(activeWs);
  }
  return list;
}

/* ---- Folder navigator (sidebar popover + Projetos view) ----
   Folder names come from the filesystem: always escaped, never trusted. */

function fnavPlural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

export function fnavKind(e) {
  const isProject = Boolean(e.isProject || e.isGit || e.hasHarness);
  if ((e.childProjectCount || 0) > 0 && !e.isGit && !e.hasHarness) return 'group';
  return isProject ? 'project' : 'plain';
}

function fnavMeta(e, kind) {
  if (kind === 'group') return `${fnavPlural(e.childProjectCount || 0, 'projeto', 'projetos')} dentro`;
  const parts = [e.isGit ? e.gitBranch || 'HEAD' : 'sem git'];
  if (e.taskCount > 0) parts.push(fnavPlural(e.taskCount, 'tarefa', 'tarefas'));
  return parts.join(' · ');
}

function fnavChips(e, kind) {
  const chips = [];
  if (kind === 'group') {
    chips.push(`<span class="fnav-chip is-group"><i class="fnav-dot"></i>grupo</span>`);
    if ((e.childProjectCount || 0) > 0) chips.push(`<span class="fnav-chip is-harness"><i class="fnav-dot"></i>${fnavPlural(e.childProjectCount, 'projeto', 'projetos')}</span>`);
    return chips.join('');
  }
  if (e.hasHarness) chips.push(`<span class="fnav-chip is-harness"><i class="fnav-dot"></i>harness</span>`);
  if (e.isGit) chips.push(`<span class="fnav-chip"><i class="fnav-dot"></i>${escapeHtml(e.gitBranch || 'git')}</span>`);
  if (e.taskCount > 0) chips.push(`<span class="fnav-chip">${fnavPlural(e.taskCount, 'tarefa', 'tarefas')}</span>`);
  return chips.join('');
}

function fnavFilterEntries(store) {
  const entries = Array.isArray(store?.data?.entries) ? store.data.entries : [];
  const q = String(store?.query || '').trim().toLowerCase();
  const list = q ? entries.filter((e) => String(e.name || '').toLowerCase().includes(q)) : entries.slice();
  const rank = { project: 0, group: 1, plain: 2 };
  return list.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    const ka = rank[fnavKind(a)];
    const kb = rank[fnavKind(b)];
    if (ka !== kb) return ka - kb;
    return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR', { sensitivity: 'base' });
  });
}

function fnavActionFor(e, kind) {
  return kind === 'project' ? 'nav-open' : 'nav-enter';
}

function fnavEnterButton(e, kind, key) {
  if (kind !== 'project' || !(e.childProjectCount > 0)) return '';
  return `<button type="button" class="fnav-enter" data-action="nav-enter" data-nav-store="${key}" data-path="${escapeHtml(e.path)}" aria-label="Entrar na pasta ${escapeHtml(e.name)}" title="Entrar na pasta">${icon('chevron-right', 15)}</button>`;
}

export function renderFnavPathbar(store, key, { fullRoot = false } = {}) {
  const data = store?.data;
  const crumbs = Array.isArray(data?.breadcrumb) ? data.breadcrumb : [];
  const canUp = Boolean(data?.parent) && !store.loading;
  const last = crumbs.length - 1;
  const crumbHtml = crumbs
    .map((c, i) => {
      const label = i === 0 && fullRoot && data?.root ? data.root : c.name;
      const home = i === 0 ? `<span class="fnav-crumb-icon">${icon('home', 13)}</span>` : '';
      const sep = i > 0 ? `<span class="fnav-sep" aria-hidden="true">${icon('chevron-right', 12)}</span>` : '';
      if (i === last) {
        return `${sep}<span class="fnav-crumb is-current" aria-current="location">${home}${escapeHtml(label)}</span>`;
      }
      return `${sep}<button type="button" class="fnav-crumb" data-action="nav-goto" data-nav-store="${key}" data-path="${escapeHtml(c.path)}" title="${escapeHtml(c.path)}">${home}${escapeHtml(label)}</button>`;
    })
    .join('');
  return `
    <button type="button" class="fnav-up" data-action="nav-up" data-nav-store="${key}" ${canUp ? '' : 'disabled'} aria-label="Subir para a pasta de cima" title="${canUp ? 'Subir para a pasta de cima' : 'Você já está na raiz'}">
      ${icon('arrow-up', 14)}<span>Subir</span>
    </button>
    <nav class="fnav-crumbs" aria-label="Caminho da pasta atual">${crumbHtml || '<span class="fnav-crumb is-current">…</span>'}</nav>
  `;
}

function fnavStateBlock(store, key, compact) {
  if (store.loading && !store.data) {
    const n = compact ? 4 : 8;
    return `<div class="fnav-skeletons" aria-busy="true" aria-label="Carregando pastas">${Array.from({ length: n }).map(() => '<div class="skeleton-box fnav-skel"></div>').join('')}</div>`;
  }
  if (store.error) {
    return `<div class="fnav-empty" role="alert">${icon('alert-triangle', 20)}<strong>Não foi possível listar as pastas</strong><span class="mono">${escapeHtml(store.error)}</span><button type="button" class="btn btn-secondary btn-sm" data-action="nav-reload" data-nav-store="${key}">Tentar novamente</button></div>`;
  }
  return '';
}

export function renderFnavDropdownList(state, ui) {
  const store = ui.nav.dd;
  const blocked = fnavStateBlock(store, 'dd', true);
  const parts = [];
  const data = store.data;
  const switching = ui.switchingWorkspaceId;

  if (blocked) {
    parts.push(blocked);
  } else if (data) {
    const list = fnavFilterEntries(store);
    const here = data.breadcrumb?.length ? data.breadcrumb[data.breadcrumb.length - 1].name : data.root;
    parts.push(`<div class="fnav-section">Nesta pasta · ${escapeHtml(here)}</div>`);
    if (list.length === 0) {
      parts.push(`<div class="fnav-empty">${icon('folder', 20)}<strong>${store.query ? 'Nenhuma pasta corresponde ao filtro' : 'Nenhuma subpasta aqui'}</strong><span>${store.query ? 'Limpe o filtro para ver todas.' : 'Use Subir para voltar ou crie um novo projeto.'}</span></div>`);
    }
    parts.push(
      list
        .map((e) => {
          const kind = fnavKind(e);
          const isSwitching = switching === e.path;
          return `
          <div class="fnav-item">
            <button type="button" class="fnav-row ${e.isActive ? 'is-active' : ''}" data-action="${fnavActionFor(e, kind)}" data-nav-store="dd" data-path="${escapeHtml(e.path)}" ${switching ? 'disabled' : ''} title="${escapeHtml(e.path)}">
              <span class="fnav-tile ${kind === 'group' ? 'is-group' : ''}">${icon(kind === 'group' ? 'layers' : 'folder', 16)}</span>
              <span class="fnav-main">
                <span class="fnav-name">${escapeHtml(e.name)}</span>
                <span class="fnav-meta mono">${escapeHtml(fnavMeta(e, kind))}</span>
              </span>
              <span class="fnav-tail">
                ${isSwitching ? icon('spinner', 14, 'spin') : kind === 'group' ? `<span class="fnav-go">${icon('chevron-right', 15)}</span>` : e.hasHarness ? `<span class="fnav-chip is-harness"><i class="fnav-dot"></i>harness</span>` : ''}
              </span>
            </button>
            ${fnavEnterButton(e, kind, 'dd')}
          </div>`;
        })
        .join(''),
    );
    if (data.truncated) parts.push(`<div class="fnav-note">Lista parcial: use o filtro para achar pastas fora dela.</div>`);
  }

  const wsAll = Array.isArray(state.workspaces) ? state.workspaces : [];
  const pinned = wsAll.find((w) => w.isPrimary) || null;
  if (pinned && pinned.path) {
    const isActive = state.workspace?.id === pinned.id;
    parts.push(`
      <div class="fnav-section is-divided">Fixado</div>
      <div class="fnav-item">
        <button type="button" class="fnav-row ${isActive ? 'is-active' : ''}" data-action="nav-open" data-nav-store="dd" data-path="${escapeHtml(pinned.path)}" ${switching ? 'disabled' : ''} title="${escapeHtml(pinned.path)}">
          <span class="fnav-tile">${icon('folder', 16)}</span>
          <span class="fnav-main">
            <span class="fnav-name">${escapeHtml(pinned.name || pinned.id)}</span>
            <span class="fnav-meta mono">workflow · home</span>
          </span>
          <span class="fnav-tail">
            ${pinned.hasHarness ? `<span class="fnav-chip is-harness"><i class="fnav-dot"></i>harness</span>` : ''}
            ${pinned.isGit ? `<span class="fnav-chip"><i class="fnav-dot"></i>${escapeHtml(pinned.gitBranch || 'git')}</span>` : ''}
          </span>
        </button>
      </div>`);
  }
  return parts.join('');
}

export function renderWorkspaceDropdownList(state, ui) {
  return renderFnavDropdownList(state, ui);
}

export function renderFnavGrid(state, ui) {
  const store = ui.nav.view;
  const blocked = fnavStateBlock(store, 'view', false);
  if (blocked) return blocked;
  if (!store.data) return '';
  const list = fnavFilterEntries(store);
  const switching = ui.switchingWorkspaceId;
  if (list.length === 0) {
    return `<div class="fnav-empty">${icon('folder', 28)}<strong>${store.query ? 'Nenhuma pasta corresponde ao filtro' : 'Esta pasta está vazia'}</strong><span>${store.query ? 'Tente outro nome ou limpe o filtro.' : 'Use Subir para voltar ou crie um novo projeto.'}</span>${store.query ? '<button type="button" class="btn btn-secondary btn-sm" data-action="nav-clear-filter" data-nav-store="view">Limpar filtro</button>' : ''}</div>`;
  }
  const primary = (Array.isArray(state.workspaces) ? state.workspaces : []).find((w) => w.isPrimary);
  const primaryPath = String(primary?.path || '').toLowerCase();
  const sections = [
    { id: 'home', title: 'Workflow · home', items: [] },
    { id: 'groups', title: 'Grupos', items: [] },
    { id: 'harness', title: 'Projetos com harness', items: [] },
    { id: 'git', title: 'Projetos git', items: [] },
    { id: 'plain', title: 'Outras pastas', items: [] },
  ];
  for (const e of list) {
    const kind = fnavKind(e);
    let id = 'plain';
    if (primaryPath && String(e.path || '').toLowerCase() === primaryPath) id = 'home';
    else if (kind === 'group') id = 'groups';
    else if (e.hasHarness) id = 'harness';
    else if (kind === 'project') id = 'git';
    sections.find((s) => s.id === id).items.push(e);
  }
  const card = (e) => {
          const kind = fnavKind(e);
          const isSwitching = switching === e.path;
          return `
          <div class="fnav-item" role="listitem">
            <button type="button" class="fnav-card ${e.isActive ? 'is-active' : ''} ${kind === 'group' ? 'is-group' : ''} ${kind === 'plain' ? 'is-plain' : ''}" data-action="${fnavActionFor(e, kind)}" data-nav-store="view" data-path="${escapeHtml(e.path)}" ${switching ? 'disabled' : ''} title="${escapeHtml(e.path)}">
              <span class="fnav-card-head">
                <span class="fnav-tile ${kind === 'group' ? 'is-group' : ''}">${icon(kind === 'group' ? 'layers' : 'folder', 18)}</span>
                <span class="fnav-main">
                  <span class="fnav-name">${escapeHtml(e.name)}</span>
                  <span class="fnav-meta mono">${escapeHtml(fnavMeta(e, kind))}</span>
                </span>
                ${isSwitching ? `<span class="fnav-go">${icon('spinner', 15, 'spin')}</span>` : kind === 'group' ? `<span class="fnav-go">${icon('chevron-right', 16)}</span>` : ''}
              </span>
              <span class="fnav-chips">${fnavChips(e, kind)}</span>
            </button>
            ${fnavEnterButton(e, kind, 'view')}
          </div>`;
  };
  return `
    ${sections
      .filter((s) => s.items.length)
      .map((s) => {
        const open = store.query ? true : isAccordionOpen(ui, 'fnav-sec-' + s.id, s.id !== 'plain');
        return `
      <section class="fnav-section-block ${s.id === 'home' ? 'is-hero' : ''}" aria-label="${escapeHtml(s.title)}">
        <h2 class="fnav-section-title">
          <button type="button" class="fnav-section-toggle" data-action="toggle-accordion" data-accordion-id="fnav-sec-${s.id}" data-accordion-open="${open ? 'true' : 'false'}" aria-expanded="${open ? 'true' : 'false'}">
            <span class="fnav-section-chevron ${open ? 'is-open' : ''}" aria-hidden="true">${icon('chevron-right', 14)}</span>
            ${escapeHtml(s.title)} <span class="mono">${s.items.length}</span>
          </button>
        </h2>
        ${open ? `<div class="fnav-grid" role="list">${s.items.map(card).join('')}</div>` : ''}
      </section>`;
      })
      .join('')}
    ${store.data.truncated ? `<div class="fnav-note">Lista parcial: use o filtro para achar pastas fora dela.</div>` : ''}
  `;
}

export function renderWorkspacesView(state, ui) {
  const store = ui.nav.view;
  const data = store.data;
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  const groups = entries.filter((e) => fnavKind(e) === 'group').length;
  const harness = entries.filter((e) => e.hasHarness).length;
  const here = data?.breadcrumb?.length ? data.breadcrumb[data.breadcrumb.length - 1].name : '';
  const isRoot = data && !data.parent;
  const writeDisabled = ui.disconnected ? 'disabled' : '';
  return `
    <div class="page fnav-view">
      <header class="page-head">
        <p class="page-sub">Navegue pelas pastas de ${escapeHtml(data?.root || state.workspacesDir || 'C:\\Estudos')} e abra qualquer projeto no Hub.</p>
        <div class="page-actions">
          <button type="button" class="btn btn-secondary" data-action="nav-reload" data-nav-store="view" ${store.loading ? 'disabled' : ''}>${icon('refresh', 14)}<span>Atualizar</span></button>
          <button type="button" class="btn btn-primary" data-action="open-new-workspace" data-write-control="true" ${writeDisabled}>${icon('plus', 14)}<span>Novo projeto</span></button>
        </div>
      </header>

      <div class="fnav-toolbar">
        <div class="fnav-pathbar" id="fnav-view-pathbar">${renderFnavPathbar(store, 'view', { fullRoot: true })}</div>
        <span class="fnav-stats mono" id="fnav-view-stats">${data ? `${isRoot ? 'raiz · ' : `${escapeHtml(here)} · `}${fnavPlural(entries.length, 'pasta', 'pastas')}${groups ? ` · ${fnavPlural(groups, 'grupo', 'grupos')}` : ''} · ${harness} com harness` : ''}</span>
        <label class="fnav-filter">
          ${icon('search', 14)}
          <input type="search" id="fnav-view-filter" data-fnav-filter="view" placeholder="Filtrar" aria-label="Filtrar pastas desta pasta" autocomplete="off" value="${escapeHtml(store.query || '')}" />
        </label>
      </div>

      <div id="fnav-view-body">${renderFnavGrid(state, ui)}</div>

      <p class="fnav-hint">${icon('layers', 15)}<span>Pastas-grupo (como EDA2) abrem por dentro ao clicar. Projetos com git ou harness abrem direto no Quadro. Subir leva à pasta de cima, até ${escapeHtml(data?.root || 'a raiz')}.</span></p>
    </div>
  `;
}


export function renderNewWorkspaceModal(state) {
  const baseDir = String(state.workspacesDir || 'C:\\Estudos').replace(/[\\/]+$/, '');
  const sep = baseDir.includes('/') && !baseDir.includes('\\') ? '/' : '\\';

  return `
    <form class="modal ws-new-modal" id="form-new-workspace" novalidate>
      <div class="modal-header">
        <h2 class="modal-title">${icon('folder', 18)} Novo projeto</h2>
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="field-label" for="ws-new-name">Nome do projeto / pasta</label>
          <input
            id="ws-new-name"
            name="name"
            type="text"
            class="input"
            placeholder="ex.: meu-servico-api"
            required
            autocomplete="off"
            spellcheck="false"
            data-autofocus="true"
            data-ws-new-name="true"
            data-base-dir="${escapeHtml(baseDir)}"
            data-path-sep="${escapeHtml(sep)}"
          />
          <div class="ws-path-preview mono" id="ws-new-path-preview" aria-live="polite">
            <span class="ws-path-preview-label">Caminho:</span>
            <span class="ws-path-preview-value">${escapeHtml(baseDir)}${escapeHtml(sep)}<span class="ws-path-preview-placeholder">&lt;nome&gt;</span></span>
          </div>
        </div>

        <fieldset class="ws-options-fieldset">
          <legend class="field-label">Configuração inicial</legend>

          <label class="ws-check-row">
            <input type="checkbox" name="initGit" checked />
            <span class="ws-check-content">
              <span class="ws-check-title">Inicializar Git (<code class="mono">git init</code>)</span>
              <span class="ws-check-desc">Cria o repositório Git local na pasta do projeto.</span>
            </span>
          </label>

          <label class="ws-check-row">
            <input type="checkbox" name="installHarness" checked />
            <span class="ws-check-content">
              <span class="ws-check-title">Configurar <code class="mono">italac-harness</code> neste projeto</span>
              <span class="ws-check-desc">Instala regras, agentes, scripts de validação e adaptadores Multi-AI.</span>
            </span>
          </label>

          <label class="ws-check-row">
            <input type="checkbox" name="installDataPack" />
            <span class="ws-check-content">
              <span class="ws-check-title">Incluir Pack <code class="mono">data</code> (Ciência de Dados, Segurança Bancária &amp; Power BI)</span>
              <span class="ws-check-desc">Adiciona 13 skills (LGPD/LC 105, pandas, sklearn, GBDT, A/B, séries temporais, SQL, FastAPI e Power BI).</span>
            </span>
          </label>

          <label class="ws-check-row">
            <input type="checkbox" name="applyDataMcpPreset" />
            <span class="ws-check-content">
              <span class="ws-check-title">Ativar Preset MCP <code class="mono">Ciência de Dados &amp; BI</code></span>
              <span class="ws-check-desc">Configura <code class="mono">.mcp.json</code> sem segredos (Power BI Modeling, Microsoft Learn, SQL Read-Only, DuckDB, Context7).</span>
            </span>
          </label>

          <label class="ws-check-row">
            <input type="checkbox" name="openAfterCreate" checked />
            <span class="ws-check-content">
              <span class="ws-check-title">Abrir projeto ao criar</span>
              <span class="ws-check-desc">Alterna o painel imediatamente para o novo ambiente.</span>
            </span>
          </label>
        </fieldset>

        <div class="ws-modal-error" id="ws-new-error" role="alert" hidden></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-action="close-modal" id="btn-cancel-new-workspace">Cancelar</button>
        <button type="submit" class="btn btn-primary" id="btn-submit-new-workspace">
          ${icon('plus', 14)}
          <span>Criar projeto</span>
        </button>
      </div>
    </form>
  `;
}

export function renderMcpView(state, ui) {
  const mcp = state.mcp || { presets: [], servers: [], customServers: [], summary: { enabledCount: 0, totalCatalog: 0 } };
  const packs = state.packs || { packs: [], summary: { total: 0, installedCount: 0 } };
  const wsName = state.workspace?.name || 'projeto ativo';
  const sum = mcp.summary || {};
  const psum = packs.summary || {};
  const categories = [...new Set((mcp.servers || []).map((s) => s.category || 'Outros'))];

  const statusDot = {
    ready: { cls: 'is-ready', label: 'Pronto' },
    missing_env: { cls: 'is-warn', label: 'Falta variável' },
    missing_binary: { cls: 'is-warn', label: 'Sem binário' },
    secret_warning: { cls: 'is-fail', label: 'Segredo literal' },
    available: { cls: '', label: 'Disponível' },
  };

  const tile = ({ kind, id, name, meta, state: st, mono = false }) => `
    <button type="button" class="mcp-tile ${st?.cls || ''}" data-action="open-mcp-detail" data-mcp-kind="${kind}" data-mcp-id="${escapeHtml(id)}">
      <span class="mcp-tile-dot" aria-hidden="true"></span>
      <span class="mcp-tile-text">
        <span class="mcp-tile-name ${mono ? 'mono' : ''}">${escapeHtml(name)}</span>
        <span class="mcp-tile-meta">${escapeHtml(meta)}</span>
      </span>
      <span class="mcp-tile-chevron">${icon('chevron-right', 14)}</span>
    </button>`;

  return `
    <div class="mcp-stack">
      <div class="mcp-header">
        <div>
          <h2 class="view-title">MCPs &amp; Skill Packs</h2>
          <p class="panel-subtitle">
            <strong class="mono">${escapeHtml(wsName)}</strong> ·
            <span class="mono tabular">${sum.enabledCount ?? 0}</span> de <span class="mono tabular">${sum.totalCatalog ?? (mcp.servers || []).length}</span> MCPs ativos ·
            <span class="mono tabular">${psum.installedCount ?? 0}</span> de <span class="mono tabular">${psum.total ?? 0}</span> packs instalados
          </p>
        </div>
        <span class="badge badge-pass" title="O Hub grava apenas placeholders \${VAR} em .mcp.json">${icon('lock', 12)} Zero segredos em .mcp.json</span>
      </div>

      <section class="mcp-section">
        <div class="mcp-section-head"><h3>${icon('layers', 15)} Skill Packs</h3></div>
        <div class="mcp-tiles">
          ${(packs.packs || []).map((p) => tile({
            kind: 'pack', id: p.id, name: p.id, mono: true,
            meta: p.installed ? `Instalado · ${p.installedSkillCount}/${p.totalSkills} skills` : `${p.totalSkills} skills`,
            state: p.installed ? { cls: 'is-ready' } : null,
          })).join('') || '<p class="mcp-empty">Nenhum pack opcional encontrado em optional/packs/.</p>'}
        </div>
      </section>

      <section class="mcp-section">
        <div class="mcp-section-head"><h3>${icon('sliders', 15)} Presets</h3></div>
        <div class="mcp-tiles">
          ${(mcp.presets || []).map((pr) => tile({
            kind: 'preset', id: pr.id, name: pr.name,
            meta: `${(pr.servers || []).length} MCPs`,
          })).join('')}
        </div>
      </section>

      <section class="mcp-section">
        <div class="mcp-section-head"><h3>${icon('cpu', 15)} Servidores MCP</h3></div>
        ${categories.map((cat) => {
          const list = (mcp.servers || []).filter((s) => (s.category || 'Outros') === cat);
          return `
            <div class="mcp-cat-group">
              <h4 class="mcp-cat-title">${escapeHtml(cat)} <span class="mcp-cat-count tabular">${list.length}</span></h4>
              <div class="mcp-tiles">
                ${list.map((s) => {
                  const st = statusDot[s.status] || statusDot.available;
                  return tile({ kind: 'server', id: s.id, name: s.name, meta: s.enabled ? st.label : 'Desativado', state: st });
                }).join('')}
              </div>
            </div>`;
        }).join('')}
      </section>

      ${(mcp.customServers || []).length > 0 ? `
        <section class="mcp-section">
          <div class="mcp-section-head"><h3>${icon('folder', 15)} Customizados em .mcp.json</h3></div>
          <div class="mcp-tiles">
            ${mcp.customServers.map((c) => tile({
              kind: 'custom', id: c.id, name: c.id, mono: true,
              meta: c.secretWarningFields?.length ? 'Segredo literal!' : 'Customizado',
              state: { cls: c.secretWarningFields?.length ? 'is-fail' : 'is-ready' },
            })).join('')}
          </div>
        </section>
      ` : ''}
    </div>
  `;
}

export function renderMcpDetailModal(kind, id, state, ui, nav = null) {
  const mcp = state.mcp || { presets: [], servers: [], customServers: [] };
  const packs = state.packs || { packs: [] };
  const busyId = ui.mcpBusyId || null;
  const dis = (key) => (busyId === key || ui.disconnected ? 'disabled' : '');

  const head = (icn, title, badges, sub) => `
    <div class="modal-header">
      <div class="modal-heading">
        ${modalBackLink(nav)}
        <div class="mcp-modal-badges">${badges}</div>
        <h2 class="modal-title">${icon(icn, 18)} ${title}</h2>
        ${sub ? `<p class="mcp-modal-sub mono">${sub}</p>` : ''}
      </div>
      <div class="modal-header-end">
        ${modalNavTools(nav)}
        <button type="button" class="btn btn-ghost btn-icon" data-action="close-modal" aria-label="Fechar">${icon('x', 16)}</button>
      </div>
    </div>`;

  const section = (title, body) => `
    <section class="mcp-modal-section">
      <h3 class="mcp-modal-h">${title}</h3>
      ${body}
    </section>`;

  const kv = (rows) => `
    <dl class="mcp-kv">
      ${rows.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}
    </dl>`;

  /* ---------------- Pack ---------------- */
  if (kind === 'pack') {
    const p = (packs.packs || []).find((x) => x.id === id);
    if (!p) return '';
    return `
      <div class="modal modal-wide" role="dialog" aria-label="Pack ${escapeHtml(p.id)}">
        ${head('layers', `<span class="mono">${escapeHtml(p.id)}</span>`,
          `<span class="badge ${p.installed ? 'badge-pass' : 'badge-neutral'}">${p.installed ? 'Instalado' : 'Não instalado'}</span><span class="badge badge-neutral">${p.totalSkills} skills</span>`)}
        <div class="modal-body">
          ${section('O que é', `<p class="mcp-modal-text">${escapeHtml(p.description)}</p>`)}
          ${section(`O que traz (${p.totalSkills} skills)`, `<div class="mcp-skill-chips">${(p.skills || []).map((s) => `<span class="mcp-chip mono">${escapeHtml(s)}</span>`).join('')}</div>`)}
          ${section('Como funciona', `
            <ul class="mcp-steps">
              <li>Instalar copia as skills para <code class="mono">.claude/skills/</code> <strong>deste projeto</strong> e registra <code class="mono">.claude/packs/${escapeHtml(p.id)}.json</code>.</li>
              <li>Os outros projetos não são afetados — o pack é opcional para não inflar o contexto.</li>
              <li>Remover apaga só as skills deste pack (mantém as que outro pack instalado ainda usa).</li>
              ${p.installed ? `<li>Estado atual: <strong>${p.installedSkillCount}/${p.totalSkills}</strong> skills presentes${p.upToDate ? '' : ' — reinstale para completar'}.</li>` : ''}
            </ul>`)}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
          <button type="button" class="btn ${p.installed ? 'btn-secondary' : 'btn-primary'}" data-action="toggle-pack" data-pack-id="${escapeHtml(p.id)}" data-pack-enabled="${p.installed ? 'false' : 'true'}" data-write-control="true" ${dis(`pack:${p.id}`)}>
            ${busyId === `pack:${p.id}` ? 'Aplicando…' : p.installed ? 'Remover pack' : 'Instalar pack'}
          </button>
        </div>
      </div>`;
  }

  /* ---------------- Preset ---------------- */
  if (kind === 'preset') {
    const pr = (mcp.presets || []).find((x) => x.id === id);
    if (!pr) return '';
    const members = (pr.servers || []).map((sid) => (mcp.servers || []).find((s) => s.id === sid) || { id: sid, name: sid, enabled: false });
    const rec = pr.recommendedPack ? (packs.packs || []).find((x) => x.id === pr.recommendedPack) : null;
    return `
      <div class="modal modal-wide" role="dialog" aria-label="Preset ${escapeHtml(pr.name)}">
        ${head('sliders', escapeHtml(pr.name), `<span class="badge badge-neutral">Preset</span><span class="badge badge-neutral">${members.length} MCPs</span>`)}
        <div class="modal-body">
          ${section('O que é', `<p class="mcp-modal-text">${escapeHtml(pr.description)}</p>`)}
          ${section('Servidores incluídos', `
            <ul class="mcp-members">
              ${members.map((m) => `
                <li>
                  <button type="button" class="mcp-member" data-action="open-mcp-detail" data-mcp-kind="server" data-mcp-id="${escapeHtml(m.id)}" data-modal-link="true">
                    <span class="mcp-member-name">${escapeHtml(m.name)}</span>
                    <span class="badge ${m.enabled ? 'badge-pass' : 'badge-neutral'}">${m.enabled ? 'Ativo' : 'Desativado'}</span>
                  </button>
                </li>`).join('')}
            </ul>`)}
          ${rec ? section('Pack recomendado', `<p class="mcp-modal-text">Este preset combina com o pack <code class="mono">${escapeHtml(rec.id)}</code> (${rec.installed ? 'já instalado' : 'ainda não instalado'}); ele é instalado junto ao aplicar.</p>`) : ''}
          ${section('Como funciona', `<p class="mcp-modal-text">Aplicar grava os servidores acima em <code class="mono">.mcp.json</code> e <code class="mono">.cursor/mcp.json</code> usando apenas placeholders <code class="mono">\${VAR}</code>. Variáveis de ambiente continuam por sua conta — abra cada servidor para ver quais.</p>`)}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
          <button type="button" class="btn btn-primary" data-action="apply-mcp-preset" data-preset-id="${escapeHtml(pr.id)}" data-with-pack="${pr.recommendedPack ? 'true' : 'false'}" data-write-control="true" ${dis(`preset:${pr.id}`)}>
            ${busyId === `preset:${pr.id}` ? 'Aplicando…' : 'Aplicar preset'}
          </button>
        </div>
      </div>`;
  }

  /* ---------------- Custom server ---------------- */
  if (kind === 'custom') {
    const c = (mcp.customServers || []).find((x) => x.id === id);
    if (!c) return '';
    const warn = c.secretWarningFields?.length > 0;
    return `
      <div class="modal modal-wide" role="dialog" aria-label="Servidor ${escapeHtml(c.id)}">
        ${head('folder', `<span class="mono">${escapeHtml(c.id)}</span>`, `<span class="badge ${warn ? 'badge-danger' : 'badge-pass'}">${warn ? 'Segredo literal!' : 'Customizado'}</span>`)}
        <div class="modal-body">
          ${section('O que é', `<p class="mcp-modal-text">Servidor presente em <code class="mono">.mcp.json</code> que não faz parte do catálogo do Hub. O Hub não o altera.</p>`)}
          ${section('Configuração', kv([['Comando / URL', `<code class="mono">${escapeHtml(c.configPreview?.command || c.configPreview?.url || c.configPreview?.type || 'configuração local')}</code>`]]))}
          ${warn ? section('Atenção', `<div class="mcp-sec-note">${icon('alert-triangle', 13)}<span>Há valores literais em: <code class="mono">${escapeHtml(c.secretWarningFields.join(', '))}</code>. Substitua por placeholders <code class="mono">\${VAR}</code> e defina a variável no terminal.</span></div>`) : ''}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
        </div>
      </div>`;
  }

  /* ---------------- Catalog server ---------------- */
  const s = (mcp.servers || []).find((x) => x.id === id);
  if (!s) return '';
  const statusBadge = {
    ready: ['badge-pass', 'Pronto'],
    missing_env: ['badge-warn', 'Falta variável'],
    missing_binary: ['badge-warn', 'Sem binário'],
    secret_warning: ['badge-danger', 'Segredo literal!'],
    available: ['badge-neutral', 'Desativado'],
  }[s.status] || ['badge-neutral', 'Desativado'];
  const envs = s.requiredEnv || [];
  const envSnippet = envs.map((e) => `$env:${e.name}="..."`).join('\n');

  return `
    <div class="modal modal-wide" role="dialog" aria-label="MCP ${escapeHtml(s.name)}">
      ${head('cpu', escapeHtml(s.name),
        `<span class="badge ${statusBadge[0]}">${statusBadge[1]}</span>${s.readOnlyDefault ? '<span class="badge badge-neutral">read-only</span>' : ''}<span class="badge badge-neutral">${escapeHtml(s.category || 'Outros')}</span>`,
        escapeHtml(s.id))}
      <div class="modal-body">
        ${section('O que é', `<p class="mcp-modal-text">${escapeHtml(s.description)}</p>`)}
        ${s.securityNote ? section('Cuidados', `<div class="mcp-sec-note">${icon('alert-triangle', 13)}<span>${escapeHtml(s.securityNote)}</span></div>`) : ''}
        ${section('Como é configurado', kv([
          ['Transporte', `<span class="mono">${escapeHtml(s.transport)}</span>`],
          s.launch ? ['Comando', `<code class="mono">${escapeHtml(s.launch)}</code>`] : null,
          s.binary ? ['Requer', `<span class="mono">${escapeHtml(s.binary)}</span> <span class="badge ${s.binaryAvailable === false ? 'badge-warn' : 'badge-neutral'}">${s.binaryAvailable === false ? 'não encontrado no PATH' : s.binaryAvailable === true ? 'no PATH' : 'não verificado'}</span>` ] : null,
          s.pairsWithSkill ? ['Skill pareada', `<span class="mono">${escapeHtml(s.pairsWithSkill)}</span>`] : null,
          ['Sincroniza em', `<span class="mono">.mcp.json</span> · <span class="mono">.cursor/mcp.json</span>`],
        ]))}
        ${section('O que fazer por conta própria', envs.length === 0
          ? `<p class="mcp-modal-text">Nada — este servidor não exige variáveis de ambiente.</p>`
          : `<p class="mcp-modal-text">Defina no terminal antes de usar. Nunca coloque valores no <code class="mono">.mcp.json</code>.</p>
             <ul class="mcp-envs">
               ${envs.map((e) => `<li><code class="mono">${escapeHtml(e.name)}</code> <span class="badge ${e.present ? 'badge-pass' : 'badge-warn'}">${e.present ? 'definida' : 'faltando'}</span></li>`).join('')}
             </ul>
             <div class="mcp-snippet">
               <pre class="mono">${escapeHtml(envSnippet)}</pre>
               <button type="button" class="btn btn-ghost btn-sm" data-action="copy-text" data-copy="${escapeHtml(envSnippet)}">${icon('copy', 13)} Copiar</button>
             </div>`)}
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
        <button type="button" class="btn ${s.enabled ? 'btn-secondary' : 'btn-primary'}" data-action="toggle-mcp" data-mcp-id="${escapeHtml(s.id)}" data-mcp-enabled="${s.enabled ? 'false' : 'true'}" data-write-control="true" ${dis(`mcp:${s.id}`)}>
          ${busyId === `mcp:${s.id}` ? 'Salvando…' : s.enabled ? 'Desativar' : 'Ativar'}
        </button>
      </div>
    </div>`;
}
