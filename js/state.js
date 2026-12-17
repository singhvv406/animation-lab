/**
 * Central State Store — Local cache, offline mutation queue, optimistic reducers, and UI state.
 */

import { SECTOR_META, SECTOR_ORDER, STORAGE_KEYS } from './config.js';
import { calculateAwardPreview, planDurations, requiredApprovalRule } from './scoring.js';
import { dateFromStartOffset, makeClientId, todayIso } from './utils.js';

const DEFAULT_MEMBERS = [
  { code: 'D', displayName: 'D', roleLabel: 'script · storyboard', isCore: true, active: true },
  { code: 'V', displayName: 'V', roleLabel: 'scenes · storyboard', isCore: true, active: true },
  { code: 'P', displayName: 'P', roleLabel: 'edit', isCore: true, active: true },
];

function safeReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

function detectLegacyData() {
  const legacy = safeReadJson(STORAGE_KEYS.LEGACY, null);
  if (legacy && Array.isArray(legacy.projects) && legacy.projects.length > 0) {
    return legacy;
  }
  return null;
}

function readDevMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('dev') === '1') return true;
    return localStorage.getItem(STORAGE_KEYS.DEV_MODE) === '1';
  } catch {
    return false;
  }
}

const cached = safeReadJson(STORAGE_KEYS.CACHE, null);
const initialQueue = safeReadJson(STORAGE_KEYS.QUEUE, []);
const initialActor = (() => {
  try {
    return localStorage.getItem(STORAGE_KEYS.ACTOR) || '';
  } catch {
    return '';
  }
})();

export const store = {
  // Server-synced domain data
  members: Array.isArray(cached?.members) && cached.members.length ? cached.members : [...DEFAULT_MEMBERS],
  projects: Array.isArray(cached?.projects) ? cached.projects : [],
  activity: Array.isArray(cached?.activity) ? cached.activity : [],
  backendMode: cached?.mode || 'local',
  lastSyncAt: cached?.lastSyncAt || null,

  // Offline mutation queue
  queue: Array.isArray(initialQueue) ? initialQueue : [],

  // Real sync status
  syncStatus: navigator.onLine ? 'connecting' : 'offline', // 'live' | 'syncing' | 'offline' | 'error' | 'connecting'
  syncError: null,

  // Active crew identity ('' prompts first-run identity selector, or 'D' | 'V' | 'P' | custom | 'VIEWER')
  actor: initialActor,
  showIdentityModal: !initialActor,

  // Navigation & view state
  view: 'dashboard', // 'dashboard' | 'projects' | 'project' | 'calendar' | 'leaderboard' | 'notifications' | 'activity' | 'settings'
  activeProjectId: null,
  projectFilter: 'active', // 'active' | 'archived' | 'all'
  projectSearch: '',
  leaderboardRange: 'all', // 'week' | 'month' | 'all'
  activityFilter: 'ALL',
  activityActorFilter: 'ALL',
  calendarMonth: new Date().getMonth(),
  calendarYear: new Date().getFullYear(),
  calendarSelectedDate: todayIso(),
  mobileNavOpen: false,

  // Preserved open timeline days (keyed by `${sectorId}:${dayIndex}`)
  openDays: safeReadJson(STORAGE_KEYS.OPEN_DAYS, {}),

  // Hidden developer mode & simulation clock
  devMode: readDevMode(),
  simClock: '',

  // Legacy localStorage detector
  legacyData: detectLegacyData(),

  // In-app confirmation modal, script modal & toast
  confirmModal: null, // { title, message, confirmLabel, danger, onConfirm }
  iosInstallModal: false,
  scriptModal: null, // { mode: 'studio'|'reader', projectId, tab, selectedDraftId, readerFormat, readerSize, searchQuery, mobilePane, loading, error, conflictWip, recoveredNotice }
  toasts: [],

  // Script bundles cache, crash-proof local WIP buffer (keyed by projectId, independent of actor/login), and viewed draft map
  scriptBundles: safeReadJson(STORAGE_KEYS.SCRIPT_CACHE, {}),
  localWipMap: safeReadJson(STORAGE_KEYS.SCRIPT_WIP, {}),
  viewedScriptVersions: safeReadJson(STORAGE_KEYS.SCRIPT_VIEWED, {}),
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(scope = 'all') {
  for (const fn of listeners) {
    fn(scope);
  }
}

export function persistCache() {
  safeWriteJson(STORAGE_KEYS.CACHE, {
    members: store.members,
    projects: store.projects,
    activity: store.activity,
    mode: store.backendMode,
    lastSyncAt: store.lastSyncAt,
  });
}

export function persistQueue() {
  safeWriteJson(STORAGE_KEYS.QUEUE, store.queue);
}

export function persistOpenDays() {
  safeWriteJson(STORAGE_KEYS.OPEN_DAYS, store.openDays);
}

export function persistScriptBundles() {
  safeWriteJson(STORAGE_KEYS.SCRIPT_CACHE, store.scriptBundles);
}

export function persistLocalWipMap() {
  safeWriteJson(STORAGE_KEYS.SCRIPT_WIP, store.localWipMap);
}

export function persistViewedScriptVersions() {
  safeWriteJson(STORAGE_KEYS.SCRIPT_VIEWED, store.viewedScriptVersions);
}

export function getNow() {
  if (store.devMode && store.simClock) {
    const parsed = new Date(store.simClock);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function isViewer() {
  return store.actor === 'VIEWER';
}

export function setActor(code) {
  store.actor = code;
  store.showIdentityModal = false;
  try {
    localStorage.setItem(STORAGE_KEYS.ACTOR, code);
  } catch {
    // ignore
  }
  emit('all');
}

export function setDevMode(enabled) {
  store.devMode = Boolean(enabled);
  if (!store.devMode) store.simClock = '';
  try {
    if (store.devMode) localStorage.setItem(STORAGE_KEYS.DEV_MODE, '1');
    else localStorage.removeItem(STORAGE_KEYS.DEV_MODE);
  } catch {
    // ignore
  }
  emit('all');
}

export function setView(view, projectId = null) {
  store.view = view;
  if (projectId !== null) store.activeProjectId = projectId;
  store.mobileNavOpen = false;
  emit('view');
}

export function openProject(projectId, highlightSectorKey = null) {
  store.activeProjectId = projectId;
  store.view = 'project';
  store.mobileNavOpen = false;
  emit('view');
  if (highlightSectorKey) {
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-sector-key="${highlightSectorKey}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.add('sector-flash');
        setTimeout(() => el.classList.remove('sector-flash'), 900);
      }
    });
  }
}

