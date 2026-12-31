/**
 * Harness Hub — Application Controller & State Store
 * Vanilla ES Module — Zero dependencies.
 */

import { api, ApiError, HubEventStream } from './api.js';
import { createReloadGuard, draftKey, fieldIsDirty, gateOutcome, hasDirtyDrafts, parseLogLine, runOutcome } from './session.js';
import { readIssueModel, buildIssueMarkdown, computeDoR, toCreatePayload, ISSUE_TYPES } from './issue-template.js';
const ISSUE_TYPES_DEFAULTS = Object.fromEntries(Object.entries(ISSUE_TYPES).map(([k, t]) => [k, t.defaults]));
import {
  escapeHtml,
  icon,
  isTerminalStatus,
  isBlockedStatus,
  boardFamilies,
  isTransitionAllowed,
  formatElapsed,
  getTodayIso,
  toIsoDate,
  renderLoading,
  renderMissionControl,
  renderKanban,
  githubCount,
  githubState,
  renderGithubInbox,
  renderGithubPreviewModal,
  renderQueueView,
  renderScheduleView,
  renderAgentsView,
  renderAdaptersModal,
  renderMcpView,
  renderMcpDetailModal,
  renderCalendarView,
  renderCalendarEventModal,
  renderFnavDropdownList,
  renderFnavPathbar,
  renderFnavGrid,
  renderPreviewModal,
  renderNtAcRow,
  renderDorBox,
  renderPublishConfirm,
  renderReconcileModal,
  renderWorkspacesView,
  renderNewWorkspaceModal,
  renderExecConsole,
  renderTaskDrawer,
  renderNewTaskModal,
  renderLevelCModal,
  renderBlockModal,
  renderScheduleModal,
  renderAssignAndRunModal,
  renderConflictModal,
  renderAgentDrawer,
  renderCardContextMenu,
  writeBlock,
  renderCommandPalette,
} from './components.js';
import { renderRodando, runningCount, trackingWarning, watchStopped } from './trama/rodando.js';
import { agentAddress, agentInAddress, renderJanelaAgente } from './trama/janela-agente.js';
import { lembrar } from './trama/trabalho.js';
import { groupBoard, renderConfirmaComecar, renderConfirmaGravar, renderFamilyWindow, situacaoNoQuadro, withFamilyStatus } from './trama/familia.js';

const VIEW_TITLES = {
  mission: 'Visão geral',
  kanban: 'Quadro',
  live: 'Execuções',
  github: 'GitHub Inbox',
  queue: 'Fila de demanda',
  schedule: 'Agenda',
  agents: 'Agentes',
  mcp: 'MCPs & Packs',
  workspaces: 'Projetos',
  calendar: 'Calendário & Rotina',
};

const state = {
  ok: true,
  watching: true,
  repoRoot: 'workflow',
  workspace: null,
  workspaces: [],
  workspacesDir: '',
  config: { autoRunOnInProgress: true, maxConcurrentRuns: 2, defaultEngine: 'mock' },
  tasks: [],
  queue: { eligible: [], ineligible: [] },
  roster: [],
  gates: [],
  incidents: { open: [], fixedCount: 0 },
  adapters: { inParityCount: 0, total: 4, platforms: [] },
  mcp: { presets: [], servers: [], customServers: [], summary: { enabledCount: 0, totalCatalog: 0, readyCount: 0, warningCount: 0 } },
  packs: { packs: [], summary: { total: 0, installedCount: 0 } },
  activeRuns: [],
  activity: [],
};

const ui = {
  view: 'mission',
  theme: loadPref('harness-hub-theme', 'dark'),
  sidebarCollapsed: loadPref('harness-hub-sidebar-collapsed', 'false') === 'true',
  kanbanMode: loadPref('harness-hub-kanban-mode-v2', 'pipeline'),
  accordions: loadJsonPref('harness-hub-accordions', {}),
  kanbanFilters: { quick: 'all', origin: '', agent: '', priority: '', tier: '', engine: '' },
  projectScope: 'active', // active | all
  looseSubtasks: loadJsonPref('harness-hub-subtarefas-soltas', {}), // by project: subtasks as cards of their own on the board
  familyId: null, // the main card whose window is open
  allProjects: null,
  improvements: null,
  live: { data: null, loadedAt: null, error: null, stopped: null }, // who runs now in every project
  liveKnown: loadJsonPref('harness-hub-live-known', {}), // number and cards of each agent, kept between answers and reloads
  liveSeen: loadJsonPref('harness-hub-live-seen', []), // questions the person took out of "Espera você"
  liveOpen: {}, // lists of "Execuções" shown whole
  agentRef: null, // the agent whose window is open
  quickCreateLane: null,
  showClosed: false,
  queueAgentFilter: '',
  queueTypeFilter: 'all',
  scheduleWeekOffset: 0,
  scheduleSearch: '',
  calendar: {
    loading: false,
    loaded: false,
    error: null,
    events: [],
    summary: { total: 0, upcomingDeadlines: 0, todayCount: 0, studyHoursWeek: 0 },
    isGitignored: true,
    viewMode: loadPref('harness-hub-calendar-mode', 'month'),
    workspace: 'all',
    month: getTodayIso().slice(0, 7),
    selectedDate: getTodayIso(),
  },
  github: { loading: false, mode: null, issues: [], error: null, hint: '', loaded: false },
  ghFilterSearch: '',
  ghFilterKind: 'all',
  ghFilterRepo: 'all',
  ghSelectedKey: null,
  activeTaskId: null,
  activeAgentName: null,
  githubDrawerOpen: false,
  consoleMode: 'collapsed', // collapsed | expanded | maximized
  activeConsoleRunId: null,
  consoleSearch: '',
  consoleLevel: 'all',
  consoleAutoFollow: true,
  runs: {}, // runId -> { runId, taskId, agent, engine, status, step, startedAt, durationMs, logs: [] }
  disconnected: false,
  runningGate: false,
  syncingAdapters: false,
  workspacesFilter: 'all',
  workspacesSearch: '',
  workspacesLoading: false,
  workspacesError: null,
  switchingWorkspaceId: null,
  wsDropdownOpen: false,
  wsDropdownQuery: '',
  nav: { dd: newNavStore(), view: newNavStore() },
  reconcile: { data: null, selected: new Set(), undo: null, busy: false },
  paletteOpen: false,
  paletteQuery: '',
  paletteIndex: 0,
  pendingLevelC: null,
  dragContext: null, // { kind: 'task'|'github'|'schedule', id, key }
  lastFocusedEl: null,
  drafts: {}, // text typed in a card and not saved yet, by draftKey(); a redraw or a reload shows it again
  modalUnsaved: false, // the open modal was filled from something typed before (its fields look untouched)
};

const sse = new HubEventStream('/api/events');
let refreshTimer = null;

function loadPref(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // ignore
  }
}

