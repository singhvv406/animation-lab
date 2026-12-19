/**
 * Synchronization Engine — D1 primary truth, optimistic local queue, 45s auto-refresh,
 * focus-safe reconciliation, and automatic offline-to-online flush.
 */

import { api, ApiError } from './api.js';
import { POLL_INTERVAL_MS } from './config.js';
import {
  applyProjectScriptsBundle,
  applyServerState,
  emit,
  getLocalWip,
  markLocalWipSynced,
  persistQueue,
  pushToast,
  saveLocalWipImmediate,
  store,
} from './state.js';
import { makeClientId } from './utils.js';

let pollTimer = null;
let liveHighlightTimer = null;
let flushing = false;
let inFlightRequests = 0;
const wipTimers = new Map();
const wipInFlight = new Set();

function isTypingInTextInput() {
  const el = document.activeElement;
  if (!el) return false;
  return (
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit'].includes(el.type)) ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT'
  );
}

async function executeMutation(op) {
  const { type, payload, actor } = op;
  switch (type) {
    case 'ADD_MEMBER':
      return api.addMember(payload, actor);
    case 'UPDATE_MEMBER':
      return api.updateMember(payload.code, payload.patch, actor);
    case 'CREATE_PROJECT':
      return api.createProject(payload, actor);
    case 'UPDATE_PROJECT':
      return api.updateProject(payload.id, payload.patch, actor);
    case 'DELETE_PROJECT':
      return api.deleteProject(payload.id, actor);
    case 'SET_SECTOR_STATUS':
      return api.setSectorStatus(payload.sectorId, payload.status, actor);
    case 'SET_SECTOR_ASSIGNEES':
      return api.setSectorAssignees(payload.sectorId, payload.who, actor);
    case 'ADD_TASK':
      return api.addTask(payload.sectorId, payload.task, actor);
    case 'UPDATE_TASK':
      return api.updateTask(payload.taskId, payload.patch, actor);
    case 'DELETE_TASK':
      return api.deleteTask(payload.taskId, actor);
    case 'SUBMIT_SECTOR':
      return api.submitSector(payload.sectorId, payload.body, actor);
    case 'TOGGLE_APPROVAL':
      return api.toggleApproval(payload.sectorId, payload.approver, actor);
    case 'REJECT_SECTOR':
      return api.rejectSector(payload.sectorId, payload.note, actor);
    case 'WITHDRAW_SECTOR':
      return api.withdrawSector(payload.sectorId, actor);
    case 'PUBLISH_SCRIPT':
      return api.publishScriptDraft(payload.projectId, payload.draft, actor);
    case 'DELETE_SCRIPT_WIP':
      return api.deleteScriptWip(payload.projectId, actor);
    case 'ADD_SCRIPT_NOTE':
      return api.addScriptNote(payload.draftId, payload.note, actor);
    case 'TOGGLE_SCRIPT_NOTE':
      return api.toggleScriptNote(payload.noteId, payload.resolved, actor);
    case 'DELETE_SCRIPT_NOTE':
      return api.deleteScriptNote(payload.noteId, actor);
    default:
      throw new Error(`Unknown mutation type: ${type}`);
  }
}