export function pushToast(message, tone = 'info', action = null) {
  const id = makeClientId('toast');
  store.toasts.push({ id, message, tone, action });
  if (store.toasts.length > 3) store.toasts.shift();
  emit('toasts');
  setTimeout(() => {
    store.toasts = store.toasts.filter((t) => t.id !== id);
    emit('toasts');
  }, action ? 6500 : 3500);
}

export function applyServerState(payload) {
  if (!payload) return;
  if (Array.isArray(payload.members) && payload.members.length) store.members = payload.members;
  if (Array.isArray(payload.projects)) store.projects = payload.projects;
  if (Array.isArray(payload.activity)) store.activity = payload.activity;
  if (payload.mode) store.backendMode = payload.mode;
  store.lastSyncAt = payload.serverTime || new Date().toISOString();
  // Ensure activeProjectId still exists
  if (store.view === 'project' && store.activeProjectId && !store.projects.some((p) => p.id === store.activeProjectId)) {
    store.view = 'projects';
    store.activeProjectId = null;
  }
  // If user's actor was removed or empty, keep valid
  if (store.actor && store.actor !== 'VIEWER' && !store.members.some((m) => m.code === store.actor)) {
    store.actor = 'D';
  }
  persistCache();
}

export function findProject(projectId) {
  return store.projects.find((p) => p.id === projectId) || null;
}

export function findSector(sectorId) {
  for (const p of store.projects) {
    for (const s of p.sectors || []) {
      if (s.id === sectorId) return { project: p, sector: s };
    }
  }
  return null;
}

export function findTask(taskId) {
  for (const p of store.projects) {
    for (const s of p.sectors || []) {
      const idx = (s.todos || []).findIndex((t) => t.id === taskId);
      if (idx !== -1) return { project: p, sector: s, task: s.todos[idx], idx };
    }
  }
  return null;
}