function loadJsonPref(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonPref(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function setAccordionState(id, isOpen) {
  if (!id) return;
  if (!ui.accordions || typeof ui.accordions !== 'object') {
    ui.accordions = {};
  }
  ui.accordions[id] = Boolean(isOpen);
  saveJsonPref('harness-hub-accordions', ui.accordions);
}

function toggleAccordion(id, currentOpen) {
  if (!id) return;
  setAccordionState(id, !currentOpen);
  renderView();
  // Preserve keyboard focus on the toggled button after re-render
  const nextBtn = el.main.querySelector(`[data-action="toggle-accordion"][data-accordion-id="${CSS.escape(id)}"]`);
  if (nextBtn && typeof nextBtn.focus === 'function') {
    nextBtn.focus({ preventScroll: true });
  }
}

/* ==========================================================================
   DOM References
   ========================================================================== */

const el = {
  sidebar: document.getElementById('sidebar'),
  sidebarOverlay: document.getElementById('sidebar-overlay'),
  sidebarCollapseBtn: document.getElementById('btn-sidebar-collapse'),
  mobileMenuBtn: document.getElementById('btn-mobile-menu'),
  topbarTitle: document.getElementById('topbar-title'),
  topbarRepo: document.getElementById('topbar-repo'),
  ssePill: document.getElementById('sse-pill'),
  sseLabel: document.getElementById('sse-label'),
  disconnectedBanner: document.getElementById('disconnected-banner'),
  disconnectedBannerMsg: document.getElementById('disconnected-banner-msg'),
  boardProblemBanner: document.getElementById('board-problem-banner'),
  boardProblemMsg: document.getElementById('board-problem-msg'),
  trackingBanner: document.getElementById('tracking-banner'),
  liveBtn: document.getElementById('btn-live'),
  liveCount: document.getElementById('live-count'),
  navBadgeLive: document.getElementById('nav-badge-live'),
  main: document.getElementById('main-content'),
  console: document.getElementById('exec-console'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  taskDrawer: document.getElementById('task-drawer'),
  githubDrawer: document.getElementById('github-drawer'),
  agentDrawer: document.getElementById('agent-drawer'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalRoot: document.getElementById('modal-root'),
  paletteBackdrop: document.getElementById('palette-backdrop'),
  palette: document.getElementById('command-palette'),
  contextMenu: document.getElementById('context-menu'),
  toasts: document.getElementById('toast-container'),
  themeIconSlot: document.getElementById('theme-icon-slot'),
  sidebarAutoRun: document.getElementById('sidebar-autorun-switch'),
  sidebarGateHealth: document.getElementById('sidebar-gate-health'),
  topbarGhCount: document.getElementById('topbar-gh-count'),
  navBadgeKanban: document.getElementById('nav-badge-kanban'),
  navBadgeGithub: document.getElementById('nav-badge-github'),
  navBadgeQueue: document.getElementById('nav-badge-queue'),
  navBadgeSchedule: document.getElementById('nav-badge-schedule'),
  navBadgeAgents: document.getElementById('nav-badge-agents'),
  multiAiPill: document.getElementById('btn-multiai'),
  multiAiCount: document.getElementById('multiai-count'),
  navBadgeMcp: document.getElementById('nav-badge-mcp'),
  navBadgeWorkspaces: document.getElementById('nav-badge-workspaces'),
  navBadgeCalendar: document.getElementById('nav-badge-calendar'),
  wsSwitcher: document.getElementById('ws-switcher'),
  wsSwitcherBtn: document.getElementById('ws-switcher-btn'),
  wsSwitcherName: document.getElementById('ws-switcher-name'),
  wsSwitcherBranch: document.getElementById('ws-switcher-branch'),
  wsSwitcherDropdown: document.getElementById('ws-switcher-dropdown'),
  wsSwitcherSearch: document.getElementById('ws-switcher-search'),
  wsSwitcherList: document.getElementById('ws-switcher-list'),
  wsSwitcherPath: document.getElementById('ws-switcher-path'),
};

/* ==========================================================================
   Toasts
   ========================================================================== */

function showToast(title, message = '', { type = 'info', persistent = false } = {}) {
  const toast = document.createElement('div');
  toast.className = `toast is-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `
    <div class="toast-body">
      <div class="toast-title">${escapeHtml(title)}</div>
      ${message ? `<div class="toast-msg">${escapeHtml(message)}</div>` : ''}
    </div>
    <button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Fechar aviso">${icon('x', 14)}</button>
  `;
  const closeBtn = toast.querySelector('button');
  const remove = () => toast.remove();
  closeBtn.addEventListener('click', remove);

  // Max 3 stacked toasts
  while (el.toasts.children.length >= 3) {
    el.toasts.firstElementChild.remove();
  }
  el.toasts.appendChild(toast);

  if (!persistent) {
    setTimeout(remove, 5000);
  }
}

/* ==========================================================================
   Theme & Shell Updates
   ========================================================================== */

function applyTheme(theme) {
  ui.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', ui.theme);
  savePref('harness-hub-theme', ui.theme);
  if (el.themeIconSlot) {
    el.themeIconSlot.innerHTML = icon(ui.theme === 'dark' ? 'sun' : 'moon', 16);
  }
}

function applySidebarState() {
  el.sidebar.classList.toggle('is-collapsed', ui.sidebarCollapsed);
  savePref('harness-hub-sidebar-collapsed', ui.sidebarCollapsed);
}

function setMobileSidebar(open) {
  el.sidebar.classList.toggle('is-mobile-open', open);
  el.sidebarOverlay.hidden = !open;
}

function updateChrome() {
  // Active nav button
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    const active = btn.getAttribute('data-nav') === ui.view;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  el.topbarTitle.textContent = VIEW_TITLES[ui.view] || 'italac-harness';
  const activeWs = state.workspace || null;
  const repoName =
    activeWs?.name ||
    String(state.repoRoot || 'workflow').split(/[\\/]/).filter(Boolean).pop() ||
    'workflow';
  const branchName = activeWs?.isGit ? activeWs.gitBranch || 'HEAD' : '';
  el.topbarRepo.textContent = branchName ? `${repoName} · ${branchName}` : repoName;
  el.topbarRepo.title = activeWs?.path
    ? `${activeWs.path}${branchName ? ` (${branchName})` : ''} — Clique para gerenciar projetos`
    : 'Ver e trocar projeto ativo';

  // Sidebar Workspace Switcher
  if (el.wsSwitcherName) el.wsSwitcherName.textContent = repoName;
  if (el.wsSwitcherBranch) {
    el.wsSwitcherBranch.textContent = branchName || (activeWs ? 'local' : 'main');
  }
  if (el.navBadgeWorkspaces) {
    const wsList = Array.isArray(state.workspaces) ? state.workspaces : [];
    const hasActiveInList = activeWs?.id ? wsList.some((w) => w.id === activeWs.id) : true;
    const wsTotal = wsList.length + (activeWs?.id && !hasActiveInList ? 1 : 0);
    el.navBadgeWorkspaces.textContent = String(wsTotal);
  }
  if (ui.wsDropdownOpen) renderNavDropdown();

  // Sidebar badges
  const families = boardFamilies(state.families, ui, state.workspace?.id);
  const onBoard = withFamilyStatus(state.tasks || [], families).filter((t) => !t.meta?.archived);
  const nonTerminal = groupBoard(state.tasks || [], onBoard, families).filter((t) => !isTerminalStatus(t.status)).length;
  el.navBadgeKanban.textContent = String(nonTerminal);
  el.navBadgeQueue.textContent = String((state.queue?.eligible || []).length);

  const todayIso = getTodayIso();
  const todayScheduled = (state.tasks || []).filter((t) => t.meta?.schedule?.day === todayIso && !isTerminalStatus(t.status)).length;
  el.navBadgeSchedule.textContent = String(todayScheduled);

  const openInc = (state.incidents?.open || []).length;
  el.navBadgeAgents.textContent = String(openInc);
  el.navBadgeAgents.className = `nav-badge mono ${openInc > 0 ? 'is-danger' : ''}`;

  const inParity = state.adapters?.inParityCount ?? 0;
  const totalAdapters = state.adapters?.total ?? 4;
  el.multiAiCount.textContent = `${inParity}/${totalAdapters}`;
  el.multiAiPill.className = `multiai-pill ${inParity === totalAdapters ? 'is-pass' : 'is-warn'}`;

  if (el.navBadgeMcp) {
    const enabledMcps = state.mcp?.summary?.enabledCount ?? 0;
    const warnMcps = state.mcp?.summary?.warningCount ?? 0;
    el.navBadgeMcp.textContent = String(enabledMcps);
    el.navBadgeMcp.className = `nav-badge mono ${warnMcps > 0 ? 'is-warn' : enabledMcps > 0 ? 'is-pass' : ''}`;
  }

  const ghLen = githubCount(ui.github);
  el.navBadgeGithub.textContent = ghLen;
  el.topbarGhCount.textContent = ghLen;

  if (el.navBadgeCalendar) {
    const calToday = ui.calendar.loaded
      ? String(ui.calendar.summary?.todayCount ?? 0)
      : '0';
    el.navBadgeCalendar.textContent = calToday;
  }

  // Auto-run switch
  const autoRun = Boolean(state.config?.autoRunOnInProgress);
  el.sidebarAutoRun.classList.toggle('is-checked', autoRun);
  el.sidebarAutoRun.setAttribute('aria-checked', String(autoRun));

  // Gate health pill
  const gates = state.gates || [];
  const anyFail = gates.some((g) => g.status === 'fail');
  const allPass = gates.length > 0 && gates.every((g) => g.status === 'pass');
  el.sidebarGateHealth.className = `gate-health-pill ${anyFail ? 'is-fail' : allPass ? 'is-pass' : ''}`;
  const labelEl = el.sidebarGateHealth.querySelector('.gate-health-label');
  if (labelEl) {
    labelEl.textContent = anyFail ? 'Gates: FAIL' : allPass ? 'Gates: PASS' : 'Gates: aguardando';
  }

  el.boardProblemBanner.hidden = !state.boardProblem;
  el.boardProblemMsg.textContent = state.boardProblem || '';
  updateLiveChrome();

  // Write controls when disconnected
  document.querySelectorAll('[data-write-control="true"]').forEach((ctrl) => {
    ctrl.disabled = ui.disconnected || Boolean(state.boardProblem);
  });
  const newTask = document.getElementById('btn-new-task');
  if (newTask) newTask.title = writeBlock(state, ui);
}

/** New task by the N key or the palette: with the hub unable to save, says why instead of opening a form that cannot be sent. */
function openNewTask() {
  const reason = writeBlock(state, ui);
  if (reason) showToast('Nova tarefa desligada', reason, { type: 'error' });
  else openModal(renderNewTaskModal(state));
}

function updateSseStatus(status, customMsg = '') {
  el.ssePill.className = `sse-pill is-${status}`;
  if (status === 'connected') {
    el.sseLabel.textContent = 'Conectado (SSE)';
    ui.disconnected = false;
    el.disconnectedBanner.hidden = true;
  } else if (status === 'reconnecting') {
    el.sseLabel.textContent = 'Reconectando…';
  } else {
    el.sseLabel.textContent = 'Desconectado';
    ui.disconnected = true;
    if (customMsg) el.disconnectedBannerMsg.textContent = customMsg;
    el.disconnectedBanner.hidden = false;
  }
  updateChrome();
}

/* ==========================================================================
   Rendering
   ========================================================================== */

function renderView() {
  updateChrome();
  // Zeros before the first answer would read as "this project is empty".
  if (!ui.stateLoaded && ['mission', 'kanban', 'queue', 'schedule', 'agents'].includes(ui.view)) {
    el.main.innerHTML = renderLoading();
    return;
  }
  switch (ui.view) {
    case 'mission':
      el.main.innerHTML = renderMissionControl(state, ui);
      break;
    case 'kanban':
      el.main.innerHTML = renderKanban(state, ui);
      break;
    case 'live':
      drawLive();
      drawAgentWork();
      break;
    case 'github':
      el.main.innerHTML = renderGithubInbox(state, ui, { isDrawer: false });
      break;
    case 'queue':
      el.main.innerHTML = renderQueueView(state, ui);
      break;
    case 'schedule':
      el.main.innerHTML = renderScheduleView(state, ui);
      break;
    case 'agents':
      el.main.innerHTML = renderAgentsView(state, ui);
      break;
    case 'mcp':
      el.main.innerHTML = renderMcpView(state, ui);
      break;
    case 'workspaces':
      el.main.innerHTML = renderWorkspacesView(state, ui);
      break;
    case 'calendar':
      el.main.innerHTML = renderCalendarView(state, ui);
      break;
    default:
      el.main.innerHTML = renderMissionControl(state, ui);
  }
  drawFamily(); // its window can be open over any screen

  // Autofocus quick-create input if open
  if (ui.quickCreateLane) {
    const input = el.main.querySelector('[data-quick-create-form] [data-autofocus="true"]');
    if (input) input.focus();
  }

  renderOpenDrawers();
}

/** The "N rodando" button, the menu badge and the warning, present on every screen. */
let trackingHtml = '';
function updateLiveChrome() {
  const { data, stopped } = ui.live;
  const count = ui.live.error ? null : runningCount(data); // an old number would pass for the current one
  el.liveCount.textContent = count ?? '—';
  el.navBadgeLive.textContent = count ?? '—';
  el.liveBtn.classList.toggle('t-ativo', count > 0);
  const html = trackingWarning(data, { now: Date.now(), activeProjectId: state.workspace?.id, stopped });
  if (html === trackingHtml) return; // the same text again would be read aloud again
  trackingHtml = html;
  const hadFocus = el.trackingBanner.contains(document.activeElement);
  el.trackingBanner.innerHTML = html;
  if (hadFocus) (el.trackingBanner.querySelector('button') || el.main).focus({ preventScroll: true });
}

function liveOptions() {
  return {
    now: Date.now(),
    activeProject: state.workspace,
    loadedAt: ui.live.loadedAt,
    error: ui.live.error,
    writeDisabled: ui.disconnected || Boolean(state.boardProblem),
    known: ui.liveKnown,
  };
}

/** Opens the window of an agent. It is an address too: a reload or a copied link opens the same one. */
let agentHtml = '';
let agentOpener = null;
function openAgentWork(ref) {
  agentOpener = document.activeElement?.getAttribute('data-foco') || agentOpener;
  agentHtml = renderJanelaAgente(ui.live.data, ref, liveOptions());
  openModal(agentHtml);
  ui.agentRef = ref;
  history.replaceState(null, '', agentAddress(ref));
}

/** The open window follows the list, and stays open when the agent ends: then it tells the result. */
function drawAgentWork() {
  if (!ui.agentRef) return;
  const html = renderJanelaAgente(ui.live.data, ui.agentRef, liveOptions());
  if (html === agentHtml) return;
  agentHtml = html;
  const from = el.modalRoot.contains(document.activeElement) ? document.activeElement : null;
  const key = from?.getAttribute('data-foco');
  const top = el.modalRoot.querySelector('.t-corpo')?.scrollTop ?? 0;
  const unfolded = [...el.modalRoot.querySelectorAll('details[open]')].map((d) => d.getAttribute('data-grupo'));
  el.modalRoot.innerHTML = html;
  for (const d of el.modalRoot.querySelectorAll('details')) d.open = unfolded.includes(d.getAttribute('data-grupo'));
  const body = el.modalRoot.querySelector('.t-corpo');
  body.scrollTop = top;
  if (from) ((key && el.modalRoot.querySelector(`[data-foco="${CSS.escape(key)}"]`)) || body).focus({ preventScroll: true });
}

/** Forgets the window of the agent; returns the button that opened it, which the list may have drawn again since. */
function leaveAgentWork() {
  if (!ui.agentRef) return null;
  const find = (attr, value) => value && el.main.querySelector(`[${attr}="${CSS.escape(value)}"]`);
  const opener = find('data-foco', agentOpener) || find('data-foco', `abre|${ui.agentRef}`) || find('data-linha', ui.agentRef) || el.main;
  ui.agentRef = null;
  agentOpener = null;
  history.replaceState(null, '', location.pathname + location.search);
  return opener;
}

/* The window of a main card, with its subtasks. */
let familyHtml = '';
function familyWindowHtml(id) {
  const main = (state.tasks || []).find((t) => t.id === id);
  return main && state.families?.[id] ? renderFamilyWindow(main, { tasks: state.tasks, families: state.families, now: Date.now() }) : null;
}

function openFamily(id) {
  const html = familyWindowHtml(id);
  if (!html) return openTaskDrawer(id); // it lost its last subtask: a simple card again
  if (ui.activeTaskId || ui.githubDrawerOpen || ui.activeAgentName) closeDrawers();
  familyHtml = html;
  openModal(html);
  ui.familyId = id;
}

/** The open window follows the board, keeping the focus, the scroll and the groups that were unfolded. */
function drawFamily() {
  if (!ui.familyId) return;
  const html = familyWindowHtml(ui.familyId);
  if (!html) return closeModal();
  if (html === familyHtml) return;
  familyHtml = html;
  const from = el.modalRoot.contains(document.activeElement) ? document.activeElement : null;
  const key = from?.getAttribute('data-foco');
  const top = el.modalRoot.querySelector('.t-corpo')?.scrollTop ?? 0;
  const unfolded = [...el.modalRoot.querySelectorAll('details[open]')].map((d) => d.getAttribute('data-grupo'));
  el.modalRoot.innerHTML = html;
  for (const d of el.modalRoot.querySelectorAll('details')) d.open = unfolded.includes(d.getAttribute('data-grupo'));
  const body = el.modalRoot.querySelector('.t-corpo');
  body.scrollTop = top;
  if (from) ((key && el.modalRoot.querySelector(`[data-foco="${CSS.escape(key)}"]`)) || body).focus({ preventScroll: true });
}

/** Forgets the window of the main card; returns its card on the board, which may have been drawn again since. */
function leaveFamily() {
  if (!ui.familyId) return null;
  const opener = el.main.querySelector(`[data-foco="${CSS.escape(`familia|${ui.familyId}`)}"]`);
  ui.familyId = null;
  return opener;
}

function openAgentInAddress() {
  const ref = agentInAddress(location.hash);
  if (!ref || ref === ui.agentRef) return false;
  if (!el.modalBackdrop.hidden && !dismissModal()) return false;
  closeDrawers();
  navigate('live'); // asks for fresh data: an old answer would say a new agent already left
  openAgentWork(ref);
  return true;
}
window.addEventListener('hashchange', openAgentInAddress);

/** On the board only the last step changes between two answers: the line of each card with its button, and nothing around it. */
function drawCardLines() {
  const box = document.createElement('template');
  for (const line of el.main.querySelectorAll('[data-situacao]')) {
    box.innerHTML = situacaoNoQuadro(line.getAttribute('data-situacao'), state, ui);
    const fresh = box.content.firstElementChild;
    if (!fresh || fresh.isEqualNode(line)) continue;
    const card = line.closest('article');
    const focused = line.contains(document.activeElement) ? document.activeElement.getAttribute('data-action') : null;
    line.replaceWith(fresh);
    if (focused) (fresh.querySelector(`[data-action="${focused}"]`) || card.querySelector('h3 button')).focus({ preventScroll: true });
  }
}

/** Redraws "Execuções" only when it changed, and keeps the focus and the scroll where they were. */
let liveHtml = '';
function drawLive() {
  const html = renderRodando(ui.live.data, { ...liveOptions(), tasks: state.tasks, seen: ui.liveSeen, open: ui.liveOpen });
  const shown = el.main.firstElementChild?.id === 'tela-execucoes';
  if (shown && html === liveHtml) return;
  liveHtml = html;
  const from = shown && el.main.contains(document.activeElement) ? document.activeElement : null;
  const key = from?.getAttribute('data-foco');
  const row = from?.closest('[data-linha]')?.getAttribute('data-linha');
  const id = from?.id;
  const top = el.main.scrollTop;
  el.main.innerHTML = html;
  if (!shown) return;
  el.main.scrollTop = top;
  if (!from || from === el.main) return;
  const find = (attr, value) => value && el.main.querySelector(`[${attr}="${CSS.escape(value)}"]`);
  (find('data-foco', key) || find('data-linha', row) || find('id', id) || el.main).focus({ preventScroll: true });
}

/** Puts the cursor back in the field of the card that was in use before its panel was redrawn. */
function keepDrawerFocus(redraw) {
  const from = document.activeElement;
  const attr = el.taskDrawer.contains(from) && ['data-ac-evidence', 'data-task-text', 'data-ac-toggle', 'id'].find((a) => from.hasAttribute(a));
  const value = attr && from.getAttribute(attr);
  const caret = attr && from.selectionStart;
  redraw();
  if (!attr) return;
  const field = el.taskDrawer.querySelector(`[${attr}="${CSS.escape(value)}"]`);
  field?.focus({ preventScroll: true });
  if (typeof caret === 'number') field?.setSelectionRange?.(caret, caret);
}

function renderOpenDrawers() {
  if (ui.activeTaskId) {
    const task = (state.tasks || []).find((t) => t.id === ui.activeTaskId);
    if (task) {
      keepDrawerFocus(() => {
        el.taskDrawer.innerHTML = renderTaskDrawer(task, state, ui);
      });
      el.taskDrawer.hidden = false;
      el.drawerBackdrop.hidden = false;
    } else {
      closeDrawers();
    }
  } else if (ui.githubDrawerOpen) {
    el.githubDrawer.innerHTML = renderGithubInbox(state, ui, { isDrawer: true });
    el.githubDrawer.hidden = false;
    el.drawerBackdrop.hidden = false;
  } else if (ui.activeAgentName) {
    const agent = (state.roster || []).find((a) => a.name === ui.activeAgentName);
    if (agent) {
      el.agentDrawer.innerHTML = renderAgentDrawer(agent, state);
      el.agentDrawer.hidden = false;
      el.drawerBackdrop.hidden = false;
    } else {
      closeDrawers();
    }
  }
}

function renderConsole() {
  el.console.className = `exec-console is-${ui.consoleMode}`;
  el.console.innerHTML = renderExecConsole(state, ui);
  if (ui.consoleAutoFollow && ui.consoleMode !== 'collapsed') {
    const logEl = document.getElementById('console-log-stream');
    if (logEl) logEl.scrollTop = logEl.scrollHeight;
  }
}

function closeDrawers() {
  ui.activeTaskId = null;
  ui.activeAgentName = null;
  ui.githubDrawerOpen = false;
  el.taskDrawer.hidden = true;
  el.githubDrawer.hidden = true;
  el.agentDrawer.hidden = true;
  el.drawerBackdrop.hidden = true;
  if (ui.lastFocusedEl && typeof ui.lastFocusedEl.focus === 'function') {
    try { ui.lastFocusedEl.focus(); } catch { /* ignore */ }
    ui.lastFocusedEl = null;
  }
}

function openTaskDrawer(taskId) {
  ui.lastFocusedEl = document.activeElement;
  closeContextMenu();
  ui.githubDrawerOpen = false;
  ui.activeAgentName = null;
  el.githubDrawer.hidden = true;
  el.agentDrawer.hidden = true;
  if (ui.activeTaskId !== taskId) ui.taskTab = 'criteria';
  ui.activeTaskId = taskId;
  loadTimeline(taskId);
  renderOpenDrawers();
}

function openGithubDrawer() {
  ui.lastFocusedEl = document.activeElement;
  closeContextMenu();
  ui.activeTaskId = null;
  ui.activeAgentName = null;
  el.taskDrawer.hidden = true;
  el.agentDrawer.hidden = true;
  ui.githubDrawerOpen = true;
  if (!ui.github.loaded) loadGithubIssues();
  renderOpenDrawers();
}

function openAgentDrawer(agentName) {
  ui.lastFocusedEl = document.activeElement;
  closeContextMenu();
  ui.activeTaskId = null;
  ui.githubDrawerOpen = false;
  el.taskDrawer.hidden = true;
  el.githubDrawer.hidden = true;
  ui.activeAgentName = agentName;
  renderOpenDrawers();
}

const ISSUE_DEFAULTS_FOR = (type) => ISSUE_TYPES_DEFAULTS[type] || {};

function refreshIssuePreview() {
  const form = document.getElementById('form-new-task');
  if (!form) return;
  const model = readIssueModel(form);
  const out = document.getElementById('nt-preview');
  if (out) out.textContent = buildIssueMarkdown(model);
  const dor = computeDoR(model, (state.tasks || []).map((t) => t.id));
  const box = document.getElementById('nt-dor');
  if (box) {
    box.innerHTML = renderDorBox(dor);
    box.classList.toggle('is-ready', dor.done === dor.total);
  }
  const note = document.getElementById('nt-foot-note');
  if (note) {
    const missing = dor.total - dor.done;
    note.textContent = `“Criar no Planejado” nunca chama o GitHub.${missing > 0 ? ` Faltam ${missing} ${missing === 1 ? 'item' : 'itens'} para ficar pronta.` : ' Pronta para sair do Planejado.'}`;
  }
}

function reopenNewTaskModal(draft) {
  openModal(renderNewTaskModal(state, { draft }), { unsaved: ui.modalUnsaved || formIsDirty(el.modalRoot) });
}

/** Something was typed here that closing or reloading would lose. */
function formIsDirty(root) {
  return [...root.querySelectorAll('input, textarea, select')].some((f) => f.id !== 'level-c-checkbox' && fieldIsDirty(f));
}

function hasUnsavedWork() {
  // Text of the card survives a reload (ui.drafts), so dirty drafts still block reload even after a drawer redraw.
  const typed = (f) => fieldIsDirty(f) && (f === document.activeElement || !f.matches('[data-ac-evidence], [data-task-text]'));
  return (
    ui.modalUnsaved ||
    formIsDirty(el.modalRoot) ||
    hasDirtyDrafts(ui.drafts, state.tasks) ||
    [...document.querySelectorAll(':is(.drawer:not([hidden]), #main-content form) :is(input, textarea, select)')].some(typed)
  );
}

const confirmDiscard = () => window.confirm('Descartar o que você escreveu?');

/** Closing asked by the user (Esc, backdrop, Cancel): never throws away a half-filled form without asking. */
function dismissModal() {
  if ((ui.modalUnsaved || formIsDirty(el.modalRoot)) && !confirmDiscard()) return false;
  closeModal();
  return true;
}

function openModal(html, { unsaved = false } = {}) {
  ui.modalUnsaved = unsaved;
  const opener = leaveAgentWork() || leaveFamily();
  // Re-rendering an already open modal (prev/next/back) must keep the original focus target.
  if (el.modalBackdrop.hidden) ui.lastFocusedEl = document.activeElement;
  else if (opener) ui.lastFocusedEl = opener;
  closeContextMenu();
  el.modalRoot.innerHTML = html;
  el.modalBackdrop.hidden = false;
  refreshIssuePreview();
  const focusTarget = el.modalRoot.querySelector('[data-autofocus="true"], input, textarea, select, button');
  if (focusTarget) focusTarget.focus();
}

/* Detail modals (GitHub preview, MCP/pack/preset) share one navigation model:
   ui.modalNav = { type, items, index, history } — prev/next walk `items` (the list the modal was
   opened from); opening an item from inside a modal pushes the current list onto `history` so Back returns. */
function modalItemName(type, item) {
  if (!item) return '';
  if (type === 'mcp') {
    if (item.kind === 'server') return (state.mcp?.servers || []).find((s) => s.id === item.id)?.name || item.id;
    if (item.kind === 'preset') return (state.mcp?.presets || []).find((p) => p.id === item.id)?.name || item.id;
  }
  return item.id;
}

function renderNavModal() {
  const m = ui.modalNav;
  const item = m?.items[m.index];
  if (!item) return;
  const last = m.history[m.history.length - 1];
  const nav = {
    pos: m.index + 1,
    total: m.items.length,
    backLabel: last ? `Voltar para ${modalItemName(m.type, last.items[last.index])}` : null,
  };
  let html = '';
  if (m.type === 'gh') {
    const iss = (ui.github?.issues || []).find((i) => `${i.repo || ''}#${i.number}` === item.id);
    if (iss) {
      const imported = (state.tasks || []).some(
        (t) => t.meta?.githubIssue && `${t.meta.githubIssue.repo || ''}#${t.meta.githubIssue.number}` === item.id
      );
      html = renderGithubPreviewModal(iss, { imported, disabled: ui.disconnected, nav });
    }
  } else {
    html = renderMcpDetailModal(item.kind, item.id, state, ui, nav);
  }
  if (html) openModal(html);
}

function stepModal(delta) {
  const m = ui.modalNav;
  if (!m) return;
  const next = m.index + delta;
  if (next < 0 || next >= m.items.length) return;
  m.index = next;
  renderNavModal();
}

function modalBack() {
  const m = ui.modalNav;
  const prev = m?.history.pop();
  if (!prev) return;
  m.items = prev.items;
  m.index = prev.index;
  renderNavModal();
}

function openGithubPreview(key) {
  const items = [...document.querySelectorAll('[data-gh-select]')].map((n) => ({ kind: 'gh', id: n.getAttribute('data-gh-select') }));
  const list = items.length > 0 ? items : [{ kind: 'gh', id: key }];
  ui.modalNav = { type: 'gh', items: list, index: Math.max(0, list.findIndex((i) => i.id === key)), history: [] };
  renderNavModal();
}

function openMcpDetail(kind, id, fromEl) {
  const nested = fromEl?.getAttribute('data-modal-link') === 'true' && ui.modalNav?.type === 'mcp';
  const container = fromEl?.closest(nested ? '.mcp-members' : '.mcp-tiles');
  const list = container
    ? [...container.querySelectorAll('[data-mcp-kind]')].map((n) => ({ kind: n.getAttribute('data-mcp-kind'), id: n.getAttribute('data-mcp-id') }))
    : [{ kind, id }];
  const index = Math.max(0, list.findIndex((i) => i.kind === kind && i.id === id));
  if (nested) {
    const m = ui.modalNav;
    m.history.push({ items: m.items, index: m.index });
    m.items = list;
    m.index = index;
  } else {
    ui.modalNav = { type: 'mcp', items: list, index, history: [] };
  }
  renderNavModal();
}

function closeModal() {
  el.modalBackdrop.hidden = true;
  el.modalRoot.innerHTML = '';
  ui.modalUnsaved = false;
  ui.modalNav = null;
  ui.modalKind = null;
  ui.pendingLevelC = null;
  ui.lastFocusedEl = leaveAgentWork() || leaveFamily() || ui.lastFocusedEl;
  if (ui.lastFocusedEl && typeof ui.lastFocusedEl.focus === 'function') {
    try { ui.lastFocusedEl.focus(); } catch { /* ignore */ }
    ui.lastFocusedEl = null;
  }
}

function openPalette() {
  ui.lastFocusedEl = document.activeElement;
  ui.paletteOpen = true;
  ui.paletteQuery = '';
  ui.paletteIndex = 0;
  el.paletteBackdrop.hidden = false;
  renderPalette();
  const input = document.getElementById('palette-search-input');
  if (input) input.focus();
}

function closePalette() {
  ui.paletteOpen = false;
  el.paletteBackdrop.hidden = true;
  if (ui.lastFocusedEl && typeof ui.lastFocusedEl.focus === 'function') {
    try { ui.lastFocusedEl.focus(); } catch { /* ignore */ }
    ui.lastFocusedEl = null;
  }
}

function renderPalette() {
  el.palette.innerHTML = renderCommandPalette(state, ui);
}

function closeContextMenu() {
  el.contextMenu.hidden = true;
  el.contextMenu.innerHTML = '';
}

function openWsDropdown() {
  if (ui.sidebarCollapsed) {
    navigate('workspaces');
    return;
  }
  ui.wsDropdownOpen = true;
  ui.wsDropdownQuery = '';
  if (el.wsSwitcherBtn) el.wsSwitcherBtn.setAttribute('aria-expanded', 'true');
  if (el.wsSwitcherDropdown) el.wsSwitcherDropdown.hidden = false;
  if (el.wsSwitcherSearch) el.wsSwitcherSearch.value = '';
  ui.nav.dd.query = '';
  renderNavDropdown();
  if ((state.workspaces || []).length === 0) {
    loadWorkspaces({ silent: true });
  }
  // Always start at the parent of the active project (e.g. EDA2), falling back to the home root.
  navBrowse('dd', parentOfPath(state.workspace?.path), { fallbackToRoot: true });
  if (el.wsSwitcherSearch) el.wsSwitcherSearch.focus();
}

function closeWsDropdown({ restoreFocus = false } = {}) {
  if (!ui.wsDropdownOpen) return;
  ui.wsDropdownOpen = false;
  if (el.wsSwitcherBtn) el.wsSwitcherBtn.setAttribute('aria-expanded', 'false');
  if (el.wsSwitcherDropdown) el.wsSwitcherDropdown.hidden = true;
  if (restoreFocus && el.wsSwitcherBtn) el.wsSwitcherBtn.focus();
}

/* ---- Folder navigator (sidebar popover + Projetos view) ---- */

function newNavStore() {
  return { data: null, loading: false, error: null, query: '', seq: 0 };
}

function parentOfPath(p) {
  const clean = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
  return i > 0 ? clean.slice(0, i) : null;
}

function renderNavDropdown() {
  if (!ui.wsDropdownOpen) return;
  if (el.wsSwitcherPath) el.wsSwitcherPath.innerHTML = renderFnavPathbar(ui.nav.dd, 'dd');
  if (el.wsSwitcherList) el.wsSwitcherList.innerHTML = renderFnavDropdownList(state, ui);
}

function renderNav(key) {
  if (key === 'dd') renderNavDropdown();
  else if (ui.view === 'workspaces') renderView();
}

function renderNavAll() {
  renderNavDropdown();
  if (ui.view === 'workspaces') renderView();
}

async function navBrowse(key, path, { fallbackToRoot = false } = {}) {
  const store = ui.nav[key];
  if (!store) return;
  const seq = ++store.seq;
  store.loading = true;
  store.error = null;
  renderNav(key);
  let data = null;
  try {
    data = await api.browseFolders(path || '');
  } catch (err) {
    if (fallbackToRoot && path) {
      try {
        data = await api.browseFolders('');
      } catch (err2) {
        if (seq === store.seq) store.error = err2.message;
      }
    } else if (seq === store.seq) {
      store.error = err.message;
    }
  }
  if (seq !== store.seq) return; // a newer request superseded this one
  if (data) {
    store.data = data;
    store.query = '';
    store.error = null;
  }
  store.loading = false;
  renderNav(key);
  if (key === 'dd' && ui.wsDropdownOpen && el.wsSwitcherSearch) el.wsSwitcherSearch.value = '';
}

function navRefreshAll() {
  for (const key of ['dd', 'view']) {
    const store = ui.nav[key];
    if (store.data?.path) navBrowse(key, store.data.path, { fallbackToRoot: true });
  }
}

async function navOpenProject(path) {
  if (!path || ui.switchingWorkspaceId) return;
  await handleSelectWorkspace(null, { path });
}

async function loadWorkspaces({ silent = false } = {}) {
  if (!silent) {
    ui.workspacesLoading = true;
    ui.workspacesError = null;
    if (ui.view === 'workspaces') renderView();
  }
  try {
    const res = await api.getWorkspaces();
    ui.workspacesLoading = false;
    ui.workspacesError = null;
    if (res?.workspacesDir) state.workspacesDir = res.workspacesDir;
    if (Array.isArray(res?.workspaces)) state.workspaces = res.workspaces;
    if (res?.activeId && Array.isArray(state.workspaces)) {
      const found = state.workspaces.find((w) => w.id === res.activeId);
      if (found) state.workspace = found;
    }
  } catch (err) {
    ui.workspacesLoading = false;
    ui.workspacesError = err.message;
    if (!silent) {
      showToast('Erro ao listar projetos', err.message, { type: 'error' });
    }
  }
  updateChrome();
  if (ui.view === 'workspaces') renderView();
}

async function handleSelectWorkspace(id, { path = null } = {}) {
  const token = path || id;
  if (!token || ui.switchingWorkspaceId) return;
  const samePath = path && state.workspace?.path && String(state.workspace.path).toLowerCase() === String(path).toLowerCase();
  if (samePath || (!path && state.workspace?.id === id)) {
    closeWsDropdown();
    if (ui.view !== 'kanban' && samePath) navigate('kanban');
    return;
  }
  ui.switchingWorkspaceId = token;
  renderNavAll();
  try {
    const res = path ? await api.openWorkspace(path) : await api.selectWorkspace(id);
    closeWsDropdown();
    closeDrawers();
    ui.drafts = {};
    ui.runs = {};
    ui.activeConsoleRunId = null;
    if (res?.state && typeof res.state === 'object') {
      Object.assign(state, res.state);
    }
    if (res?.activeWorkspace) {
      state.workspace = res.activeWorkspace;
    }
    ui.github.loaded = false;
    ui.calendar.loaded = false;
    ui.kanbanFilters.origin = ''; // fronts belong to one project
    const wsName = state.workspace?.name || token;
    const wsBranch = state.workspace?.isGit ? ` (${state.workspace.gitBranch || 'HEAD'})` : '';
    showToast('Ambiente alterado', `${wsName}${wsBranch}`, { type: 'success' });
    if (path && ui.view === 'workspaces') ui.view = 'kanban';
    updateChrome();
    renderView();
    navRefreshAll();
    renderConsole();
    // Refresh full state + background feeds for new workspace
    await fetchState({ silent: true });
    loadGithubIssues();
    loadCalendar({ silent: true });
  } catch (err) {
    showToast('Não foi possível abrir ambiente', err.message, { type: 'error', persistent: true });
  } finally {
    ui.switchingWorkspaceId = null;
    updateChrome();
    if (ui.view === 'workspaces') renderView();
  }
}

function openCardContextMenu(taskId, anchorEl) {
  const task = (state.tasks || []).find((t) => t.id === taskId);
  if (!task) return;
  el.contextMenu.innerHTML = renderCardContextMenu(task, state, ui);
  el.contextMenu.hidden = false;

  const rect = anchorEl.getBoundingClientRect();
  const menuW = 240;
  const menuH = Math.min(420, el.contextMenu.scrollHeight || 360);
  const left = Math.min(window.innerWidth - menuW - 12, Math.max(12, rect.right - menuW));
  const top = rect.bottom + menuH > window.innerHeight ? Math.max(12, rect.top - menuH) : rect.bottom + 4;
  el.contextMenu.style.left = `${left}px`;
  el.contextMenu.style.top = `${top}px`;

  const firstItem = el.contextMenu.querySelector('button:not(:disabled)');
  if (firstItem) firstItem.focus();
}

/* ==========================================================================
   Data Fetching & Sync
   ========================================================================== */

async function fetchState({ silent = false } = {}) {
  try {
    const data = await api.getState();
    Object.assign(state, data);
    ui.stateLoaded = true;
    ui.stateFailed = false;
    if (ui.activeTaskId) loadTimeline(ui.activeTaskId);
    // Sync activeRuns into ui.runs buffer
    for (const run of state.activeRuns || []) {
      registerRun(run);
      if (!ui.activeConsoleRunId) ui.activeConsoleRunId = run.runId;
    }
    if (!state.watching) {
      updateSseStatus('disconnected', 'Watcher de arquivos indisponível — dados podem estar desatualizados.');
    }
    renderView();
    renderConsole();
    loadReconcile();
    if (ui.projectScope === 'all') loadAllProjects();
  } catch (err) {
    ui.stateFailed = true;
    if (!silent) {
      showToast('Falha ao carregar estado do Hub', err.message, { type: 'error', persistent: true });
    }
  }
}

let reconcileSeq = 0;
let reconcileLast = { key: null, at: 0, json: '' };
const RECONCILE_MIN_INTERVAL_MS = 15000;
// Every SSE state:changed ends in fetchState; detection spawns git on the server, so throttle it
// per workspace and only re-render when the result actually changed.
async function loadReconcile({ force = false } = {}) {
  const key = state.workspace?.path || state.workspace?.id || '';
  const now = Date.now();
  if (!force && key === reconcileLast.key && now - reconcileLast.at < RECONCILE_MIN_INTERVAL_MS) return;
  reconcileLast = { ...reconcileLast, key, at: now };
  const seq = ++reconcileSeq;
  try {
    const data = await api.getReconcile();
    if (seq !== reconcileSeq) return;
    const json = JSON.stringify(data || null);
    if (!force && json === reconcileLast.json) return;
    reconcileLast.json = json;
    ui.reconcile.data = data && data.ok !== false ? data : null;
    const valid = new Set((ui.reconcile.data?.proposals || []).map((p) => p.taskId));
    // Keep the user's selection for proposals still present; new ones default to high/medium only.
    const known = ui.reconcile.known || new Set();
    for (const p of ui.reconcile.data?.proposals || []) {
      if (!known.has(p.taskId) && (p.confidence === 'high' || p.confidence === 'medium')) ui.reconcile.selected.add(p.taskId);
    }
    ui.reconcile.known = valid;
    for (const id of [...ui.reconcile.selected]) if (!valid.has(id)) ui.reconcile.selected.delete(id);
  } catch {
    if (seq === reconcileSeq) {
      ui.reconcile.data = null; // backend missing or workspace without git: render nothing
      reconcileLast.json = ''; // so the next successful fetch re-renders even with the same payload
    }
  }
  if (ui.view === 'kanban' || ui.view === 'mission') renderView();
}

async function applyReconcileSelected() {
  const ids = [...ui.reconcile.selected];
  if (!ids.length || ui.reconcile.busy) return;
  ui.reconcile.busy = true;
  try {
    const res = await api.applyReconcile(ids);
    closeModal();
    ui.reconcile.undo = { token: res?.undoToken || null, applied: (res?.applied || []).length, skipped: (res?.skipped || []).length };
    showToast('Quadro reconciliado', `${ui.reconcile.undo.applied} card(s) atualizado(s).`, { type: 'success' });
  } catch (err) {
    showToast('Não foi possível reconciliar', err.message, { type: 'error', persistent: true });
  } finally {
    ui.reconcile.busy = false;
    await fetchState({ silent: true });
    await loadReconcile({ force: true });
  }
}

async function undoReconcile() {
  const token = ui.reconcile.undo?.token;
  if (!token || ui.reconcile.busy) return;
  ui.reconcile.busy = true;
  try {
    const res = await api.undoReconcile(token);
    ui.reconcile.undo = null;
    showToast('Reconciliação desfeita', `${(res?.restored || []).length || res?.restored || 0} card(s) restaurado(s).`, { type: 'info' });
  } catch (err) {
    showToast('Não foi possível desfazer', err.message, { type: 'error', persistent: true });
  } finally {
    ui.reconcile.busy = false;
    ui.reconcile.known = new Set();
    await fetchState({ silent: true });
    await loadReconcile({ force: true });
  }
}

function scheduleRefresh(delay = 160) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    // Tracking events arrive on their own; a re-render must not erase what is being typed in the card or quick create.
    const qcForm = el.main?.querySelector?.('[data-quick-create-form]');
    if (
      document.activeElement?.matches?.('#task-drawer input, #task-drawer textarea, #task-drawer select, [data-quick-create-form] input') ||
      (qcForm && formIsDirty(qcForm))
    ) {
      scheduleRefresh(2000);
      return;
    }
    fetchState({ silent: true });
  }, delay);
}