export async function dispatchMutation(type, payload) {
  const actor = store.actor || 'D';
  const op = {
    id: makeClientId('op'),
    type,
    payload,
    actor,
    queuedAt: new Date().toISOString(),
  };

  // If offline or queue already has pending items (preserve strict FIFO order)
  if (!navigator.onLine || store.queue.length > 0) {
    store.queue.push(op);
    persistQueue();
    store.syncStatus = navigator.onLine ? 'syncing' : 'offline';
    emit('sync');
    if (navigator.onLine) {
      await flushQueue();
    } else {
      pushToast('Saved locally — will sync when back online.', 'warn');
    }
    return { queued: true };
  }

  inFlightRequests++;
  store.syncStatus = 'syncing';
  store.syncError = null;
  emit('sync');

  try {
    const res = await executeMutation(op);
    if (res?.state) {
      applyServerState(res.state);
    }
    if (res?.bundle && payload?.projectId) {
      applyProjectScriptsBundle(payload.projectId, res.bundle);
    }
    store.syncStatus = 'live';
    store.syncError = null;
    emit('all');
    return res;
  } catch (err) {
    if (err instanceof ApiError && err.isNetwork) {
      // Queue for automatic retry when connection returns
      store.queue.push(op);
      persistQueue();
      store.syncStatus = 'offline';
      store.syncError = 'Offline — queued locally';
      emit('sync');
      pushToast('Offline — change queued for sync.', 'warn', {
        label: 'Retry now',
        onClick: () => flushQueue(),
      });
      return { queued: true };
    }
    // Business / validation error (e.g. 403 self-approval or 400 validation) — resync authoritative state
    store.syncStatus = 'error';
    store.syncError = err.message || 'Could not save change';
    pushToast(err.message || 'Could not save change.', 'error', {
      label: 'Refresh',
      onClick: () => pullState(true),
    });
    await pullState(true);
    return { error: err.message };
  } finally {
    inFlightRequests = Math.max(0, inFlightRequests - 1);
    if (inFlightRequests === 0 && store.queue.length === 0 && store.syncStatus === 'syncing') {
      store.syncStatus = 'live';
      emit('sync');
    }
  }
}

export async function flushQueue() {
  if (flushing || store.queue.length === 0) return;
  if (!navigator.onLine) {
    store.syncStatus = 'offline';
    emit('sync');
    return;
  }
  flushing = true;
  store.syncStatus = 'syncing';
  store.syncError = null;
  emit('sync');

  let syncedCount = 0;
  try {
    while (store.queue.length > 0) {
      const nextOp = store.queue[0];
      try {
        const res = await executeMutation(nextOp);
        store.queue.shift();
        persistQueue();
        syncedCount++;
        if (res?.state) {
          applyServerState(res.state);
        }
        if (res?.bundle && nextOp.payload?.projectId) {
          applyProjectScriptsBundle(nextOp.payload.projectId, res.bundle);
        }
      } catch (err) {
        if (err instanceof ApiError && err.isNetwork) {
          store.syncStatus = 'offline';
          store.syncError = 'Still offline — waiting to sync';
          emit('sync');
          return;
        }
        // Drop invalid/rejected op so it doesn't poison the queue forever
        store.queue.shift();
        persistQueue();
        pushToast(`Skipped queued change: ${err.message}`, 'error');
      }
    }
    store.syncStatus = 'live';
    store.syncError = null;
    if (syncedCount > 0) {
      pushToast(`Synced ${syncedCount} queued change${syncedCount === 1 ? '' : 's'}.`, 'success');
    }
    emit('all');
  } finally {
    flushing = false;
  }
}

export async function pullState(forceRender = false) {
  if (!navigator.onLine) {
    store.syncStatus = 'offline';
    emit('sync');
    return false;
  }
  // First flush any pending local changes so D1 receives them before we overwrite cache
  if (store.queue.length > 0) {
    await flushQueue();
    if (store.queue.length > 0) return false;
  }
  if (inFlightRequests > 0) return false;

  try {
    const data = await api.getState();
    const prevHash = JSON.stringify({ p: store.projects, m: store.members, a: store.activity.slice(0, 10) });
    applyServerState(data);
    store.syncStatus = 'live';
    store.syncError = null;
    const nextHash = JSON.stringify({ p: store.projects, m: store.members, a: store.activity.slice(0, 10) });
    if (forceRender || (prevHash !== nextHash && !isTypingInTextInput())) {
      emit('all');
    } else {
      emit('sync');
    }
    return true;
  } catch (err) {
    store.syncStatus = err instanceof ApiError && err.isNetwork ? 'offline' : 'error';
    store.syncError = err.message || 'Sync unavailable';
    emit('sync');
    return false;
  }
}

export async function migrateLegacyDataToServer() {
  if (!store.legacyData) return { imported: 0 };
  store.syncStatus = 'syncing';
  emit('sync');
  try {
    const res = await api.migrateLegacy(store.legacyData, store.actor || 'D');
    if (res?.state) applyServerState(res.state);
    store.syncStatus = 'live';
    emit('all');
    pushToast(
      res.imported > 0
        ? `Imported ${res.imported} legacy project${res.imported === 1 ? '' : 's'} into shared backend.`
        : 'All legacy projects are already present in the shared backend.',
      'success'
    );
    return res;
  } catch (err) {
    store.syncStatus = 'error';
    emit('sync');
    pushToast(err.message || 'Legacy import failed.', 'error');
    return { error: err.message };
  }
}