// Optimistic local state updates (immediately applied before backend responds)
export function optimisticCreateProject({ id, sectorIds, title, days, start, assignees, clientMutationId }) {
  const nextNo = store.projects.reduce((m, p) => Math.max(m, p.no || 0), 0) + 1;
  const projectId = id || makeClientId('prj');
  const lengths = planDurations(days);
  let offset = 0;
  const ts = new Date().toISOString();
  const resolvedSectorIds = {};
  const sectors = SECTOR_ORDER.map((key, i) => {
    const meta = SECTOR_META[key];
    const who = Array.isArray(assignees?.[key]) && assignees[key].length ? assignees[key] : [...meta.defaultWho];
    const secId = sectorIds?.[key] || makeClientId('sec');
    resolvedSectorIds[key] = secId;
    const sec = {
      id: secId,
      projectId,
      k: key,
      n: meta.name,
      who,
      off: offset,
      len: lengths[i],
      status: 0,
      version: 0,
      sub: null,
      submittedBy: null,
      acceptedAt: null,
      pts: null,
      ok: {},
      okTimes: {},
      aw: null,
      history: [],
      todos: [],
    };
    offset += lengths[i];
    return sec;
  });
  store.projects.unshift({
    id: projectId,
    no: nextNo,
    title,
    start,
    days,
    status: 'active',
    createdBy: store.actor,
    createdAt: ts,
    updatedAt: ts,
    sectors,
  });
  persistCache();
  return { projectId, sectorIds: resolvedSectorIds };
}

export function optimisticUpdateProject(projectId, patch) {
  const p = findProject(projectId);
  if (!p) return;
  if (patch.title !== undefined) p.title = patch.title;
  if (patch.status !== undefined) p.status = patch.status;
  p.updatedAt = new Date().toISOString();
  persistCache();
}

export function optimisticDeleteProject(projectId) {
  store.projects = store.projects.filter((p) => p.id !== projectId);
  if (store.activeProjectId === projectId) {
    store.activeProjectId = null;
    store.view = 'projects';
  }
  if (store.scriptModal?.projectId === projectId) {
    store.scriptModal = null;
  }
  delete store.scriptBundles[projectId];
  delete store.localWipMap[projectId];
  for (const k of Object.keys(store.viewedScriptVersions)) {
    if (k === projectId || k.endsWith(`:${projectId}`)) {
      delete store.viewedScriptVersions[k];
    }
  }
  persistScriptBundles();
  persistLocalWipMap();
  persistViewedScriptVersions();
  persistCache();
}

export function optimisticSetSectorStatus(sectorId, status) {
  const found = findSector(sectorId);
  if (!found) return;
  found.sector.status = status;
  persistCache();
}

export function optimisticAddTask(sectorId, { id, dayIndex, title, clientMutationId }) {
  const found = findSector(sectorId);
  if (!found) return null;
  const taskId = id || makeClientId('tsk');
  found.sector.todos = found.sector.todos || [];
  found.sector.todos.push({
    id: taskId,
    dayIndex,
    t: title,
    d: false,
    completedBy: null,
    completedAt: null,
    createdBy: store.actor,
    createdAt: new Date().toISOString(),
  });
  store.openDays[`${sectorId}:${dayIndex}`] = true;
  persistOpenDays();
  persistCache();
  return taskId;
}

export function optimisticToggleTask(taskId, completed) {
  const found = findTask(taskId);
  if (!found) return;
  found.task.d = completed;
  found.task.completedBy = completed ? store.actor : null;
  found.task.completedAt = completed ? new Date().toISOString() : null;
  persistCache();
}

export function optimisticDeleteTask(taskId) {
  const found = findTask(taskId);
  if (!found) return;
  found.sector.todos.splice(found.idx, 1);
  persistCache();
}

export function optimisticSubmitSector(sectorId, simulatedAt) {
  const found = findSector(sectorId);
  if (!found || found.sector.sub) return;
  const { project, sector } = found;
  const subDate = simulatedAt ? new Date(simulatedAt) : getNow();
  const due = dateFromStartOffset(project.start, sector.off + sector.len);
  const pts = calculateAwardPreview(subDate, due);
  sector.version = (sector.version || 0) + 1;
  sector.status = 2;
  sector.sub = subDate.toISOString();
  sector.submittedBy = store.actor;
  sector.pts = pts;
  sector.ok = {};
  sector.aw = null;
  sector.history = sector.history || [];
  sector.history.push({ version: sector.version, action: 'submitted', actor: store.actor, points: pts, timestamp: sector.sub });
  persistCache();
}

export function optimisticToggleApproval(sectorId, approver) {
  const found = findSector(sectorId);
  if (!found || !found.sector.sub) return;
  const { sector } = found;
  if (sector.who.includes(approver)) return;
  sector.ok = sector.ok || {};
  if (sector.ok[approver]) delete sector.ok[approver];
  else sector.ok[approver] = true;

  const approverCodes = Object.keys(sector.ok).filter((k) => sector.ok[k]);
  const rule = requiredApprovalRule(sector.k, sector.who);
  const meets = approverCodes.length >= rule.requiredCount && rule.mustInclude.every((c) => approverCodes.includes(c));
  if (meets) {
    const aw = {};
    for (const w of sector.who) aw[w] = sector.pts;
    sector.aw = aw;
    sector.acceptedAt = new Date().toISOString();
  } else {
    sector.aw = null;
    sector.acceptedAt = null;
  }
  persistCache();
}