const LIVE_ON_SCREEN_MS = 15_000;
const LIVE_ELSEWHERE_MS = 60_000;
let liveTimer = null;
let liveDue = 0;
let liveBusy = false;
let liveAgain = false; // something changed while the answer was on its way

/** Asks again after `delay`, unless it was already going to ask sooner. */
function scheduleLive(delay) {
  const due = Date.now() + delay;
  if (liveTimer && liveDue <= due) return;
  clearTimeout(liveTimer);
  liveDue = due;
  liveTimer = setTimeout(() => {
    liveTimer = null;
    loadLive();
  }, delay);
}

async function loadLive() {
  if (document.hidden) return; // asked again when the tab is back
  if (liveBusy) {
    liveAgain = true;
    return;
  }
  liveBusy = true;
  clearTimeout(liveTimer);
  liveTimer = null;
  try {
    const data = await api.getLive();
    const now = Date.now();
    ui.live = { data, loadedAt: now, error: null, stopped: watchStopped(ui.live.stopped, data, now) };
    ui.liveKnown = lembrar(ui.liveKnown, data);
    saveJsonPref('harness-hub-live-known', ui.liveKnown);
  } catch (err) {
    ui.live.error = err; // what was read before stays on the screen, with its time
  }
  liveBusy = false;
  try {
    updateLiveChrome();
    if (ui.view === 'live') drawLive();
    if (ui.view === 'kanban') drawCardLines();
    drawAgentWork();
  } finally {
    // A drawing that fails must not end the polling: the warning depends on it.
    const unsure = Object.values(ui.live.stopped?.byId || {}).some((s) => !s.confirmed);
    scheduleLive(liveAgain ? 1000 : ui.view === 'live' || unsure ? LIVE_ON_SCREEN_MS : LIVE_ELSEWHERE_MS);
    liveAgain = false;
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) loadLive();
});