export async function loadProjectScripts(projectId) {
  if (!projectId) return null;
  if (store.scriptModal?.projectId === projectId) {
    store.scriptModal.loading = true;
    store.scriptModal.error = null;
    emit('modal');
  }
  try {
    const bundle = await api.getProjectScripts(projectId);
    applyProjectScriptsBundle(projectId, bundle);

    const local = getLocalWip(projectId);
    const cloud = bundle.wip;

    if (local && local.dirty && local.content && local.content.trim()) {
      // Check for concurrent teammate cloud edit newer than our local edit
      if (
        cloud &&
        cloud.content &&
        cloud.content.trim() &&
        cloud.content !== local.content &&
        cloud.updatedBy &&
        local.updatedBy &&
        cloud.updatedBy !== local.updatedBy &&
        new Date(cloud.updatedAt).getTime() > new Date(local.updatedAt).getTime()
      ) {
        if (store.scriptModal?.projectId === projectId) {
          store.scriptModal.conflictWip = cloud;
        }
      } else {
        // Local crash buffer is authoritative — flush it cleanly to cloud
        if (store.scriptModal?.projectId === projectId && !store.scriptModal.recoveredNotice) {
          store.scriptModal.recoveredNotice = 'Recovered your unsynced edits from this device.';
        }
        flushWipToCloud(projectId);
      }
    } else if (cloud && cloud.content && cloud.content.trim()) {
      // Hydrate local working copy from cloud WIP
      saveLocalWipImmediate(projectId, {
        content: cloud.content,
        changeNote: cloud.changeNote || '',
        sourceFilename: cloud.sourceFilename || null,
        baseVersion: cloud.baseVersion || 0,
        updatedBy: cloud.updatedBy || 'D',
        updatedAt: cloud.updatedAt || new Date().toISOString(),
        cloudSavedAt: cloud.updatedAt || new Date().toISOString(),
        dirty: false,
        saveState: 'saved',
      });
    }

    if (store.scriptModal?.projectId === projectId) {
      store.scriptModal.loading = false;
      if (store.scriptModal.mode === 'reader' && !store.scriptModal.selectedDraftId) {
        store.scriptModal.selectedDraftId = bundle.drafts?.[0]?.id || (cloud?.content ? 'wip' : null);
      }
      emit('modal');
    }
    return bundle;
  } catch (err) {
    if (store.scriptModal?.projectId === projectId) {
      store.scriptModal.loading = false;
      store.scriptModal.error = err.message || 'Working from cached scripts (offline).';
      emit('modal');
    }
    return null;
  }
}

export function scheduleWipCloudSync(projectId, delayMs = 2000) {
  if (!projectId) return;
  if (wipTimers.has(projectId)) {
    clearTimeout(wipTimers.get(projectId));
  }
  const timer = setTimeout(() => {
    wipTimers.delete(projectId);
    flushWipToCloud(projectId);
  }, delayMs);
  wipTimers.set(projectId, timer);
}