export function optimisticRejectSector(sectorId, note) {
  const found = findSector(sectorId);
  if (!found) return;
  const { sector } = found;
  sector.status = 1;
  sector.sub = null;
  sector.pts = null;
  sector.ok = {};
  sector.aw = null;
  sector.history = sector.history || [];
  sector.history.push({ version: sector.version || 1, action: 'changes_requested', actor: store.actor, note, timestamp: new Date().toISOString() });
  persistCache();
}

export function optimisticWithdrawSector(sectorId) {
  const found = findSector(sectorId);
  if (!found) return;
  const { sector } = found;
  sector.sub = null;
  sector.pts = null;
  sector.ok = {};
  sector.aw = null;
  sector.history = sector.history || [];
  sector.history.push({ version: sector.version || 1, action: 'withdrawn', actor: store.actor, timestamp: new Date().toISOString() });
  persistCache();
}

export function refreshLegacyDetector() {
  store.legacyData = detectLegacyData();
}

// =========================================================================
// Script Studio, Crash-Proof Local WIP Buffer & Draft Revision Helpers
// =========================================================================

export function getProjectScriptBundle(projectId) {
  return store.scriptBundles[projectId] || { projectId, wip: null, drafts: [], notes: [], mark: null };
}

export function getLocalWip(projectId) {
  return store.localWipMap[projectId] || null;
}

/**
 * Tier-1 Crash-Proof Auto-Save: writes synchronously to localStorage on EVERY keystroke.
 * Keyed solely by projectId so accidental logout, identity switch, reload, or power cut never loses text.
 */
export function saveLocalWipImmediate(projectId, patch) {
  const existing = store.localWipMap[projectId] || {
    content: '',
    changeNote: '',
    sourceFilename: null,
    cursorPos: 0,
    updatedBy: store.actor && store.actor !== 'VIEWER' ? store.actor : 'D',
    updatedAt: new Date().toISOString(),
    baseVersion: 0,
    dirty: false,
    saveState: 'saved',
  };
  const next = {
    ...existing,
    ...patch,
    updatedAt: patch.updatedAt || new Date().toISOString(),
  };
  store.localWipMap[projectId] = next;
  persistLocalWipMap();
  return next;
}

export function markLocalWipSynced(projectId, serverWip) {
  const existing = store.localWipMap[projectId];
  if (!existing) return;
  // Only mark clean if user hasn't typed more characters while the network request was in flight
  if (serverWip && existing.content === serverWip.content && (existing.changeNote || '') === (serverWip.changeNote || '')) {
    store.localWipMap[projectId] = {
      ...existing,
      dirty: false,
      saveState: 'saved',
      cloudSavedAt: serverWip.updatedAt || new Date().toISOString(),
      updatedBy: serverWip.updatedBy || existing.updatedBy,
    };
    persistLocalWipMap();
  }
}

export function clearLocalWip(projectId) {
  delete store.localWipMap[projectId];
  persistLocalWipMap();
}

export function markScriptVersionViewed(projectId, version) {
  const num = Number(version) || 0;
  if (num <= 0) return;
  const key = `${store.actor || 'ANON'}:${projectId}`;
  if ((store.viewedScriptVersions[key] || 0) < num) {
    store.viewedScriptVersions[key] = num;
    persistViewedScriptVersions();
  }
}

export function hasUnseenScriptUpdate(projectId, scriptMeta) {
  if (!scriptMeta || !scriptMeta.latestVersion) return false;
  const key = `${store.actor || 'ANON'}:${projectId}`;
  const seen = store.viewedScriptVersions[key] || 0;
  if (seen >= scriptMeta.latestVersion) return false;
  // Don't show "Updated" cue to the teammate who just uploaded it themselves
  const uploader = scriptMeta.uploadedBy || scriptMeta.latestBy;
  if (store.actor && uploader === store.actor) return false;
  return true;
}