async function loadAllProjects() {
  try {
    ui.allProjects = (await api.getAllProjects()).projects;
  } catch (err) {
    ui.allProjects ??= [];
    showToast('Não foi possível ler os projetos', err.message, { type: 'error' });
  }
  if (['kanban', 'queue'].includes(ui.view)) renderView();
}

async function loadImprovements() {
  try {
    ui.improvements = await api.getImprovements();
  } catch (err) {
    ui.improvements = { error: err.message, items: [], targets: [] };
  }
  if (ui.view === 'agents') renderView();
}

async function loadTimeline(taskId) {
  try {
    const { events } = await api.getTimeline(taskId);
    if (ui.activeTaskId !== taskId) return;
    const changed = JSON.stringify(ui.timeline?.events) !== JSON.stringify(events) || ui.timeline?.taskId !== taskId;
    ui.timeline = { taskId, events };
    if (changed && ['evidence', 'activity'].includes(ui.taskTab)) renderOpenDrawers();
  } catch {
    // the drawer keeps what it has; the next refresh tries again
  }
}

async function loadGithubIssues() {
  ui.github.loading = true;
  ui.github.error = null;
  if (ui.view === 'github' || ui.githubDrawerOpen) renderView();
  try {
    ui.github = githubState(await api.getGithubIssues());
  } catch (err) {
    ui.github = githubState(null, err);
  }
  updateChrome();
  if (ui.view === 'github' || ui.githubDrawerOpen) renderView();
}

async function loadCalendar({ silent = false } = {}) {
  if (!silent) {
    ui.calendar.loading = true;
    ui.calendar.error = null;
    if (ui.view === 'calendar') renderView();
  }
  try {
    const res = await api.getCalendar({
      workspace: ui.calendar.workspace === 'all' ? '' : ui.calendar.workspace,
    });
    ui.calendar.loading = false;
    ui.calendar.loaded = true;
    ui.calendar.error = null;
    ui.calendar.events = Array.isArray(res?.events) ? res.events : [];
    ui.calendar.summary = res?.summary || {
      total: ui.calendar.events.length,
      upcomingDeadlines: 0,
      todayCount: 0,
      studyHoursWeek: 0,
    };
    ui.calendar.isGitignored = res?.isGitignored !== false;
  } catch (err) {
    ui.calendar.loading = false;
    ui.calendar.error = err.message;
    if (!silent) {
      showToast('Erro ao carregar Calendário Privado', err.message, { type: 'error' });
    }
  }
  updateChrome();
  if (ui.view === 'calendar') renderView();
}

function shiftCalendarPeriod(delta) {
  const todayIso = getTodayIso();
  if (delta === 0) {
    ui.calendar.selectedDate = todayIso;
    ui.calendar.month = todayIso.slice(0, 7);
    renderView();
    return;
  }
  if (ui.calendar.viewMode === 'week') {
    const parts = (ui.calendar.selectedDate || todayIso).split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + delta * 7);
    const nextIso = toIsoDate(dt);
    ui.calendar.selectedDate = nextIso;
    ui.calendar.month = nextIso.slice(0, 7);
  } else {
    const [y, m] = (ui.calendar.month || todayIso.slice(0, 7)).split('-').map(Number);
    const dt = new Date(y, m - 1 + delta, 1);
    const nextYm = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    ui.calendar.month = nextYm;
    if (!ui.calendar.selectedDate.startsWith(nextYm)) {
      ui.calendar.selectedDate = nextYm === todayIso.slice(0, 7) ? todayIso : `${nextYm}-01`;
    }
  }
  renderView();
}

/* ==========================================================================
   Actions (Tasks, Move, Run, GitHub, Gates, Adapters)
   ========================================================================== */

function navigate(view) {
  if (!VIEW_TITLES[view]) return;
  ui.view = view;
  setMobileSidebar(false);
  closeWsDropdown();
  if (view === 'agents') loadImprovements();
  if (view === 'live') loadLive();
  if (view === 'github' && !ui.github.loaded) {
    loadGithubIssues();
  }
  if ((view === 'calendar' || view === 'schedule') && !ui.calendar.loaded) {
    loadCalendar({ silent: view === 'schedule' });
  }
  if (view === 'workspaces') {
    if ((state.workspaces || []).length === 0 || !state.workspacesDir) loadWorkspaces();
    const startPath = ui.nav.view.data?.path || parentOfPath(state.workspace?.path);
    navBrowse('view', startPath, { fallbackToRoot: true });
  }
  renderView();
}

async function toggleAutoRun() {
  const next = !state.config?.autoRunOnInProgress;
  try {
    await api.updateConfig({ autoRunOnInProgress: next });
    state.config = { ...state.config, autoRunOnInProgress: next };
    showToast(next ? 'Auto-executar ativado' : 'Auto-executar desativado', next ? 'Arrastar para Em Execução dispara o agente automaticamente.' : 'Arrastar para Em Execução apenas altera o status.', { type: 'info' });
    renderView();
  } catch (err) {
    showToast('Erro ao atualizar configuração', err.message, { type: 'error' });
  }
}

async function handleMoveTask(taskId, { toLane, toStatus, reason = null, blockedNeedsUser = false, confirmLevelC = false, engine = null, skipAssignCheck = false } = {}) {
  const task = (state.tasks || []).find((t) => t.id === taskId);
  if (!task) return;

  // Level C confirmation for SHIPPED
  if (toStatus === 'SHIPPED' && !confirmLevelC) {
    ui.pendingLevelC = {
      kind: 'ship',
      taskId,
      toLane,
      toStatus,
    };
    openModal(
      renderLevelCModal({
        title: 'Confirmação Level C — Publicar Tarefa',
        description: `Mover "${task.title}" para SHIPPED marca esta entrega como publicada externamente (PR / Deploy). Esta ação exige confirmação explícita.`,
        checkboxLabel: 'Confirmo que esta tarefa foi revisada e publicada com aprovação.',
        confirmLabel: 'Confirmar publicação (SHIPPED)',
        actionId: 'ship',
      })
    );
    return;
  }

  // If dragging to in_progress with auto-run ON and no assignee, prompt user
  if (toStatus === 'IN_PROGRESS' && state.config?.autoRunOnInProgress && !task.meta?.assignee && !skipAssignCheck) {
    openModal(renderAssignAndRunModal(task, state));
    return;
  }

  try {
    const res = await api.moveTask(taskId, {
      toLane,
      toStatus,
      actor: 'user',
      reason,
      blockedNeedsUser,
      confirmLevelC,
      autoRun: toStatus === 'IN_PROGRESS' ? Boolean(state.config?.autoRunOnInProgress) : false,
      ...(engine ? { engine } : {}),
      expectedMtimeMs: task.mtimeMs,
    });

    if (res.run) {
      registerRun(res.run);
      ui.consoleMode = 'expanded';
      ui.activeConsoleRunId = res.run.runId;
      renderConsole();
      announceRun(res.run, 'Execução iniciada automaticamente');
    } else if (res.autoRunError) {
      const errMsg =
        typeof res.autoRunError === 'string'
          ? res.autoRunError
          : res.autoRunError.message || res.autoRunError.code || 'Não foi possível iniciar o Runner';
      showToast('Status atualizado (Auto-run não iniciado)', errMsg, { type: 'warn' });
    } else {
      showToast('Tarefa movida', `${task.title} → ${toStatus === 'PLANNING' ? toLane : toStatus}`, { type: 'success' });
    }

    await fetchState({ silent: true });
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.code === 'CONFLICT') {
        openModal(renderConflictModal(taskId));
        return;
      }
      if (err.code === 'CONFIRM_LEVEL_C') {
        handleMoveTask(taskId, { toLane, toStatus, confirmLevelC: false });
        return;
      }
    }
    showToast('Transição bloqueada pelo Harness', err.message, { type: 'error', persistent: true });
  }
}

function announceRun(run, title) {
  if (run.engine === 'mock') showToast('Simulação iniciada', 'Nenhum agente vai trabalhar: o modo mock apenas simula a execução e não altera arquivos.', { type: 'info' });
  else showToast(title, `${run.agent || '@developer'} · ${run.engine}`, { type: 'success' });
}

async function handleRunTaskNow(taskId, explicitAgent = '') {
  const task = (state.tasks || []).find((t) => t.id === taskId);
  if (!task) return;
  const agent = explicitAgent || task.meta?.assignee;
  if (!agent) {
    openModal(renderAssignAndRunModal(task, state));
    return;
  }
  try {
    const res = await api.runTask(taskId, {
      engine: task.meta?.aiEngine || state.config?.defaultEngine || 'mock',
      mode: 'impl',
      agent,
    });
    if (res.run) {
      registerRun(res.run);
      ui.consoleMode = 'expanded';
      ui.activeConsoleRunId = res.run.runId;
      renderConsole();
      announceRun(res.run, 'Agente em execução');
    }
    await fetchState({ silent: true });
  } catch (err) {
    showToast('Não foi possível iniciar execução', err.message, { type: 'error', persistent: true });
  }
}

async function handleCommitTaskNow(taskId) {
  if (!taskId) return;
  try {
    showToast('Executando @committer…', 'Validando gates e comitando localmente.', { type: 'info' });
    const res = await api.commitTask(taskId, {});
    const label = res.commitHash ? `Commit ${res.commitHash} criado` : 'Card marcado como COMMITTED';
    showToast('Commit realizado', `${label} (${res.task?.title || taskId})`, { type: 'success' });
    await fetchState({ silent: true });
  } catch (err) {
    showToast('Commit bloqueado', err.message, { type: 'error', persistent: true });
  }
}

async function handleStopRun(runId) {
  try {
    await api.stopRun(runId);
    showToast('Execução interrompida', `Run ${runId} encerrado com segurança.`, { type: 'warn' });
    await fetchState({ silent: true });
  } catch (err) {
    showToast('Erro ao parar execução', err.message, { type: 'error' });
  }
}

async function handleApproveTask(taskId) {
  const task = (state.tasks || []).find((t) => t.id === taskId);
  if (!task) return;
  try {
    await api.approveTask(taskId, { expectedMtimeMs: task.mtimeMs });
    showToast('Revisão aprovada', `${task.title} está pronta para commit. Nada foi comitado ainda.`, { type: 'success' });
    await fetchState({ silent: true });
  } catch (err) {
    if (err.code === 'CONFLICT') openModal(renderConflictModal(taskId));
    else showToast('Não foi possível aprovar', err.message, { type: 'error', persistent: true });
  }
}

/** Shows a run in the console; one from before the server restarted is read from its log file. */
async function focusRun(runId) {
  if (!ui.runs[runId]?.logsHydrated) {
    try {
      const { taskId, lines } = await api.getRunLogs(runId);
      const last = (state.tasks || []).find((t) => t.id === taskId)?.meta?.lastRun;
      const known = (state.runs || []).find((r) => r.runId === runId) || (last?.runId === runId ? last : {});
      registerRun({ ...known, runId, taskId, logsHydrated: true });
      ui.runs[runId].logs = lines.slice(-600).map(parseLogLine);
    } catch (err) {
      if (!ui.runs[runId]?.logs?.length) {
        showToast('Não foi possível ler o log', err.message, { type: 'error' });
        return;
      }
    }
  }
  ui.activeConsoleRunId = runId;
  if (ui.consoleMode === 'collapsed') ui.consoleMode = 'expanded';
  renderConsole();
}

async function handleRunGates(only = null) {
  ui.runningGate = true;
  renderView();
  try {
    const { type, title, message } = gateOutcome(await api.runGates(only), only);
    showToast(title, message, { type, persistent: type === 'error' });
    await fetchState({ silent: true });
  } catch (err) {
    if (err.code === 'NO_GATES') showToast('Nada para rodar', err.message, { type: 'warn' });
    else showToast('Falha ao executar gate', err.message, { type: 'error', persistent: true });
  } finally {
    ui.runningGate = false;
    renderView();
  }
}

// Re-render whichever GitHub Inbox surface is showing (full page and/or the side drawer).
function rerenderGithub() {
  if (ui.view === 'github') renderView();
  if (ui.githubDrawerOpen) renderOpenDrawers();
}

function openAdaptersModal() {
  ui.modalNav = null;
  ui.modalKind = 'adapters';
  openModal(renderAdaptersModal(state, ui));
}

// Keeps the Multi-AI pop-up in sync with state while it is open (after sync / re-check).
function refreshAdaptersModal() {
  if (ui.modalKind === 'adapters' && !el.modalBackdrop.hidden) openModal(renderAdaptersModal(state, ui));
}

async function handleSyncAdapters(platforms = ['antigravity', 'codex', 'cursor'], confirmOverwrite = false) {
  ui.syncingAdapters = true;
  renderView();
  refreshAdaptersModal();
  try {
    const res = await api.syncAdapters({ platforms, dryRun: false, confirmOverwrite });
    showToast('Multi-AI sincronizado', res.validator?.pass ? 'Todas as projeções em paridade e validador PASS.' : 'Projeções atualizadas.', { type: 'success' });
    await fetchState({ silent: true });
  } catch (err) {
    if (err instanceof ApiError && err.code === 'CONFIRM_OVERWRITE') {
      const files = (err.payload?.overwriteManual || []).join(', ');
      ui.pendingLevelC = { kind: 'adapter-overwrite', platforms };
      ui.modalKind = null;
      openModal(
        renderLevelCModal({
          title: 'Confirmação Level C — Sobrescrever Edição Manual',
          description: `Os seguintes arquivos de projeção foram editados manualmente fora do Hub: ${files || 'arquivos de projeção'}. Deseja sobrescrevê-los com a fonte canônica?`,
          checkboxLabel: 'Confirmo que desejo sobrescrever as edições manuais pela fonte canônica.',
          confirmLabel: 'Sobrescrever e sincronizar',
          actionId: 'adapter-overwrite',
        })
      );
    } else {
      showToast('Erro na sincronização Multi-AI', err.message, { type: 'error', persistent: true });
    }
  } finally {
    ui.syncingAdapters = false;
    renderView();
    refreshAdaptersModal();
  }
}