export async function flushWipToCloud(projectId, { keepalive = false } = {}) {
  if (!projectId) return false;
  if (wipTimers.has(projectId)) {
    clearTimeout(wipTimers.get(projectId));
    wipTimers.delete(projectId);
  }
  const local = getLocalWip(projectId);
  if (!local || !local.dirty) return true;
  if (!local.content || !local.content.trim()) return true;

  if (!navigator.onLine) {
    saveLocalWipImmediate(projectId, { saveState: 'offline' });
    emit('script-status');
    return false;
  }
  if (wipInFlight.has(projectId) && !keepalive) return false;

  wipInFlight.add(projectId);
  saveLocalWipImmediate(projectId, { saveState: 'saving' });
  emit('script-status');

  const actor = store.actor && store.actor !== 'VIEWER' ? store.actor : local.updatedBy || 'D';
  try {
    const res = await api.saveScriptWip(
      projectId,
      {
        content: local.content,
        changeNote: local.changeNote || '',
        sourceFilename: local.sourceFilename || null,
        baseVersion: local.baseVersion || 0,
      },
      actor,
      { keepalive }
    );
    if (res?.wip) {
      markLocalWipSynced(projectId, res.wip);
      // Update scriptBundles wip without clobbering modal textarea
      const existingBundle = store.scriptBundles[projectId];
      if (existingBundle) {
        applyProjectScriptsBundle(projectId, { ...existingBundle, wip: res.wip });
      }
    }
    emit('script-status');
    return true;
  } catch (err) {
    const isOffline = err instanceof ApiError && err.isNetwork;
    saveLocalWipImmediate(projectId, { saveState: isOffline ? 'offline' : 'error' });
    emit('script-status');
    return false;
  } finally {
    wipInFlight.delete(projectId);
  }
}

export function flushAllDirtyWips({ keepalive = false } = {}) {
  for (const [projectId, entry] of Object.entries(store.localWipMap || {})) {
    if (entry && entry.dirty && entry.content && entry.content.trim()) {
      flushWipToCloud(projectId, { keepalive });
    }
  }
}

export function startSyncLoop() {
  if (pollTimer) clearInterval(pollTimer);
  if (liveHighlightTimer) clearInterval(liveHighlightTimer);
  pullState(true);

  pollTimer = setInterval(() => {
    if (!document.hidden) {
      pullState(false);
    }
  }, POLL_INTERVAL_MS);

  // Diffed 4s poll while Script Reader is open: updates highlight without re-rendering modal
  liveHighlightTimer = setInterval(() => {
    if (
      document.hidden ||
      !navigator.onLine ||
      store.scriptModal?.mode !== 'reader' ||
      !store.scriptModal.projectId ||
      store.scriptModal.storyboarding ||
      isTypingInTextInput()
    ) {
      return;
    }
    const projectId = store.scriptModal.projectId;
    const prev = getProjectScriptBundle(projectId);
    const prevHl = prev.highlight || null;
    const prevSig = prevHl
      ? `${prevHl.updatedAt}|${prevHl.active ? 1 : 0}|${prevHl.scrollRatio}|${prevHl.startPct}|${prevHl.endPct}|${prevHl.draftId || ''}`
      : '';
    const prevDrafts = prev.drafts?.length || 0;
    const prevNotes = prev.notes?.length || 0;

    api
      .getProjectScripts(projectId)
      .then((bundle) => {
        if (store.scriptModal?.mode !== 'reader' || store.scriptModal.projectId !== projectId || store.scriptModal.storyboarding) {
          return;
        }
        const nextHl = bundle.highlight || null;
        const nextSig = nextHl
          ? `${nextHl.updatedAt}|${nextHl.active ? 1 : 0}|${nextHl.scrollRatio}|${nextHl.startPct}|${nextHl.endPct}|${nextHl.draftId || ''}`
          : '';
        const nextDrafts = bundle.drafts?.length || 0;
        const nextNotes = bundle.notes?.length || 0;
        if (nextDrafts !== prevDrafts || nextNotes !== prevNotes) {
          applyProjectScriptsBundle(projectId, bundle);
          emit('modal');
        } else if (nextSig !== prevSig) {
          applyProjectScriptsBundle(projectId, bundle);
          emit('storyboard-highlight');
        }
      })
      .catch(() => {
        // ignore transient poll errors
      });
  }, 4_000);

  window.addEventListener('online', () => {
    pushToast('Connection restored — syncing shared data.', 'info');
    flushAllDirtyWips({ keepalive: false });
    flushQueue().then(() => pullState(true));
  });

  window.addEventListener('offline', () => {
    store.syncStatus = 'offline';
    emit('sync');
    emit('script-status');
    pushToast('You are offline — changes will save locally and sync automatically.', 'warn');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushAllDirtyWips({ keepalive: true });
    } else {
      pullState(false);
    }
  });

  window.addEventListener('pagehide', () => {
    flushAllDirtyWips({ keepalive: true });
  });
}