export function applyProjectScriptsBundle(projectId, bundle) {
  if (!projectId || !bundle) return;
  store.scriptBundles[projectId] = {
    projectId,
    wip: bundle.wip || null,
    drafts: Array.isArray(bundle.drafts) ? bundle.drafts : [],
    notes: Array.isArray(bundle.notes) ? bundle.notes : [],
    mark: bundle.mark || null,
    fetchedAt: new Date().toISOString(),
  };
  persistScriptBundles();

  // Keep scriptMeta on the project's script sector fresh immediately (matching server.js & worker/src/index.js)
  const proj = findProject(projectId);
  const scriptSec = proj?.sectors?.find((s) => s.k === 'script');
  if (scriptSec) {
    const drafts = store.scriptBundles[projectId].drafts;
    const latest = drafts[0] || null;
    const openNotesCount = store.scriptBundles[projectId].notes.filter((n) => !n.resolved).length;
    const wip = store.scriptBundles[projectId].wip;
    const hasWip = Boolean(wip && wip.content && wip.content.trim());
    scriptSec.scriptMeta = {
      draftCount: drafts.length,
      latestVersion: latest?.version || 0,
      uploadedBy: latest?.uploadedBy || null,
      uploadedAt: latest?.createdAt || null,
      changeNote: latest?.changeNote || '',
      sourceFilename: latest?.sourceFilename || null,
      wordCount: latest?.wordCount || 0,
      openNotesCount,
      hasWip,
      wipWordCount: hasWip ? wip.wordCount || 0 : 0,
      wipUpdatedBy: hasWip ? wip.updatedBy || null : null,
      wipUpdatedAt: hasWip ? wip.updatedAt || null : null,
      mark: store.scriptBundles[projectId].mark || null,
    };
    persistCache();
  }
}

export function optimisticPublishScriptDraft(projectId, { id, content, changeNote, sourceFilename, wordCount }) {
  const bundle = getProjectScriptBundle(projectId);
  const nextVer = bundle.drafts.reduce((m, d) => Math.max(m, d.version || 0), 0) + 1;
  const now = new Date().toISOString();
  const draft = {
    id: id || makeClientId('scr'),
    projectId,
    version: nextVer,
    content,
    wordCount,
    changeNote: changeNote || '',
    sourceFilename: sourceFilename || null,
    uploadedBy: store.actor || 'D',
    createdAt: now,
  };
  const nextBundle = {
    ...bundle,
    wip: null,
    drafts: [draft, ...bundle.drafts],
  };
  applyProjectScriptsBundle(projectId, nextBundle);
  clearLocalWip(projectId);
  markScriptVersionViewed(projectId, nextVer);
  return draft;
}

export function optimisticAddScriptNote(projectId, draftId, { id, body, sceneRef }) {
  const bundle = getProjectScriptBundle(projectId);
  const note = {
    id: id || makeClientId('snt'),
    draftId,
    projectId,
    author: store.actor || 'D',
    sceneRef: sceneRef || '',
    body,
    resolved: false,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: new Date().toISOString(),
  };
  applyProjectScriptsBundle(projectId, {
    ...bundle,
    notes: [...bundle.notes, note],
  });
  return note;
}

export function optimisticToggleScriptNote(projectId, noteId, resolved) {
  const bundle = getProjectScriptBundle(projectId);
  const nextNotes = bundle.notes.map((n) =>
    n.id === noteId
      ? {
          ...n,
          resolved: Boolean(resolved),
          resolvedBy: resolved ? store.actor || 'D' : null,
          resolvedAt: resolved ? new Date().toISOString() : null,
        }
      : n
  );
  applyProjectScriptsBundle(projectId, { ...bundle, notes: nextNotes });
}

export function optimisticDeleteScriptNote(projectId, noteId) {
  const bundle = getProjectScriptBundle(projectId);
  applyProjectScriptsBundle(projectId, {
    ...bundle,
    notes: bundle.notes.filter((n) => n.id !== noteId),
  });
}

export function optimisticSetScriptMark(projectId, markPayload) {
  const bundle = getProjectScriptBundle(projectId);
  const mark = {
    projectId,
    draftId: markPayload.draftId || null,
    blockIndex: Math.max(0, Math.floor(Number(markPayload.blockIndex) || 0)),
    sceneLabel: markPayload.sceneLabel || '',
    excerpt: markPayload.excerpt || '',
    note: markPayload.note || '',
    markedBy: store.actor || 'D',
    updatedAt: new Date().toISOString(),
  };
  applyProjectScriptsBundle(projectId, {
    ...bundle,
    mark,
  });
  return mark;
}

export function optimisticClearScriptMark(projectId) {
  const bundle = getProjectScriptBundle(projectId);
  applyProjectScriptsBundle(projectId, {
    ...bundle,
    mark: null,
  });
}