async function handleGithubImport(key, { boardLane = 'planned', autoRun = false } = {}) {
  const issue = (ui.github.issues || []).find((i) => `${i.repo || ''}#${i.number}` === key);
  if (!issue) return;
  try {
    const res = await api.importGithubIssue({
      issue,
      boardLane,
      priority: 'P2',
      tier: 'T2',
      assignee: '@developer',
    });
    const createdTask = res.task;
    showToast('Issue importada', `#${issue.number} → ${createdTask?.id || 'Planejamento'}`, { type: 'success' });
    await fetchState({ silent: true });

    if (autoRun && createdTask?.id) {
      await handleMoveTask(createdTask.id, { toLane: 'in_progress', toStatus: 'IN_PROGRESS', skipAssignCheck: true });
    }
  } catch (err) {
    showToast('Erro ao importar do GitHub', err.message, { type: 'error' });
  }
}

function registerRun(run) {
  if (!run?.runId) return;
  const existing = ui.runs[run.runId] || { logs: [], logsHydrated: false };
  ui.runs[run.runId] = {
    ...existing,
    ...run,
    logs: existing.logs || [],
    logsHydrated: Boolean(existing.logsHydrated || run.logsHydrated),
  };
}

/* ==========================================================================
   SSE Wiring
   ========================================================================== */

sse.onStatus((status) => {
  updateSseStatus(status);
});

const RESUME_KEY = 'harness-hub-resume';
const onBoot = createReloadGuard({
  hasUnsaved: hasUnsavedWork,
  isUp: () => fetch('/', { cache: 'no-store' }).then((res) => res.ok, () => false),
  reload() {
    try {
      sessionStorage.setItem(RESUME_KEY, JSON.stringify({ view: ui.view, taskId: ui.activeTaskId, taskTab: ui.taskTab, drafts: ui.drafts }));
    } catch {
      // the page reopens on the first screen
    }
    location.reload();
  },
  announce: () => showToast('O Hub foi atualizado', 'A página recarrega assim que você salvar ou fechar o que está escrevendo.', { type: 'info', persistent: true }),
  wait: (fn) => setTimeout(fn, 700),
});
let lastBootId = null;
sse.on('connected', async (data) => {
  const restarted = Boolean(lastBootId && data?.bootId && data.bootId !== lastBootId);
  lastBootId = data?.bootId || lastBootId;
  // A new server starts on its default project; this page, and a form still open in it, belong to another one.
  const mine = state.workspace?.path;
  if (restarted && mine) {
    const active = (await api.getState().catch(() => null))?.workspace?.path;
    if (active && active !== mine) await api.openWorkspace(mine).catch(() => {});
  }
  if (restarted) {
    if (hasUnsavedWork()) scheduleRefresh();
  } else if (ui.stateFailed) {
    scheduleRefresh();
  }
  onBoot(data?.bootId);
});

/** After a reload of its own the page returns to the same screen, card and typed text. */
function resumeSession() {
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(RESUME_KEY));
    sessionStorage.removeItem(RESUME_KEY);
  } catch {
    return;
  }
  if (!saved || !VIEW_TITLES[saved.view]) return;
  ui.drafts = saved.drafts || {};
  navigate(saved.view);
  return () => {
    if (!saved.taskId || ui.activeTaskId) return;
    openTaskDrawer(saved.taskId);
    ui.taskTab = saved.taskTab;
    renderOpenDrawers();
  };
}

sse.on('state:changed', () => {
  scheduleRefresh();
  scheduleLive(1000);
});

sse.on('gate:updated', () => {
  scheduleRefresh();
});

sse.on('adapter:updated', () => {
  scheduleRefresh();
});

sse.on('calendar:updated', () => {
  loadCalendar({ silent: true });
});

sse.on('workspace:changed', (data) => {
  // After a restart this page puts its own project back: the open card is still the right one.
  if (!data?.path || data.path !== state.workspace?.path) {
    closeDrawers();
    ui.drafts = {};
    ui.runs = {};
    ui.activeConsoleRunId = null;
    renderConsole();
  }
  ui.github.loaded = false;
  ui.calendar.loaded = false;
  scheduleRefresh();
  loadWorkspaces({ silent: true });
  navRefreshAll();
  loadGithubIssues();
  loadCalendar({ silent: true });
});

sse.on('watcher:error', (payload) => {
  updateSseStatus('disconnected', payload?.message || 'Erro no watcher de arquivos.');
});

sse.on('run:started', (data) => {
  registerRun({ ...data, status: 'running', logsHydrated: true });
  ui.activeConsoleRunId = data.runId;
  if (ui.consoleMode === 'collapsed') ui.consoleMode = 'expanded';
  renderConsole();
  scheduleRefresh();
});

sse.on('run:step', (data) => {
  registerRun({ ...data, status: 'running' });
  const run = ui.runs[data.runId];
  if (run) {
    run.logs.push({ ts: new Date().toISOString(), stream: 'stdout', line: `[STEP] ${data.step}` });
  }
  renderConsole();
  scheduleRefresh();
});

sse.on('run:log', (data) => {
  registerRun({ runId: data.runId, taskId: data.taskId, status: 'running' });
  const run = ui.runs[data.runId];
  if (run) {
    run.logs.push({ ts: data.ts || new Date().toISOString(), stream: data.stream || 'stdout', line: data.line || '' });
    if (run.logs.length > 600) run.logs.splice(0, run.logs.length - 600);
  }
  if (ui.activeConsoleRunId === data.runId && ui.consoleMode !== 'collapsed') {
    renderConsole();
  }
});

sse.on('run:finished', (data) => {
  const ok = data.exitCode === 0;
  registerRun({ ...data, status: ok ? 'finished' : 'failed' });
  const run = ui.runs[data.runId];
  if (run) {
    run.logs.push({ ts: new Date().toISOString(), stream: ok ? 'stdout' : 'stderr', line: `[EXIT] code=${data.exitCode} durationMs=${data.durationMs || 0}` });
  }
  const { type, title, message } = runOutcome({ ...data, engine: data.engine || run?.engine });
  const name = (state.tasks || []).find((t) => t.id === data.taskId)?.title || data.taskId;
  showToast(title, message ? `${name}: ${message}` : name, { type, persistent: type === 'error' });
  renderConsole();
  scheduleRefresh();
});

sse.on('run:stopped', (data) => {
  registerRun({ ...data, status: 'stopped' });
  const run = ui.runs[data.runId];
  if (run) {
    run.logs.push({ ts: new Date().toISOString(), stream: 'stderr', line: `[STOPPED] ${data.reason || 'Interrompido pelo usuário'}` });
  }
  renderConsole();
  scheduleRefresh();
});

/* ==========================================================================
   HTML5 Drag & Drop (Dual-Board, Unified, GitHub Drawer, Schedule)
   ========================================================================== */

document.addEventListener('dragstart', (e) => {
  const card = e.target.closest('[data-task-card]');
  if (card) {
    const taskId = card.getAttribute('data-task-card');
    ui.dragContext = { kind: 'task', id: taskId };
    card.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', taskId);

    // Highlight valid vs forbidden columns
    const task = (state.tasks || []).find((t) => t.id === taskId);
    document.querySelectorAll('[data-drop-lane]').forEach((col) => {
      const toLane = col.getAttribute('data-drop-lane');
      const toStatus = col.getAttribute('data-drop-status');
      const check = isTransitionAllowed(task, toLane, toStatus);
      col.classList.toggle('is-drop-valid', check.allowed);
      col.classList.toggle('is-drop-forbidden', !check.allowed);
    });
    return;
  }

  const ghItem = e.target.closest('[data-gh-drag]');
  if (ghItem) {
    const key = ghItem.getAttribute('data-gh-drag');
    ui.dragContext = { kind: 'github', key };
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('text/plain', key);
    return;
  }

  const schedItem = e.target.closest('[data-schedule-drag]');
  if (schedItem) {
    const taskId = schedItem.getAttribute('data-schedule-drag');
    ui.dragContext = { kind: 'schedule', id: taskId };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', taskId);
    // A card that already has a day can be dragged back to the "Não agendadas" tray.
    const dragged = (state.tasks || []).find((t) => t.id === taskId);
    if (dragged?.meta?.schedule?.day) {
      document.querySelector('[data-schedule-drop-tray]')?.classList.add('is-drop-valid');
    }
  }
});

document.addEventListener('dragend', () => {
  ui.dragContext = null;
  document.querySelectorAll('.is-dragging, .is-drop-valid, .is-drop-forbidden, .is-drop-hover').forEach((node) => {
    node.classList.remove('is-dragging', 'is-drop-valid', 'is-drop-forbidden', 'is-drop-hover');
  });
});

document.addEventListener('dragover', (e) => {
  if (!ui.dragContext) return;
  const col = e.target.closest('[data-drop-lane]');
  if (col && (ui.dragContext.kind === 'task' || ui.dragContext.kind === 'github')) {
    e.preventDefault();
    col.classList.add('is-drop-hover');
    return;
  }
  const dayCol = e.target.closest('[data-schedule-drop-day]');
  if (dayCol && ui.dragContext.kind === 'schedule') {
    e.preventDefault();
    dayCol.classList.add('is-drop-hover');
    return;
  }
  const tray = e.target.closest('[data-schedule-drop-tray]');
  if (tray && ui.dragContext.kind === 'schedule') {
    e.preventDefault();
    tray.classList.add('is-drop-hover');
  }
});

document.addEventListener('dragleave', (e) => {
  const col = e.target.closest('[data-drop-lane], [data-schedule-drop-day], [data-schedule-drop-tray]');
  if (col && !col.contains(e.relatedTarget)) {
    col.classList.remove('is-drop-hover');
  }
});

