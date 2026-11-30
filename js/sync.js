/**
 * Synchronization Engine — D1 primary truth, optimistic local queue, 45s auto-refresh,
 * focus-safe reconciliation, and automatic offline-to-online flush.
 */

import { api, ApiError } from './api.js';
import { POLL_INTERVAL_MS } from './config.js';
import {
  applyServerState,
  emit,
  persistQueue,
  pushToast,
  store,
} from './state.js';
import { makeClientId } from './utils.js';

let pollTimer = null;
let flushing = false;
let inFlightRequests = 0;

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

export function startSyncLoop() {
  if (pollTimer) clearInterval(pollTimer);
  pullState(true);

  pollTimer = setInterval(() => {
    if (!document.hidden) {
      pullState(false);
    }
  }, POLL_INTERVAL_MS);

  window.addEventListener('online', () => {
    pushToast('Connection restored — syncing shared data.', 'info');
    flushQueue().then(() => pullState(true));
  });

  window.addEventListener('offline', () => {
    store.syncStatus = 'offline';
    emit('sync');
    pushToast('You are offline — changes will save locally and sync automatically.', 'warn');
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      pullState(false);
    }
  });
}