document.addEventListener('drop', async (e) => {
  if (!ui.dragContext) return;
  const ctx = ui.dragContext;
  ui.dragContext = null;

  document.querySelectorAll('.is-drop-valid, .is-drop-forbidden, .is-drop-hover').forEach((n) => {
    n.classList.remove('is-drop-valid', 'is-drop-forbidden', 'is-drop-hover');
  });

  const col = e.target.closest('[data-drop-lane]');
  if (col) {
    e.preventDefault();
    const toLane = col.getAttribute('data-drop-lane');
    const toStatus = col.getAttribute('data-drop-status');

    if (ctx.kind === 'github') {
      const targetLane = ['planned', 'scheduled', 'to_fix', 'queued'].includes(toLane) ? toLane : 'planned';
      await handleGithubImport(ctx.key, { boardLane: targetLane, autoRun: toStatus === 'IN_PROGRESS' });
      return;
    }

    if (ctx.kind === 'task') {
      const task = (state.tasks || []).find((t) => t.id === ctx.id);
      const check = isTransitionAllowed(task, toLane, toStatus);
      if (!check.allowed) {
        showToast('Transição não permitida', check.reason, { type: 'error', persistent: true });
        return;
      }
      if (toLane === 'scheduled' && !task?.meta?.schedule?.day) {
        await handleMoveTask(ctx.id, { toLane, toStatus });
        const fresh = (state.tasks || []).find((t) => t.id === ctx.id);
        if (fresh) openModal(renderScheduleModal(fresh, state, getTodayIso()));
        return;
      }
      await handleMoveTask(ctx.id, { toLane, toStatus });
    }
    return;
  }

  const tray = e.target.closest('[data-schedule-drop-tray]');
  if (tray && ctx.kind === 'schedule') {
    e.preventDefault();
    const task = (state.tasks || []).find((t) => t.id === ctx.id);
    if (!task?.meta?.schedule?.day) return; // already unscheduled
    try {
      await api.updateTask(task.id, {
        expectedMtimeMs: task.mtimeMs,
        meta: { schedule: null, boardLane: task.status === 'PLANNING' ? 'planned' : task.meta?.boardLane },
      });
      showToast('Agendamento removido', task.title, { type: 'info' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao remover agendamento', err.message, { type: 'error' });
    }
    return;
  }

  const dayCol = e.target.closest('[data-schedule-drop-day]');
  if (dayCol && ctx.kind === 'schedule') {
    e.preventDefault();
    const dayIso = dayCol.getAttribute('data-schedule-drop-day');
    const task = (state.tasks || []).find((t) => t.id === ctx.id);
    if (!task) return;
    try {
      const prev = task.meta?.schedule || {};
      await api.updateTask(task.id, {
        expectedMtimeMs: task.mtimeMs,
        meta: {
          boardLane: task.status === 'PLANNING' ? 'scheduled' : task.meta?.boardLane,
          schedule: {
            day: dayIso,
            agent: prev.agent || task.meta?.assignee || '@developer',
            aiEngine: prev.aiEngine || task.meta?.aiEngine || state.config?.defaultEngine || 'mock',
            destination: prev.destination || 'working_tree',
            note: prev.note || '',
          },
        },
      });
      showToast('Tarefa agendada', `${task.title} → ${dayIso}`, { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao agendar tarefa', err.message, { type: 'error' });
    }
  }
});

/* ==========================================================================
   Event Delegation (Clicks, Changes, Submits, Keyboard)
   ========================================================================== */

document.addEventListener('click', async (e) => {
  // Close context menu if clicking outside it
  if (!el.contextMenu.hidden && !e.target.closest('#context-menu') && !e.target.closest('[data-action="open-card-menu"]')) {
    closeContextMenu();
  }

  // Close workspace dropdown if clicking outside switcher
  if (ui.wsDropdownOpen && !e.target.closest('#ws-switcher')) {
    closeWsDropdown();
  }

  // Sidebar navigation
  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) {
    navigate(navBtn.getAttribute('data-nav'));
    return;
  }

  const navJump = e.target.closest('[data-nav-jump]');
  if (navJump) {
    navigate(navJump.getAttribute('data-nav-jump'));
    return;
  }

  // Backdrop clicks
  if (e.target === el.drawerBackdrop) {
    closeDrawers();
    return;
  }
  if (e.target === el.modalBackdrop) {
    dismissModal();
    return;
  }
  if (e.target === el.paletteBackdrop) {
    closePalette();
    return;
  }
  if (e.target === el.sidebarOverlay) {
    setMobileSidebar(false);
    return;
  }

  // Command palette item execution
  const palItem = e.target.closest('[data-palette-exec]');
  if (palItem) {
    executePaletteCommand(palItem.getAttribute('data-palette-exec'));
    return;
  }

  // GitHub item click opens the preview modal
  const ghSelect = e.target.closest('[data-gh-select]');
  if (ghSelect && !e.target.closest('button') && !e.target.closest('a')) {
    openGithubPreview(ghSelect.getAttribute('data-gh-select'));
    return;
  }

  // Action buttons
  const actionEl = e.target.closest('[data-action]');
  if (actionEl) {
    const action = actionEl.getAttribute('data-action');
    e.stopPropagation();

    switch (action) {
      case 'toggle-autorun':
        await toggleAutoRun();
        break;
      case 'toggle-accordion': {
        const accId = actionEl.getAttribute('data-accordion-id');
        const wasOpen = actionEl.getAttribute('data-accordion-open') === 'true' || actionEl.getAttribute('aria-expanded') === 'true';
        toggleAccordion(accId, wasOpen);
        break;
      }
      case 'jump-gates':
        setAccordionState('mc-gates', true);
        navigate('mission');
        setTimeout(() => document.getElementById('mc-gates-panel')?.scrollIntoView({ behavior: 'smooth' }), 60);
        break;
      case 'open-new-task':
        openModal(renderNewTaskModal(state, { lane: actionEl.getAttribute('data-lane') || 'planned' }));
        break;
      case 'close-modal':
        dismissModal();
        break;
      case 'close-drawers':
        closeDrawers();
        break;
      case 'open-github-drawer':
        openGithubDrawer();
        break;
      case 'nt-add-ac': {
        const list = document.getElementById('nt-ac-list');
        if (list) {
          list.insertAdjacentHTML('beforeend', renderNtAcRow(''));
          list.lastElementChild.querySelector('input')?.focus();
          refreshIssuePreview();
        }
        break;
      }
      case 'nt-del-ac': {
        const row = actionEl.closest('.nt-ac-row');
        const list = document.getElementById('nt-ac-list');
        if (row && list) {
          if (list.children.length > 1) row.remove();
          else row.querySelector('input').value = '';
          refreshIssuePreview();
        }
        break;
      }
      case 'nt-review-publish': {
        const form = document.getElementById('form-new-task');
        if (!form) break;
        const model = readIssueModel(form);
        if (!model.title) {
          showToast('Título obrigatório', 'Informe um título para revisar a publicação.', { type: 'warn' });
          break;
        }
        ui.ntDraft = model;
        openModal(renderPublishConfirm(model), { unsaved: true });
        break;
      }
      case 'nt-back-edit':
        reopenNewTaskModal(ui.ntDraft);
        break;
      case 'task-tab':
        ui.taskTab = actionEl.getAttribute('data-tab') || 'criteria';
        renderOpenDrawers();
        break;
      case 'open-project-task': {
        const wsId = actionEl.getAttribute('data-workspace-id');
        const id = actionEl.getAttribute('data-task-id');
        if (state.workspace?.id !== wsId) await handleSelectWorkspace(wsId);
        if (state.workspace?.id !== wsId) break;
        if (!el.modalBackdrop.hidden) closeModal();
        ui.projectScope = 'active';
        renderView();
        if (actionEl.hasAttribute('data-familia')) openFamily(id);
        else openTaskDrawer(id);
        break;
      }
      case 'keeper-drop-dep': {
        const id = actionEl.getAttribute('data-task-id');
        const dep = actionEl.getAttribute('data-dep');
        const task = (state.tasks || []).find((t) => t.id === id);
        if (!task) break;
        try {
          await api.updateTask(id, { dependsOn: (task.meta?.dependsOn || []).filter((d) => d !== dep), expectedMtimeMs: task.mtimeMs });
          showToast('Dependência removida', task.title, { type: 'success' });
          await fetchState({ silent: true });
        } catch (err) {
          showToast('Não foi possível remover', err.message, { type: 'error' });
        }
        break;
      }
      case 'create-improvement':
        try {
          const { task } = await api.createImprovement(actionEl.getAttribute('data-key'));
          showToast('Card criado no harness', task.title, { type: 'success' });
          await loadImprovements();
        } catch (err) {
          showToast('Não foi possível criar o card', err.message, { type: 'error', persistent: true });
        }
        break;
      case 'undo-event':
        try {
          await api.undoEvent(actionEl.getAttribute('data-event-id'));
          showToast('Mudança desfeita', 'O Hub não vai repetir este movimento.', { type: 'success' });
          await fetchState({ silent: true });
        } catch (err) {
          showToast('Não foi possível desfazer', err.message, { type: 'error', persistent: true });
        }
        break;
      case 'open-reconcile':
        openModal(renderReconcileModal(state, ui));
        break;
      case 'reconcile-toggle': {
        const tid = actionEl.getAttribute('data-task-id');
        if (actionEl.checked) ui.reconcile.selected.add(tid);
        else ui.reconcile.selected.delete(tid);
        const btn = document.getElementById('recon-apply-btn');
        if (btn) {
          btn.textContent = `Reconciliar selecionados (${ui.reconcile.selected.size})`;
          btn.disabled = ui.reconcile.selected.size === 0;
        }
        break;
      }
      case 'reconcile-apply':
        await applyReconcileSelected();
        break;
      case 'reconcile-undo':
        await undoReconcile();
        break;
      case 'reconcile-dismiss-undo':
        ui.reconcile.undo = null;
        renderView();
        break;
      case 'open-preview':
        openModal(renderPreviewModal(state, actionEl.getAttribute('data-tab')));
        break;
      case 'live-tracking':
        navigate('live');
        document.getElementById('t-acompanhamento')?.focus();
        break;
      case 'open-agent-work':
        openAgentWork(actionEl.getAttribute('data-agent-ref'));
        break;
      case 'live-seen':
        ui.liveSeen = [actionEl.getAttribute('data-seen'), ...ui.liveSeen].slice(0, 200);
        saveJsonPref('harness-hub-live-seen', ui.liveSeen);
        drawLive();
        break;
      case 'live-more': {
        const which = actionEl.getAttribute('data-more');
        ui.liveOpen[which] = !ui.liveOpen[which];
        drawLive();
        break;
      }
      case 'open-task': {
        const inFamily = Boolean(actionEl.closest('[data-familia]'));
        if (!el.modalBackdrop.hidden) closeModal();
        openTaskDrawer(actionEl.getAttribute('data-task-id'));
        if (inFamily) (document.getElementById('t-volta') || el.taskDrawer.querySelector('[data-action="close-drawers"]'))?.focus();
        break;
      }
      case 'open-family':
        openFamily(actionEl.getAttribute('data-task-id'));
        break;
      case 'toggle-loose-subtasks': {
        const project = state.workspace?.id;
        ui.looseSubtasks[project] = !ui.looseSubtasks[project];
        saveJsonPref('harness-hub-subtarefas-soltas', ui.looseSubtasks);
        renderView();
        document.getElementById('t-soltas')?.focus();
        break;
      }
      case 'open-agent-drawer':
        openAgentDrawer(actionEl.getAttribute('data-agent'));
        break;
      case 'open-card-menu':
        openCardContextMenu(actionEl.getAttribute('data-task-id'), actionEl);
        break;
      case 'menu-move-task': {
        const taskId = actionEl.getAttribute('data-task-id');
        const toLane = actionEl.getAttribute('data-to-lane');
        const toStatus = actionEl.getAttribute('data-to-status');
        closeContextMenu();
        await handleMoveTask(taskId, { toLane, toStatus });
        break;
      }
      case 'set-kanban-mode':
        ui.kanbanMode = actionEl.getAttribute('data-mode');
        savePref('harness-hub-kanban-mode-v2', ui.kanbanMode);
        renderView();
        break;
      case 'set-quick-filter':
        ui.kanbanFilters.quick = actionEl.getAttribute('data-filter');
        renderView();
        break;
      case 'clear-kanban-filters':
        ui.kanbanFilters = { quick: 'all', origin: '', agent: '', priority: '', tier: '', engine: '' };
        renderView();
        break;
      case 'goto-kanban-filter':
        if (!el.modalBackdrop.hidden) closeModal();
        ui.kanbanFilters.quick = actionEl.getAttribute('data-filter') || 'all';
        navigate('kanban');
        break;
      case 'open-quick-create':
        ui.quickCreateLane = actionEl.getAttribute('data-lane');
        renderView();
        break;
      case 'close-quick-create':
        ui.quickCreateLane = null;
        renderView();
        break;
      case 'run-gates':
        await handleRunGates(null);
        break;
      case 'run-gate-one':
        await handleRunGates(actionEl.getAttribute('data-gate'));
        break;
      case 'sync-all-adapters':
        await handleSyncAdapters(['antigravity', 'codex', 'cursor'], false);
        break;
      case 'sync-one-adapter':
        await handleSyncAdapters([actionEl.getAttribute('data-platform')], false);
        break;
      case 'refresh-adapters':
        try {
          state.adapters = await api.getAdaptersStatus();
          renderView();
          refreshAdaptersModal();
          showToast('CLIs verificadas', `${state.adapters.inParityCount}/${state.adapters.total} em paridade.`, { type: 'info' });
        } catch (err) {
          showToast('Erro ao verificar adaptadores', err.message, { type: 'error' });
        }
        break;
      case 'open-adapters':
        openAdaptersModal();
        break;
      case 'refresh-github':
        await loadGithubIssues();
        break;
      case 'gh-set-repo':
        ui.ghFilterRepo = actionEl.getAttribute('data-repo') || 'all';
        rerenderGithub();
        break;
      case 'gh-set-kind':
        ui.ghFilterKind = actionEl.getAttribute('data-kind') || 'all';
        rerenderGithub();
        break;
      case 'open-gh-preview':
        openGithubPreview(actionEl.getAttribute('data-gh-key'));
        break;
      case 'open-mcp-detail':
        openMcpDetail(actionEl.getAttribute('data-mcp-kind'), actionEl.getAttribute('data-mcp-id'), actionEl);
        break;
      case 'modal-prev':
        stepModal(-1);
        break;
      case 'modal-next':
        stepModal(1);
        break;
      case 'modal-back':
        modalBack();
        break;
      case 'gh-import':
        if (!el.modalBackdrop.hidden) closeModal();
        await handleGithubImport(actionEl.getAttribute('data-gh-key'), {
          boardLane: 'planned',
          autoRun: actionEl.getAttribute('data-auto-run') === 'true',
        });
        break;
      case 'set-queue-type':
        ui.queueTypeFilter = actionEl.getAttribute('data-type');
        renderView();
        break;
      case 'schedule-week': {
        const delta = Number(actionEl.getAttribute('data-delta'));
        ui.scheduleWeekOffset = delta === 0 ? 0 : ui.scheduleWeekOffset + delta;
        renderView();
        break;
      }
      case 'open-schedule-modal': {
        const task = (state.tasks || []).find((t) => t.id === actionEl.getAttribute('data-task-id'));
        if (task) openModal(renderScheduleModal(task, state));
        break;
      }
      case 'remove-schedule': {
        const taskId = actionEl.getAttribute('data-task-id');
        const task = (state.tasks || []).find((t) => t.id === taskId);
        if (!task) break;
        try {
          await api.updateTask(taskId, {
            expectedMtimeMs: task.mtimeMs,
            meta: { schedule: null, boardLane: task.status === 'PLANNING' ? 'planned' : task.meta?.boardLane },
          });
          closeModal();
          showToast('Agendamento removido', task.title, { type: 'info' });
          await fetchState({ silent: true });
        } catch (err) {
          showToast('Erro ao remover agendamento', err.message, { type: 'error' });
        }
        break;
      }
      case 'ask-run': {
        const task = (state.tasks || []).find((t) => t.id === actionEl.getAttribute('data-task-id'));
        if (!task) break;
        const agent = actionEl.getAttribute('data-agent') || task.meta?.assignee;
        if (agent) openModal(renderConfirmaComecar(task, state, agent));
        else await handleRunTaskNow(task.id); // it asks who, in a window of its own
        break;
      }
      case 'run-task-now':
        if (el.modalRoot.contains(actionEl)) closeModal();
        await handleRunTaskNow(actionEl.getAttribute('data-task-id'), actionEl.getAttribute('data-agent') || '');
        break;
      case 'approve-task':
        await handleApproveTask(actionEl.getAttribute('data-task-id'));
        break;
      case 'ask-commit': {
        const task = (state.tasks || []).find((t) => t.id === actionEl.getAttribute('data-task-id'));
        if (task) openModal(renderConfirmaGravar(task));
        break;
      }
      case 'commit-task-now':
        if (el.modalRoot.contains(actionEl)) closeModal();
        await handleCommitTaskNow(actionEl.getAttribute('data-task-id'));
        break;
      case 'stop-run':
        await handleStopRun(actionEl.getAttribute('data-run-id'));
        break;
      case 'focus-run':
        if (!el.modalBackdrop.hidden) closeModal(); // the console sits under a window: it would open unseen
        await focusRun(actionEl.getAttribute('data-run-id'));
        break;
      case 'toggle-console':
        ui.consoleMode = ui.consoleMode === 'collapsed' ? 'expanded' : 'collapsed';
        renderConsole();
        break;
      case 'set-console-mode':
        ui.consoleMode = actionEl.getAttribute('data-mode');
        renderConsole();
        break;
      case 'set-console-level':
        ui.consoleLevel = actionEl.getAttribute('data-level');
        renderConsole();
        break;
      case 'toggle-console-follow':
        ui.consoleAutoFollow = !ui.consoleAutoFollow;
        renderConsole();
        break;
      case 'copy-console-log': {
        const run = ui.runs[ui.activeConsoleRunId];
        const text = (run?.logs || []).map((l) => `[${l.ts}] ${l.line}`).join('\n');
        copyToClipboard(text || '(log vazio)');
        break;
      }
      case 'copy-text':
        copyToClipboard(actionEl.getAttribute('data-copy') || '');
        break;
      case 'open-block-modal': {
        const task = (state.tasks || []).find((t) => t.id === actionEl.getAttribute('data-task-id'));
        closeContextMenu();
        if (task) openModal(renderBlockModal(task));
        break;
      }
      case 'unblock-task': {
        const task = (state.tasks || []).find((t) => t.id === actionEl.getAttribute('data-task-id'));
        if (!task) break;
        try {
          await api.unblockTask(task.id, {
            actor: 'user',
            expectedMtimeMs: task.mtimeMs,
          });
          showToast('Tarefa desbloqueada', `${task.title} restaurada para ${task.blockedFrom || 'PLANNING'}.`, { type: 'success' });
          await fetchState({ silent: true });
        } catch (err) {
          if (err instanceof ApiError && err.code === 'CONFLICT') {
            openModal(renderConflictModal(task.id));
          } else {
            showToast('Erro ao desbloquear tarefa', err.message, { type: 'error', persistent: true });
          }
        }
        break;
      }
      case 'archive-task': {
        const taskId = actionEl.getAttribute('data-task-id');
        closeContextMenu();
        if (!taskId) break;
        try {
          const res = await api.archiveTask(taskId, { actor: 'user' });
          if (ui.selectedTaskId === taskId) ui.selectedTaskId = null;
          showToast('Card arquivado', res.task?.title || taskId, { type: 'success' });
          await fetchState({ silent: true });
        } catch (err) {
          showToast('Erro ao arquivar card', err.message, { type: 'error' });
        }
        break;
      }
      case 'unarchive-task': {
        const taskId = actionEl.getAttribute('data-task-id');
        closeContextMenu();
        if (!taskId) break;
        try {
          const res = await api.unarchiveTask(taskId, { actor: 'user' });
          showToast('Card desarquivado', res.task?.title || taskId, { type: 'success' });
          await fetchState({ silent: true });
        } catch (err) {
          showToast('Erro ao desarquivar card', err.message, { type: 'error' });
        }
        break;
      }
      case 'prune-tasks': {
        try {
          const res = await api.pruneTasks({ actor: 'user' });
          showToast(
            'Limpeza TTL concluída',
            `${res.archived?.length || 0} arquivado(s), ${res.deleted?.length || 0} expirado(s).`,
            { type: 'success' },
          );
          await fetchState({ silent: true });
        } catch (err) {
          showToast('Erro na limpeza TTL', err.message, { type: 'error' });
        }
        break;
      }
      case 'cancel-task': {
        const task = (state.tasks || []).find((t) => t.id === actionEl.getAttribute('data-task-id'));
        closeContextMenu();
        if (!task) break;
        ui.pendingLevelC = { kind: 'cancel-task', taskId: task.id };
        openModal(
          renderLevelCModal({
            title: 'Cancelar Tarefa',
            description: `A tarefa "${task.title}" será movida para CANCELLED (Canceladas / Descartadas).`,
            checkboxLabel: 'Confirmo que desejo descartar/cancelar esta tarefa.',
            confirmLabel: 'Confirmar cancelamento',
            actionId: 'cancel-task',
          })
        );
        break;
      }
      case 'confirm-level-c': {
        const pending = ui.pendingLevelC;
        closeModal();
        if (!pending) break;
        if (pending.kind === 'ship') {
          await handleMoveTask(pending.taskId, { toLane: pending.toLane, toStatus: pending.toStatus, confirmLevelC: true });
        } else if (pending.kind === 'adapter-overwrite') {
          await handleSyncAdapters(pending.platforms, true);
        } else if (pending.kind === 'cancel-task') {
          await handleMoveTask(pending.taskId, { toStatus: 'CANCELLED', reason: 'Cancelada pelo usuário' });
        }
        break;
      }
      case 'reload-after-conflict':
        closeModal();
        await fetchState({ silent: true });
        break;
      case 'cal-set-workspace':
        ui.calendar.workspace = actionEl.getAttribute('data-workspace') || 'all';
        await loadCalendar();
        break;
      case 'cal-nav-period':
        shiftCalendarPeriod(Number(actionEl.getAttribute('data-delta') || 0));
        break;
      case 'cal-set-mode':
        ui.calendar.viewMode = actionEl.getAttribute('data-mode') === 'week' ? 'week' : 'month';
        savePref('harness-hub-calendar-mode', ui.calendar.viewMode);
        renderView();
        break;
      case 'cal-select-day': {
        const iso = actionEl.getAttribute('data-date');
        if (iso) {
          ui.calendar.selectedDate = iso;
          ui.calendar.month = iso.slice(0, 7);
          renderView();
        }
        break;
      }
      case 'cal-open-new-modal':
        openModal(renderCalendarEventModal(ui));
        break;
      case 'cal-reload':
        await loadCalendar();
        break;
      case 'cal-promote': {
        const calId = actionEl.getAttribute('data-cal-id');
        if (!calId) break;
        try {
          const res = await api.promoteCalendarEvent(calId, { boardLane: 'scheduled' });
          showToast('Enviado para o Kanban', res?.task?.title || 'Tarefa criada em Agendado.', { type: 'success' });
          await Promise.all([loadCalendar({ silent: true }), fetchState({ silent: true })]);
        } catch (err) {
          showToast('Erro ao enviar para o Kanban', err.message, { type: 'error', persistent: true });
        }
        break;
      }
      case 'cal-delete': {
        const calId = actionEl.getAttribute('data-cal-id');
        if (!calId) break;
        try {
          await api.deleteCalendarEvent(calId);
          showToast('Item removido', 'Compromisso excluído do calendário privado.', { type: 'info' });
          await loadCalendar({ silent: true });
        } catch (err) {
          showToast('Erro ao excluir item', err.message, { type: 'error' });
        }
        break;
      }
      case 'toggle-ws-dropdown':
        if (ui.wsDropdownOpen) closeWsDropdown();
        else openWsDropdown();
        break;
      case 'goto-workspaces-view':
        // Carry the level the user was browsing into the Projetos view.
        if (ui.nav.dd.data) ui.nav.view.data = ui.nav.dd.data;
        closeWsDropdown();
        navigate('workspaces');
        break;
      case 'nav-up':
      case 'nav-goto':
      case 'nav-enter':
      case 'nav-open':
      case 'nav-reload':
      case 'nav-clear-filter': {
        const key = actionEl.getAttribute('data-nav-store') === 'view' ? 'view' : 'dd';
        const store = ui.nav[key];
        const target = actionEl.getAttribute('data-path');
        if (action === 'nav-up') {
          if (store.data?.parent) await navBrowse(key, store.data.parent);
        } else if (action === 'nav-goto' || action === 'nav-enter') {
          if (target) await navBrowse(key, target);
        } else if (action === 'nav-open') {
          await navOpenProject(target);
        } else if (action === 'nav-reload') {
          await navBrowse(key, store.data?.path || parentOfPath(state.workspace?.path), { fallbackToRoot: true });
        } else {
          store.query = '';
          renderNav(key);
        }
        if (action !== 'nav-open' && action !== 'nav-reload') {
          const focusSel = key === 'dd' ? '#ws-switcher-search' : '#fnav-view-filter';
          document.querySelector(focusSel)?.focus({ preventScroll: true });
        }
        break;
      }
      case 'open-new-workspace':
        closeWsDropdown();
        if (!ui.disconnected) openModal(renderNewWorkspaceModal(state));
        break;
      case 'select-workspace':
        await handleSelectWorkspace(actionEl.getAttribute('data-ws-id'));
        break;
      case 'refresh-workspaces':
        await loadWorkspaces();
        break;
      case 'set-ws-filter':
        ui.workspacesFilter = actionEl.getAttribute('data-ws-filter') || 'all';
        renderView();
        break;
      case 'clear-ws-filters':
        ui.workspacesFilter = 'all';
        ui.workspacesSearch = '';
        renderView();
        break;
      case 'toggle-mcp': {
        const id = actionEl.getAttribute('data-mcp-id');
        const enabled = actionEl.getAttribute('data-mcp-enabled') === 'true';
        if (!id) break;
        if (!el.modalBackdrop.hidden) closeModal();
        ui.mcpBusyId = `mcp:${id}`;
        renderView();
        try {
          const res = await api.toggleMcp({ id, enabled, syncCursor: true });
          if (res?.mcp) state.mcp = res.mcp;
          showToast(enabled ? 'MCP ativado' : 'MCP desativado', `${id} atualizado em .mcp.json.`, { type: 'success' });
          updateChrome();
        } catch (err) {
          showToast('Erro ao configurar MCP', err.message, { type: 'error', persistent: true });
        } finally {
          ui.mcpBusyId = null;
          renderView();
        }
        break;
      }
      case 'apply-mcp-preset': {
        const presetId = actionEl.getAttribute('data-preset-id');
        const includeRecommendedPack = actionEl.getAttribute('data-with-pack') === 'true';
        if (!presetId) break;
        if (!el.modalBackdrop.hidden) closeModal();
        ui.mcpBusyId = `preset:${presetId}`;
        renderView();
        try {
          const res = await api.applyMcpPreset({ presetId, includeRecommendedPack, syncCursor: true });
          if (res?.mcp) state.mcp = res.mcp;
          if (res?.packs) state.packs = res.packs;
          showToast('Preset MCP aplicado', `Preset "${presetId}" salvo sem segredos em .mcp.json.`, { type: 'success' });
          updateChrome();
        } catch (err) {
          showToast('Erro ao aplicar preset', err.message, { type: 'error', persistent: true });
        } finally {
          ui.mcpBusyId = null;
          renderView();
        }
        break;
      }
      case 'toggle-pack': {
        const id = actionEl.getAttribute('data-pack-id');
        const enabled = actionEl.getAttribute('data-pack-enabled') === 'true';
        if (!id) break;
        if (!el.modalBackdrop.hidden) closeModal();
        ui.mcpBusyId = `pack:${id}`;
        renderView();
        try {
          const res = await api.togglePack({ id, enabled });
          if (res?.packs) state.packs = res.packs;
          showToast(enabled ? 'Pack instalado' : 'Pack removido', `Pack "${id}" atualizado neste projeto.`, { type: 'success' });
          updateChrome();
        } catch (err) {
          showToast('Erro no Skill Pack', err.message, { type: 'error', persistent: true });
        } finally {
          ui.mcpBusyId = null;
          renderView();
        }
        break;
      }
    }
    return;
  }

  // Clicking a Kanban task card opens the detail drawer
  const card = e.target.closest('[data-task-card]');
  if (card && !e.target.closest('button') && !e.target.closest('a')) {
    openTaskDrawer(card.getAttribute('data-task-card'));
  }
});

// Change events (selects, checkboxes, drawer edits)
document.addEventListener('change', async (e) => {
  // Level C checkbox enables confirm button
  if (e.target.id === 'level-c-checkbox') {
    const btn = document.getElementById('btn-level-c-confirm');
    if (btn) btn.disabled = !e.target.checked;
    return;
  }

  if (e.target.hasAttribute('data-project-scope')) {
    ui.projectScope = e.target.value;
    if (ui.projectScope === 'all') loadAllProjects();
    renderView();
    return;
  }

  // Kanban filter selects
  const filterKey = e.target.getAttribute('data-filter-select');
  if (filterKey) {
    ui.kanbanFilters[filterKey] = e.target.value;
    renderView();
    return;
  }

  if (e.target.hasAttribute('data-queue-agent')) {
    ui.queueAgentFilter = e.target.value;
    renderView();
    return;
  }

  // Task Drawer metadata edits
  const metaField = e.target.getAttribute('data-task-meta');
  if (metaField) {
    const taskId = e.target.getAttribute('data-task-id');
    const task = (state.tasks || []).find((t) => t.id === taskId);
    if (!task) return;
    try {
      const value =
        metaField === 'labels'
          ? String(e.target.value || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : e.target.value || null;
      await api.updateTask(taskId, {
        expectedMtimeMs: task.mtimeMs,
        meta: { [metaField]: value },
      });
      showToast('Salvo', `${metaField} atualizado.`, { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFLICT') {
        openModal(renderConflictModal(taskId));
      } else {
        showToast('Erro ao salvar', err.message, { type: 'error' });
        renderOpenDrawers();
      }
    }
    return;
  }

  // Task Drawer schedule edits
  const schedField = e.target.getAttribute('data-task-schedule');
  if (schedField) {
    const taskId = e.target.getAttribute('data-task-id');
    const task = (state.tasks || []).find((t) => t.id === taskId);
    if (!task) return;
    const prev = task.meta?.schedule || {
      day: getTodayIso(),
      agent: task.meta?.assignee || '@developer',
      aiEngine: task.meta?.aiEngine || 'mock',
      destination: 'working_tree',
    };
    const nextSchedule = { ...prev, [schedField]: e.target.value };
    try {
      await api.updateTask(taskId, {
        expectedMtimeMs: task.mtimeMs,
        meta: { schedule: nextSchedule.day ? nextSchedule : null },
      });
      showToast('Agenda atualizada', '', { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao atualizar agenda', err.message, { type: 'error' });
    }
    return;
  }

  // TTL auto-archive / auto-expire config updates
  const ttlKey = e.target.getAttribute('data-config-ttl');
  if (ttlKey) {
    const val = Number(e.target.value);
    try {
      await api.updateConfig({ [ttlKey]: val });
      showToast('Configuração TTL salva', `${ttlKey} = ${val} dia(s)`, { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao salvar TTL', err.message, { type: 'error' });
    }
    return;
  }

  // Calendar event done toggle
  if (e.target.hasAttribute('data-cal-toggle-done')) {
    const calId = e.target.getAttribute('data-cal-id');
    if (!calId) return;
    const checked = e.target.checked;
    try {
      await api.updateCalendarEvent(calId, { status: checked ? 'done' : 'open' });
      await loadCalendar({ silent: true });
    } catch (err) {
      e.target.checked = !checked;
      showToast('Erro ao atualizar status', err.message, { type: 'error' });
    }
    return;
  }

  // Task Drawer AC checkbox toggle
  if (e.target.hasAttribute('data-ac-toggle')) {
    const idx = Number(e.target.getAttribute('data-ac-toggle'));
    const taskId = e.target.getAttribute('data-task-id');
    const task = (state.tasks || []).find((t) => t.id === taskId);
    if (!task) return;
    const text = task.acceptanceCriteria?.[idx]?.text ?? '';
    const evidenceInput = el.taskDrawer.querySelector(`[data-ac-evidence="${idx}"]`);
    const evidence = evidenceInput ? evidenceInput.value.trim() : '';
    const checked = e.target.checked;
    if (checked && !evidence) {
      e.target.checked = false;
      showToast('Evidência obrigatória', 'Preencha o campo de evidência antes de marcar o critério como concluído.', { type: 'warn' });
      if (evidenceInput) evidenceInput.focus();
      return;
    }
    await saveCriterion(taskId, idx, { done: checked, evidence, text });
    return;
  }

  // Evidence corrected on a criterion that is already ticked
  if (e.target.hasAttribute('data-ac-evidence')) {
    const taskId = e.target.getAttribute('data-task-id');
    const idx = Number(e.target.getAttribute('data-ac-evidence'));
    const ac = (state.tasks || []).find((t) => t.id === taskId)?.acceptanceCriteria?.[idx];
    const evidence = e.target.value.trim();
    if (ac?.done && !evidence) {
      showToast('Evidência obrigatória', 'Um critério concluído precisa manter a evidência.', { type: 'warn' });
      delete ui.drafts[draftKey(taskId, 'ac', ac.text)];
      renderOpenDrawers();
      return;
    }
    if (ac?.done && evidence && evidence !== ac.evidence) await saveCriterion(taskId, idx, { done: true, evidence, text: ac.text });
    return;
  }

  // Text of the card: problem, proof, files in scope
  const textField = e.target.getAttribute('data-task-text');
  if (textField) {
    const taskId = e.target.getAttribute('data-task-id');
    const task = (state.tasks || []).find((t) => t.id === taskId);
    const typed = e.target.value;
    const value = textField === 'files' ? typed.split('\n').map((l) => l.trim()).filter(Boolean) : typed.trim();
    if (!value.length) {
      if (textField !== 'files' || task?.filesPending) return; // nothing typed
      showToast('O card precisa de ao menos um arquivo', 'A lista anterior continua valendo.', { type: 'warn' });
      delete ui.drafts[draftKey(taskId, 'files')];
      renderOpenDrawers();
      return;
    }
    try {
      await api.updateTask(taskId, { [textField]: value, expectedMtimeMs: task?.mtimeMs });
      forgetDraft(draftKey(taskId, textField), typed);
      showToast('Salvo', '', { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      if (err.code === 'CONFLICT') {
        openModal(renderConflictModal(taskId));
      } else {
        showToast('Erro ao salvar', err.message, { type: 'error' });
      }
    }
  }
});

/** A saved text stops being a draft, unless more was typed while it was being saved. */
function forgetDraft(key, saved) {
  if (ui.drafts[key]?.trim() === saved.trim()) delete ui.drafts[key];
}

/** Saves one criterion alone, so ticking two at once never conflicts and never touches the other's evidence. */
async function saveCriterion(taskId, index, { done, evidence, text }) {
  try {
    await api.toggleCriterion(taskId, { index, done, evidence, expectedText: text });
    forgetDraft(draftKey(taskId, 'ac', text), evidence);
  } catch (err) {
    showToast('Erro ao atualizar critério', err.message, { type: 'error' });
  }
  await fetchState({ silent: true });
}

// Live search inputs
document.addEventListener('input', (e) => {
  const cardText = e.target.getAttribute?.('data-task-text');
  if (cardText || e.target.hasAttribute?.('data-ac-evidence')) {
    const taskId = e.target.getAttribute('data-task-id');
    const ac = cardText ? null : (state.tasks || []).find((t) => t.id === taskId)?.acceptanceCriteria?.[Number(e.target.getAttribute('data-ac-evidence'))];
    ui.drafts[cardText ? draftKey(taskId, cardText) : draftKey(taskId, 'ac', ac?.text)] = e.target.value;
    return;
  }
  if (e.target.id === 'palette-search-input') {
    ui.paletteQuery = e.target.value;
    ui.paletteIndex = 0;
    const resultsWrap = document.getElementById('palette-results');
    if (resultsWrap) {
      const temp = document.createElement('div');
      temp.innerHTML = renderCommandPalette(state, ui);
      const nextResults = temp.querySelector('#palette-results');
      if (nextResults) resultsWrap.replaceWith(nextResults);
    }
    return;
  }
  if (e.target.hasAttribute('data-gh-search')) {
    ui.ghFilterSearch = e.target.value;
    const inDrawer = Boolean(e.target.closest('#github-drawer'));
    const caret = e.target.selectionStart;
    rerenderGithub();
    // The list re-renders the whole panel, so put the cursor back where the user was typing.
    const input = (inDrawer ? el.githubDrawer : el.main).querySelector('[data-gh-search]');
    if (input) {
      input.focus();
      input.setSelectionRange(caret, caret);
    }
    return;
  }
  if (e.target.hasAttribute('data-schedule-search')) {
    ui.scheduleSearch = e.target.value;
    renderView();
    return;
  }
  if (e.target.closest?.('#form-new-task')) {
    const form = e.target.closest('#form-new-task');
    if (e.target.name === 'type') {
      // Switching the type re-renders the sections from the template; shared values are carried over.
      const carried = readIssueModel(form);
      const next = readIssueModel(form);
      reopenNewTaskModal({ ...next, type: e.target.value, title: carried.title, meta: { ...carried.meta, ...ISSUE_DEFAULTS_FOR(e.target.value) }, values: carried.values });
      return;
    }
    if (e.target.name === 'risk' && e.target.checked) {
      const none = e.target.value === 'none';
      form.querySelectorAll('input[name="risk"]').forEach((c) => {
        if (c !== e.target && (none || c.value === 'none')) c.checked = false;
      });
    }
    refreshIssuePreview();
    return;
  }
  if (e.target.id === 'ws-switcher-search') {
    ui.wsDropdownQuery = e.target.value;
    ui.nav.dd.query = e.target.value;
    if (el.wsSwitcherList) {
      el.wsSwitcherList.innerHTML = renderFnavDropdownList(state, ui);
    }
    return;
  }
  if (e.target.hasAttribute('data-fnav-filter')) {
    ui.nav.view.query = e.target.value;
    const host = document.getElementById('fnav-view-body');
    if (host) host.innerHTML = renderFnavGrid(state, ui);
    return;
  }
  if (e.target.hasAttribute('data-ws-new-name')) {
    const raw = e.target.value.trim();
    const baseDir = e.target.getAttribute('data-base-dir') || 'C:\\Estudos';
    const sep = e.target.getAttribute('data-path-sep') || '\\';
    const previewEl = document.getElementById('ws-new-path-preview');
    if (previewEl) {
      const valueEl = previewEl.querySelector('.ws-path-preview-value');
      if (valueEl) {
        valueEl.innerHTML = raw
          ? `${escapeHtml(baseDir)}${escapeHtml(sep)}<strong class="ws-path-preview-name">${escapeHtml(raw)}</strong>`
          : `${escapeHtml(baseDir)}${escapeHtml(sep)}<span class="ws-path-preview-placeholder">&lt;nome&gt;</span>`;
      }
    }
    const errEl = document.getElementById('ws-new-error');
    if (errEl && !errEl.hidden) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    return;
  }
  if (e.target.hasAttribute('data-console-search')) {
    ui.consoleSearch = e.target.value;
    renderConsole();
  }
});

// Form submissions (Quick Create, New Task, Block, Schedule, Assign & Run)
document.addEventListener('submit', async (e) => {
  const quickForm = e.target.closest('[data-quick-create-form]');
  if (quickForm) {
    e.preventDefault();
    const lane = quickForm.getAttribute('data-quick-create-form');
    const fd = new FormData(quickForm);
    const title = String(fd.get('title') || '').trim();
    if (!title) return;
    try {
      await api.createTask({
        title,
        boardLane: lane,
        quickCreate: true,
        priority: String(fd.get('priority') || 'P2'),
        assignee: String(fd.get('assignee') || '') || null,
        type: lane === 'to_fix' ? 'Bug' : 'Feature',
        aiEngine: state.config?.defaultEngine || 'mock',
      });
      ui.quickCreateLane = null;
      showToast('Tarefa criada', title, { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao criar tarefa', err.message, { type: 'error' });
    }
    return;
  }

  if (e.target.id === 'form-new-task') {
    e.preventDefault();
    const model = readIssueModel(e.target);
    if (!model.title) {
      showToast('Título obrigatório', 'Informe um título para a tarefa.', { type: 'warn' });
      return;
    }
    if ((model.values.acceptance || []).length === 0) {
      showToast('Critério de aceite obrigatório', 'Adicione ao menos 1 critério de aceite.', { type: 'warn' });
      return;
    }
    const dor = computeDoR(model, (state.tasks || []).map((t) => t.id));
    try {
      await api.createTask(toCreatePayload(model));
      closeModal();
      const missing = dor.total - dor.done;
      showToast('Tarefa criada', missing > 0 ? `${model.title} · faltam ${missing} ${missing === 1 ? 'item' : 'itens'} para ficar pronta` : model.title, { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao criar tarefa', err.message, { type: 'error', persistent: true });
    }
    return;
  }

  if (e.target.id === 'form-block-task') {
    e.preventDefault();
    const taskId = e.target.getAttribute('data-task-id');
    const fd = new FormData(e.target);
    const reason = String(fd.get('reason') || '').trim();
    if (!reason) return;
    closeModal();
    await handleMoveTask(taskId, {
      toStatus: 'BLOCKED',
      reason,
      blockedNeedsUser: fd.get('blockedNeedsUser') === 'on',
    });
    return;
  }

  if (e.target.id === 'form-schedule-task') {
    e.preventDefault();
    const taskId = e.target.getAttribute('data-task-id');
    const task = (state.tasks || []).find((t) => t.id === taskId);
    if (!task) return;
    const fd = new FormData(e.target);
    try {
      await api.updateTask(taskId, {
        expectedMtimeMs: task.mtimeMs,
        meta: {
          boardLane: task.status === 'PLANNING' ? 'scheduled' : task.meta?.boardLane,
          schedule: {
            day: String(fd.get('day') || ''),
            agent: String(fd.get('agent') || '') || null,
            aiEngine: String(fd.get('aiEngine') || 'mock'),
            destination: String(fd.get('destination') || 'working_tree'),
            note: String(fd.get('note') || '').trim(),
          },
        },
      });
      closeModal();
      showToast('Agenda salva', task.title, { type: 'success' });
      await fetchState({ silent: true });
    } catch (err) {
      showToast('Erro ao agendar', err.message, { type: 'error' });
    }
    return;
  }

  if (e.target.id === 'form-assign-run') {
    e.preventDefault();
    const taskId = e.target.getAttribute('data-task-id');
    const task = (state.tasks || []).find((t) => t.id === taskId);
    if (!task) return;
    const fd = new FormData(e.target);
    const assignee = String(fd.get('assignee') || '@developer');
    const aiEngine = String(fd.get('aiEngine') || 'mock');
    try {
      await api.updateTask(taskId, {
        expectedMtimeMs: task.mtimeMs,
        meta: { assignee, aiEngine },
      });
      closeModal();
      await fetchState({ silent: true });
      await handleMoveTask(taskId, { toLane: 'in_progress', toStatus: 'IN_PROGRESS', engine: aiEngine, skipAssignCheck: true });
    } catch (err) {
      showToast('Erro ao atribuir agente', err.message, { type: 'error' });
    }
    return;
  }

  if (e.target.id === 'form-new-workspace') {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    const initGit = fd.get('initGit') === 'on';
    const installHarness = fd.get('installHarness') === 'on';
    const installDataPack = fd.get('installDataPack') === 'on';
    const applyDataMcpPreset = fd.get('applyDataMcpPreset') === 'on';
    const openAfterCreate = fd.get('openAfterCreate') === 'on';
    const errEl = document.getElementById('ws-new-error');
    const nameInput = document.getElementById('ws-new-name');
    const submitBtn = document.getElementById('btn-submit-new-workspace');
    const cancelBtn = document.getElementById('btn-cancel-new-workspace');

    const showInlineError = (msg) => {
      if (errEl) {
        errEl.textContent = msg;
        errEl.hidden = false;
      }
      if (nameInput) nameInput.focus();
    };

    if (!name) {
      showInlineError('Informe o nome do projeto / pasta.');
      return;
    }

    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }

    const controls = [...form.querySelectorAll('input, button')];
    controls.forEach((ctrl) => { ctrl.disabled = true; });
    if (submitBtn) {
      submitBtn.innerHTML = `${icon('spinner', 14, 'spin')}<span>Criando projeto…</span>`;
    }

    try {
      const res = await api.createWorkspace({
        name,
        initGit,
        installHarness,
        packs: installDataPack ? ['data'] : [],
        mcpPreset: applyDataMcpPreset ? 'data' : null,
        openAfterCreate,
      });
      closeModal();
      if (openAfterCreate) {
        closeDrawers();
        ui.github.loaded = false;
        ui.calendar.loaded = false;
      }
      if (res?.state && typeof res.state === 'object') {
        Object.assign(state, res.state);
      }
      if (openAfterCreate && res?.workspace) {
        state.workspace = res.workspace;
      }

      const tags = [];
      if (res?.initializedGit) tags.push('Git');
      if (res?.installedHarness) tags.push('italac-harness');
      const wsLabel = res?.workspace?.name || name;
      const details = tags.length > 0 ? `${wsLabel} · ${tags.join(' + ')}` : wsLabel;
      showToast('Projeto criado', details, { type: 'success' });

      await Promise.all([
        loadWorkspaces({ silent: true }),
        fetchState({ silent: true }),
      ]);
      if (openAfterCreate) {
        loadGithubIssues();
        loadCalendar({ silent: true });
      }
    } catch (err) {
      controls.forEach((ctrl) => { ctrl.disabled = false; });
      if (cancelBtn) cancelBtn.disabled = false;
      if (submitBtn) {
        submitBtn.innerHTML = `${icon('plus', 14)}<span>Criar projeto</span>`;
      }
      showInlineError(err?.message || 'Não foi possível criar o projeto.');
    }
    return;
  }

  if (e.target.id === 'form-cal-quick-add' || e.target.id === 'form-cal-modal-add') {
    e.preventDefault();
    const isModal = e.target.id === 'form-cal-modal-add';
    const fd = new FormData(e.target);
    const title = String(fd.get('title') || '').trim();
    const date = isModal
      ? String(fd.get('date') || ui.calendar.selectedDate || getTodayIso())
      : String(e.target.getAttribute('data-cal-date') || ui.calendar.selectedDate || getTodayIso());
    if (!title) {
      showToast('Título obrigatório', 'Informe um título para o item.', { type: 'warn' });
      return;
    }
    try {
      await api.createCalendarEvent({
        title,
        date,
        startTime: String(fd.get('startTime') || '').trim(),
        endTime: String(fd.get('endTime') || '').trim(),
        workspace: String(fd.get('workspace') || 'personal'),
        kind: String(fd.get('kind') || 'plan'),
        subject: String(fd.get('subject') || '').trim(),
        notes: String(fd.get('notes') || '').trim(),
      });
      ui.calendar.selectedDate = date;
      ui.calendar.month = date.slice(0, 7);
      if (isModal) closeModal();
      showToast('Item adicionado', `${title} (${date})`, { type: 'success' });
      await loadCalendar({ silent: true });
    } catch (err) {
      showToast('Erro ao salvar item', err.message, { type: 'error', persistent: true });
    }
  }
});

/* ==========================================================================
   Keyboard Shortcuts & Command Palette Execution
   ========================================================================== */

function executePaletteCommand(cmdId) {
  closePalette();
  if (!cmdId) return;
  if (cmdId.startsWith('act:new') && !el.modalBackdrop.hidden && !dismissModal()) return;
  if (cmdId.startsWith('nav:')) {
    navigate(cmdId.slice(4));
  } else if (cmdId.startsWith('ws:')) {
    handleSelectWorkspace(cmdId.slice(3));
  } else if (cmdId.startsWith('task:')) {
    openTaskDrawer(cmdId.slice(5));
  } else if (cmdId === 'act:new-task') {
    openNewTask();
  } else if (cmdId === 'act:new-workspace') {
    if (!ui.disconnected) openModal(renderNewWorkspaceModal(state));
  } else if (cmdId === 'act:new-calendar-event') {
    navigate('calendar');
    openModal(renderCalendarEventModal(ui));
  } else if (cmdId === 'act:run-gates') {
    handleRunGates(null);
  } else if (cmdId === 'act:open-adapters') {
    openAdaptersModal();
  } else if (cmdId === 'act:sync-adapters') {
    handleSyncAdapters(['antigravity', 'codex', 'cursor'], false);
  } else if (cmdId === 'act:toggle-autorun') {
    toggleAutoRun();
  } else if (cmdId === 'act:toggle-theme') {
    applyTheme(ui.theme === 'dark' ? 'light' : 'dark');
  } else if (cmdId === 'act:toggle-console') {
    ui.consoleMode = ui.consoleMode === 'collapsed' ? 'expanded' : 'collapsed';
    renderConsole();
  }
}

document.addEventListener('keydown', (e) => {
  // ← / → walk the list behind an open detail modal (issue preview, MCP, pack, preset)
  if (!el.modalBackdrop.hidden && ui.modalNav && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
      !e.target.closest?.('input, textarea, select, [contenteditable="true"]')) {
    e.preventDefault();
    stepModal(e.key === 'ArrowLeft' ? -1 : 1);
    return;
  }

  // Ctrl+K / Cmd+K Command Palette
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (ui.paletteOpen) closePalette();
    else openPalette();
    return;
  }

  // Palette arrow navigation
  if (ui.paletteOpen) {
    const items = [...el.palette.querySelectorAll('[data-palette-exec]')];
    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
    } else if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      ui.paletteIndex = (ui.paletteIndex + 1) % items.length;
      items.forEach((it, i) => it.classList.toggle('is-active', i === ui.paletteIndex));
      items[ui.paletteIndex]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      ui.paletteIndex = (ui.paletteIndex - 1 + items.length) % items.length;
      items.forEach((it, i) => it.classList.toggle('is-active', i === ui.paletteIndex));
      items[ui.paletteIndex]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && items[ui.paletteIndex]) {
      e.preventDefault();
      executePaletteCommand(items[ui.paletteIndex].getAttribute('data-palette-exec'));
    }
    return;
  }

  if (e.key === 'Escape') {
    if (ui.wsDropdownOpen) {
      closeWsDropdown({ restoreFocus: true });
    } else if (!el.contextMenu.hidden) {
      closeContextMenu();
    } else if (!el.modalBackdrop.hidden) {
      dismissModal();
    } else if (ui.activeTaskId || ui.githubDrawerOpen || ui.activeAgentName) {
      closeDrawers();
    } else if (ui.quickCreateLane) {
      if (formIsDirty(el.main.querySelector('[data-quick-create-form]') || el.modalRoot) && !confirmDiscard()) return;
      ui.quickCreateLane = null;
      renderView();
    }
    return;
  }

  // Behind these windows the screen keeps changing: Tab stays inside the window.
  if (e.key === 'Tab' && (ui.agentRef || ui.familyId) && !el.modalBackdrop.hidden) {
    const stops = [...el.modalRoot.querySelectorAll('button:not(:disabled), summary, .t-corpo')].filter((x) => x.checkVisibility());
    const edge = e.shiftKey ? stops[0] : stops.at(-1);
    if (document.activeElement === edge || !el.modalRoot.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? stops.at(-1) : stops[0]).focus();
    }
    return;
  }

  const tag = document.activeElement?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  // 'N' opens New Task modal outside inputs
  if (!inInput && el.modalBackdrop.hidden && e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    openNewTask();
    return;
  }

  // 'M' on a focused task card opens Move menu
  if (!inInput && e.key.toLowerCase() === 'm') {
    const card = document.activeElement?.closest('[data-task-card]');
    if (card) {
      e.preventDefault();
      openCardContextMenu(card.getAttribute('data-task-card'), card);
    }
  }
});

/* ==========================================================================
   Clipboard Helper & Static Shell Bindings
   ========================================================================== */

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copiado', 'Conteúdo copiado para a área de transferência.', { type: 'success' });
  } catch {
    showToast('Cópia indisponível', 'Copie manualmente o texto.', { type: 'warn' });
  }
}

document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
  applyTheme(ui.theme === 'dark' ? 'light' : 'dark');
});

document.getElementById('btn-open-palette')?.addEventListener('click', openPalette);
document.getElementById('btn-new-task')?.addEventListener('click', () => openModal(renderNewTaskModal(state)));
document.getElementById('btn-github-drawer')?.addEventListener('click', openGithubDrawer);
document.getElementById('btn-reconnect-sse')?.addEventListener('click', () => sse.reconnect());

el.sidebarCollapseBtn?.addEventListener('click', () => {
  ui.sidebarCollapsed = !ui.sidebarCollapsed;
  applySidebarState();
});

el.mobileMenuBtn?.addEventListener('click', () => {
  setMobileSidebar(!el.sidebar.classList.contains('is-mobile-open'));
});

// Live elapsed timer tick (1s) without full re-render
setInterval(() => {
  document.querySelectorAll('[data-elapsed-start]').forEach((node) => {
    const iso = node.getAttribute('data-elapsed-start');
    if (iso) node.textContent = formatElapsed(iso);
  });
}, 1000);

// Folder navigator: arrow keys move between rows (search box <-> list), Backspace on an empty filter goes up.
document.addEventListener('keydown', (e) => {
  const inDropdown = ui.wsDropdownOpen && e.target.closest?.('#ws-switcher-dropdown');
  const inView = e.target.closest?.('.fnav-view');
  if (!inDropdown && !inView) return;
  const scope = inDropdown ? document.getElementById('ws-switcher-dropdown') : document.querySelector('.fnav-view');
  const key = inDropdown ? 'dd' : 'view';
  if (e.key === 'Backspace' && e.target.matches('input[type="search"]') && !e.target.value && ui.nav[key].data?.parent) {
    e.preventDefault();
    navBrowse(key, ui.nav[key].data.parent);
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const rows = [...scope.querySelectorAll('.fnav-row:not(:disabled), .fnav-card:not(:disabled), .fnav-enter')];
  if (!rows.length) return;
  const idx = rows.indexOf(document.activeElement);
  if (idx === -1 && e.key === 'ArrowUp') return;
  e.preventDefault();
  const next = e.key === 'ArrowDown' ? Math.min(rows.length - 1, idx + 1) : idx - 1;
  if (next < 0) {
    scope.querySelector('input[type="search"]')?.focus();
  } else {
    rows[next].focus();
  }
});

/* ==========================================================================
   Bootstrap
   ========================================================================== */

applyTheme(ui.theme);
applySidebarState();
renderConsole();
const reopenCard = resumeSession();
openAgentInAddress();
sse.connect();
fetchState().then(reopenCard);
// Background preload GitHub Inbox count, Workspaces & Private Calendar badge
loadWorkspaces({ silent: true });
loadGithubIssues();
loadCalendar({ silent: true });
loadLive();
// Which engines are approved, so a run the server would refuse is shown disabled. Unknown on failure: the server still refuses.
api.getEngines().then(({ engines }) => {
  ui.engines = engines;
  if (ui.view === 'queue' || ui.activeTaskId) renderView();
}).catch(() => {});
