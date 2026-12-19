/**
 * The Lab — Main Application Shell, Event Delegation & Scoped DOM Patching
 */

import { api } from './api.js';
import { setApiBaseUrlOverride } from './config.js';
import { canShowInstallButton, initPWA, pwaState, triggerInstall } from './pwa.js';
import { computeLeaderboard, pendingReviewsForActor } from './scoring.js';
import {
  countWords,
  estimateRuntimeLabel,
  parseScriptBlocks,
  renderFormattedScriptHtml,
  renderRawScriptHtml,
  validateScriptContent,
  validateScriptFile,
} from './scriptParser.js';
import {
  applyProjectScriptsBundle,
  clearLocalWip,
  emit,
  findProject,
  findSector,
  findTask,
  getLocalWip,
  getNow,
  getProjectScriptBundle,
  isViewer,
  markScriptVersionViewed,
  openProject,
  optimisticAddScriptNote,
  optimisticAddTask,
  optimisticCreateProject,
  optimisticDeleteProject,
  optimisticDeleteScriptNote,
  optimisticDeleteTask,
  optimisticPublishScriptDraft,
  optimisticRejectSector,
  optimisticSetSectorStatus,
  optimisticSubmitSector,
  optimisticToggleApproval,
  optimisticToggleScriptNote,
  optimisticToggleTask,
  optimisticUpdateProject,
  optimisticWithdrawSector,
  persistOpenDays,
  pushToast,
  saveLocalWipImmediate,
  setActor,
  setDevMode,
  setView,
  store,
  subscribe,
} from './state.js';
import {
  dispatchMutation,
  flushAllDirtyWips,
  flushQueue,
  flushWipToCloud,
  loadProjectScripts,
  migrateLegacyDataToServer,
  pullState,
  scheduleWipCloudSync,
  startSyncLoop,
} from './sync.js';
import { esc, fmtRelativeTime, makeClientId, todayIso } from './utils.js';

import { renderActivity } from './views/activity.js';
import { renderCalendar } from './views/calendar.js';
import { renderDashboard } from './views/dashboard.js';
import { renderLeaderboard } from './views/leaderboard.js';
import { renderNotifications } from './views/notifications.js';
import { renderProjectDetail, renderSectorCard } from './views/projectDetail.js';
import { renderProjects } from './views/projects.js';
import { getEffectiveStudioContent, getStudioSaveStatusMeta, renderScriptModal } from './views/scriptModals.js';
import { renderSettings } from './views/settings.js';

const $ = (sel) => document.querySelector(sel);

const VIEW_TITLES = {
  dashboard: 'Production Control',
  projects: 'Projects & Archive',
  project: 'Project Control',
  calendar: 'Production Calendar',
  leaderboard: 'GOAT Leaderboard',
  notifications: 'Review Queue',
  activity: 'Activity Audit Log',
  settings: 'Crew & System Setup',
};

function renderSyncBadge() {
  const el = $('#sync-indicator');
  if (!el) return;
  const q = store.queue.length;
  let cls = 'sync-live';
  let text = store.backendMode === 'd1' ? 'LIVE · D1 synced' : 'LIVE · Shared';

  if (store.syncStatus === 'connecting') {
    cls = 'sync-syncing';
    text = 'SYNCING · Connecting';
  } else if (store.syncStatus === 'syncing') {
    cls = 'sync-syncing';
    text = q > 0 ? `SYNCING · ${q} pending` : 'SYNCING';
  } else if (store.syncStatus === 'offline') {
    cls = 'sync-offline';
    text = q > 0 ? `OFFLINE · ${q} queued` : 'OFFLINE · Local cache';
  } else if (store.syncStatus === 'error') {
    cls = 'sync-error';
    text = store.syncError ? `SYNC ERROR · Retry` : 'SYNC ERROR';
  }

  el.className = `sync-pill ${cls}`;
  el.innerHTML = `<span class="sync-dot" aria-hidden="true"></span><span>${esc(text)}</span>`;
  el.title = store.lastSyncAt ? `Last synced ${new Date(store.lastSyncAt).toLocaleTimeString()}` : 'Click to sync now';
}

function renderSidebar() {
  const nav = $('#sidebar-nav');
  if (!nav) return;
  const activeCount = store.projects.filter((p) => p.status !== 'archived').length;
  const { myPending } = pendingReviewsForActor(store.projects, store.members, store.actor);
  const board = computeLeaderboard(store.projects, store.members, 'all', getNow().getTime());
  const goat = board.find((r) => r.isGoat);

  const items = [
    { id: 'dashboard', label: 'Dashboard', count: '' },
    { id: 'projects', label: 'Projects', count: activeCount ? String(activeCount) : '' },
    { id: 'calendar', label: 'Calendar', count: '' },
    { id: 'leaderboard', label: 'GOAT Board', count: goat ? goat.code : '' },
    { id: 'notifications', label: 'Reviews', count: myPending.length ? String(myPending.length) : '', alert: myPending.length > 0 },
    { id: 'activity', label: 'Activity', count: '' },
    { id: 'settings', label: 'Crew & Setup', count: store.legacyData ? '!' : '' },
  ];

  nav.innerHTML = items
    .map((item) => {
      const active = store.view === item.id || (item.id === 'projects' && store.view === 'project');
      return `
        <button
          type="button"
          class="nav-item ${active ? 'is-active' : ''}"
          data-action="nav"
          data-view="${item.id}"
          aria-current="${active ? 'page' : 'false'}"
        >
          <span>${esc(item.label)}</span>
          ${item.count ? `<span class="nav-count tabular ${item.alert ? 'is-alert' : ''}">${esc(item.count)}</span>` : ''}
        </button>`;
    })
    .join('');

  // Crew quick switcher in sidebar footer
  const crewEl = $('#sidebar-crew');
  if (crewEl) {
    const activeMembers = store.members.filter((m) => m.active);
    crewEl.innerHTML = `
      <div class="crew-switch-label">Acting as</div>
      <div class="crew-switch-grid">
        ${activeMembers
          .map(
            (m) => `
          <button
            type="button"
            class="crew-btn ${store.actor === m.code ? 'is-active' : ''}"
            data-action="select-actor"
            data-actor="${esc(m.code)}"
            title="${esc(m.displayName)} (${esc(m.roleLabel)})"
          >${esc(m.code)}</button>`
          )
          .join('')}
        <button
          type="button"
          class="crew-btn crew-viewer ${store.actor === 'VIEWER' ? 'is-active' : ''}"
          data-action="select-actor"
          data-actor="VIEWER"
          title="Read-only viewer mode"
        >View</button>
      </div>`;
  }

  // Mobile nav drawer state
  const shell = $('#app-shell');
  if (shell) {
    shell.classList.toggle('nav-open', Boolean(store.mobileNavOpen));
  }
}

function renderTopBar() {
  const titleEl = $('#topbar-title');
  if (titleEl) {
    if (store.view === 'project') {
      const p = findProject(store.activeProjectId);
      titleEl.textContent = p ? `Projects / Project ${String(p.no).padStart(2, '0')}` : 'Project Control';
    } else {
      titleEl.textContent = VIEW_TITLES[store.view] || 'Production Control';
    }
  }

  const installBtn = $('#topbar-install');
  if (installBtn) {
    const show = canShowInstallButton();
    installBtn.hidden = !show;
    installBtn.textContent = pwaState.isIOS ? 'Install iOS' : 'Install App';
  }

  const actorTag = $('#topbar-actor');
  if (actorTag) {
    actorTag.textContent = store.actor ? (store.actor === 'VIEWER' ? 'Viewer' : `Crew ${store.actor}`) : 'Select crew';
  }

  renderSyncBadge();
}

function renderMainView() {
  const main = $('#main-view');
  if (!main) return;

  let html = '';
  switch (store.view) {
    case 'dashboard':
      html = renderDashboard();
      break;
    case 'projects':
      html = renderProjects();
      break;
    case 'project':
      html = renderProjectDetail();
      break;
    case 'calendar':
      html = renderCalendar();
      break;
    case 'leaderboard':
      html = renderLeaderboard();
      break;
    case 'notifications':
      html = renderNotifications();
      break;
    case 'activity':
      html = renderActivity();
      break;
    case 'settings':
      html = renderSettings();
      break;
    default:
      html = renderDashboard();
  }
  main.innerHTML = html;
}

/**
 * Targeted DOM patch for a single sector card inside Project Control
 * so toggling/adding tasks does not wipe scroll position or sibling inputs.
 */
function patchSectorCard(sectorId, focusDayIndex = null) {
  if (store.view !== 'project') {
    renderMainView();
    return;
  }
  const found = findSector(sectorId);
  const existing = document.querySelector(`.sector-card[data-sector-id="${CSS.escape(sectorId)}"]`);
  if (!found || !existing) {
    renderMainView();
    return;
  }
  const temp = document.createElement('div');
  temp.innerHTML = renderSectorCard(found.project, found.sector, getNow()).trim();
  const nextEl = temp.firstElementChild;
  if (nextEl) {
    existing.replaceWith(nextEl);
  }
  // Also refresh sidebar counts & top bar
  renderSidebar();
  if (focusDayIndex !== null) {
    const input = document.querySelector(
      `.sector-card[data-sector-id="${CSS.escape(sectorId)}"] form[data-day-index="${focusDayIndex}"] input[name="title"]`
    );
    if (input) input.focus();
  }
}

function renderToasts() {
  const el = $('#toast-stack');
  if (!el) return;
  el.innerHTML = store.toasts
    .map(
      (t) => `
      <div class="toast tone-${esc(t.tone)}" role="status">
        <span>${esc(t.message)}</span>
        ${t.action ? `<button type="button" class="btn-link" data-action="toast-act" data-toast-id="${esc(t.id)}">${esc(t.action.label)}</button>` : ''}
      </div>`
    )
    .join('');
}

function renderModals() {
  const root = $('#modal-root');
  if (!root) return;

  if (store.showIdentityModal) {
    const activeMembers = store.members.filter((m) => m.active);
    root.innerHTML = `
      <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="id-modal-title">
        <div class="panel modal-card">
          <div class="hazard"></div>
          <h2 id="id-modal-title" style="margin-top:16px">Who is working in The Lab?</h2>
          <p class="muted">Select your crew identity so tasks, submissions, and peer star approvals are attributed accurately. You can switch anytime.</p>
          <div class="identity-grid">
            ${activeMembers
              .map(
                (m) => `
              <button type="button" class="id-choice" data-action="select-actor" data-actor="${esc(m.code)}">
                <strong>${esc(m.code)}</strong>
                <span>${esc(m.displayName !== m.code ? m.displayName : `Incharge ${m.code}`)}</span>
                <em class="muted">${esc(m.roleLabel)}</em>
              </button>`
              )
              .join('')}
            <button type="button" class="id-choice is-viewer" data-action="select-actor" data-actor="VIEWER">
              <strong>VIEWER</strong>
              <span>Read-only mode</span>
              <em class="muted">Inspect progress &amp; GOAT board</em>
            </button>
          </div>
        </div>
      </div>`;
    return;
  }

  if (store.confirmModal) {
    const m = store.confirmModal;
    root.innerHTML = `
      <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <div class="panel modal-card">
          <h2 id="confirm-title">${esc(m.title)}</h2>
          <p class="muted">${esc(m.message)}</p>
          <div class="modal-actions">
            <button type="button" class="btn-ghost" data-action="modal-cancel">Cancel</button>
            <button type="button" class="${m.danger ? 'btn-danger' : 'btn-go'}" data-action="modal-confirm">${esc(m.confirmLabel || 'Confirm')}</button>
          </div>
        </div>
      </div>`;
    return;
  }

  if (store.iosInstallModal) {
    root.innerHTML = `
      <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="ios-title">
        <div class="panel modal-card">
          <h2 id="ios-title">Install The Lab on iPhone / iPad</h2>
          <p class="muted">Safari does not show an automatic install banner. Follow these two steps:</p>
          <ol class="ios-steps">
            <li>Tap the <strong>Share</strong> button in Safari's toolbar.</li>
            <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
          </ol>
          <div class="modal-actions">
            <button type="button" class="btn-go" data-action="modal-cancel">Got it</button>
          </div>
        </div>
      </div>`;
    return;
  }

  if (store.scriptModal) {
    // Never clobber an actively focused script textarea during background fetches unless a conflict needs resolution
    const activeEl = document.activeElement;
    if (
      store.scriptModal.mode === 'studio' &&
      activeEl &&
      (activeEl.id === 'script-editor-textarea' || activeEl.id === 'script-change-note') &&
      !store.scriptModal.conflictWip
    ) {
      renderScriptStatusBar();
      return;
    }
    const prevSheet = $('#script-reader-sheet');
    const isSameProject = lastReaderProjectId === store.scriptModal.projectId;
    const isSameDraft = isSameProject && lastReaderDraftId === (store.scriptModal.selectedDraftId || '');
    const isSameFormat = isSameProject && lastReaderFormat === (store.scriptModal.readerFormat || 'formatted');
    const isSameSize = isSameProject && lastReaderSize === (store.scriptModal.readerSize || 'm');
    let savedScrollTop = null;
    let savedScrollRatio = null;
    if (prevSheet && store.scriptModal.mode === 'reader' && isSameProject) {
      const maxS = Math.max(1, prevSheet.scrollHeight - (prevSheet.clientHeight || 400));
      savedScrollTop = prevSheet.scrollTop;
      savedScrollRatio = Math.max(0, Math.min(1, prevSheet.scrollTop / maxS));
    }

    root.innerHTML = renderScriptModal();
    if (store.scriptModal.mode === 'reader') {
      const newSheet = $('#script-reader-sheet');
      const bundle = getProjectScriptBundle(store.scriptModal.projectId);
      lastReaderProjectId = store.scriptModal.projectId;
      lastReaderDraftId = store.scriptModal.selectedDraftId || '';
      lastReaderFormat = store.scriptModal.readerFormat || 'formatted';
      lastReaderSize = store.scriptModal.readerSize || 'm';

      if (newSheet && savedScrollTop !== null && isSameDraft) {
        const restorePos = () => {
          if (isSameFormat && isSameSize) {
            newSheet.scrollTop = savedScrollTop;
          } else {
            const maxS = Math.max(0, newSheet.scrollHeight - (newSheet.clientHeight || 400));
            newSheet.scrollTop = Math.round(savedScrollRatio * maxS);
          }
          if (store.scriptModal?.storyboarding) {
            captureHighlightFromSheet(newSheet);
          } else if (bundle.highlight) {
            applyStoryboardHighlightToSheet(bundle.highlight, { autoScroll: false });
          }
        };
        restorePos();
        requestAnimationFrame(restorePos);
      } else if (bundle.highlight) {
        requestAnimationFrame(() =>
          applyStoryboardHighlightToSheet(bundle.highlight, {
            autoScroll: store.scriptModal?.sbFollow !== false && !store.scriptModal?.storyboarding,
          })
        );
      }
      bindReaderStoryboardingScroll();
    } else {
      lastReaderProjectId = null;
      lastReaderDraftId = '';
      lastReaderFormat = '';
      lastReaderSize = '';
    }
    return;
  }

  root.innerHTML = '';
}

let sbSaveTimer = null;
let sbSaveSeq = 0;
let lastReaderProjectId = null;
let lastReaderDraftId = '';
let lastReaderFormat = '';
let lastReaderSize = '';

function captureHighlightFromSheet(sheet) {
  const totalH = Math.max(1, sheet.scrollHeight);
  const viewH = sheet.clientHeight || 400;
  const maxScroll = Math.max(1, totalH - viewH);
  const scrollRatio = Math.max(0, Math.min(1, sheet.scrollTop / maxScroll));
  const bandTop = sheet.scrollTop + viewH * 0.18;
  const bandBottom = sheet.scrollTop + viewH * 0.56;
  const startPct = Math.max(0, Math.min(1, bandTop / totalH));
  const endPct = Math.max(startPct, Math.min(1, bandBottom / totalH));

  let excerpt = '';
  const items = sheet.querySelectorAll('.scr-sb-item');
  const sheetRect = sheet.getBoundingClientRect();
  for (const el of items) {
    const r = el.getBoundingClientRect();
    const top = r.top - sheetRect.top + sheet.scrollTop;
    const bottom = top + r.height;
    if (bottom >= bandTop && top <= bandBottom) {
      el.classList.add('is-sb-highlighted');
      if (!excerpt) {
        excerpt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      }
    } else {
      el.classList.remove('is-sb-highlighted');
    }
  }
  return { scrollRatio, startPct, endPct, excerpt };
}

function renderStoryboardBarDom(modal, hl) {
  const bar = $('#scr-sb-bar');
  if (!bar) return;
  if (modal.storyboarding) {
    bar.hidden = false;
    bar.classList.add('is-live');
    bar.innerHTML = `
      <div class="scr-sb-info">
        <span class="scr-sb-pill">🎬 STORYBOARDING LIVE</span>
        <span class="muted">Scroll the script (Formatted or Raw) — your highlighted portion syncs live to the team.</span>
      </div>`;
    return;
  }
  if (!hl) {
    bar.hidden = true;
    bar.classList.remove('is-live');
    bar.innerHTML = '';
    return;
  }
  bar.hidden = false;
  bar.classList.toggle('is-live', Boolean(hl.active));
  const followOn = modal.sbFollow !== false;
  const rel = hl.updatedAt ? fmtRelativeTime(hl.updatedAt, Date.now()) : '';
  const bundle = getProjectScriptBundle(modal.projectId);
  const diffDraft =
    hl.draftId &&
    modal.selectedDraftId &&
    hl.draftId !== modal.selectedDraftId &&
    (hl.draftId === 'wip' || bundle.drafts.some((d) => d.id === hl.draftId));
  const diffDraftObj = diffDraft && hl.draftId !== 'wip' ? bundle.drafts.find((d) => d.id === hl.draftId) : null;
  const diffDraftLabel = hl.draftId === 'wip' ? 'Working edits' : diffDraftObj ? `Draft ${diffDraftObj.version}` : '';
  bar.innerHTML = `
    <div class="scr-sb-info">
      <span class="scr-sb-pill">${hl.active ? `🎬 ${esc(hl.updatedBy)} IS STORYBOARDING` : `📌 LAST MARK · ${esc(hl.updatedBy)}`}</span>
      ${hl.excerpt ? `<span class="scr-sb-excerpt">"${esc(hl.excerpt)}"</span>` : ''}
      ${rel ? `<span class="muted tabular">· ${esc(rel)}</span>` : ''}
    </div>
    <div class="scr-sb-actions">
      ${
        diffDraft
          ? `<button type="button" class="btn-go-sm" data-action="switch-sb-draft" data-draft-id="${esc(hl.draftId)}">Switch to ${esc(diffDraftLabel)}</button>`
          : ''
      }
      ${
        hl.active
          ? `<button type="button" class="${followOn ? 'btn-go-sm' : 'btn-ghost-sm'}" data-action="toggle-sb-follow">${followOn ? 'Following Live' : 'Follow Live: Off'}</button>`
          : ''
      }
      <button type="button" class="btn-ghost-sm" data-action="jump-sb-highlight">Jump to Highlight</button>
      ${!isViewer() ? `<button type="button" class="btn-link" data-action="clear-sb-highlight">Clear</button>` : ''}
    </div>`;
}

function applyStoryboardHighlightToSheet(hl, { autoScroll = false } = {}) {
  const modal = store.scriptModal;
  if (!modal || modal.mode !== 'reader') return;
  renderStoryboardBarDom(modal, hl);
  const sheet = $('#script-reader-sheet');
  if (!sheet || !hl) return;

  const totalH = Math.max(1, sheet.scrollHeight);
  const bandTop = hl.startPct * totalH;
  const bandBottom = hl.endPct * totalH;
  const sheetRect = sheet.getBoundingClientRect();

  for (const el of sheet.querySelectorAll('.scr-sb-item')) {
    const r = el.getBoundingClientRect();
    const top = r.top - sheetRect.top + sheet.scrollTop;
    const bottom = top + r.height;
    el.classList.toggle('is-sb-highlighted', bottom >= bandTop && top <= bandBottom);
  }

  if (autoScroll) {
    const maxScroll = Math.max(0, totalH - (sheet.clientHeight || 400));
    sheet.scrollTo({ top: Math.round(hl.scrollRatio * maxScroll), behavior: 'smooth' });
  }
}

function saveStoryboardHighlightNow(modal, activeFlag, { keepalive = false } = {}) {
  const sheet = $('#script-reader-sheet');
  if (!modal || !sheet || sheet.clientHeight === 0) return;
  const seq = ++sbSaveSeq;
  const projectId = modal.projectId;
  const captured = captureHighlightFromSheet(sheet);
  const payload = {
    draftId: modal.selectedDraftId || null,
    ...captured,
    active: Boolean(activeFlag),
  };
  const bundle = getProjectScriptBundle(projectId);
  applyProjectScriptsBundle(projectId, {
    ...bundle,
    highlight: {
      projectId,
      ...payload,
      updatedBy: store.actor || 'D',
      updatedAt: new Date().toISOString(),
    },
  });
  api
    .saveStoryboardHighlight(projectId, payload, store.actor || 'D', { keepalive })
    .then((res) => {
      if (seq === sbSaveSeq) {
        applyProjectScriptsBundle(projectId, res);
      }
    })
    .catch(() => {
      // ignore transient errors while scrolling
    });
}

function bindReaderStoryboardingScroll() {
  const modal = store.scriptModal;
  const sheet = $('#script-reader-sheet');
  if (!modal || !sheet || !modal.storyboarding) return;
  if (sheet.dataset.sbBound === '1') return;
  sheet.dataset.sbBound = '1';

  captureHighlightFromSheet(sheet);
  sheet.addEventListener(
    'scroll',
    () => {
      if (!store.scriptModal?.storyboarding) return;
      captureHighlightFromSheet(sheet);
      clearTimeout(sbSaveTimer);
      sbSaveTimer = setTimeout(() => {
        if (store.scriptModal?.storyboarding) {
          saveStoryboardHighlightNow(store.scriptModal, true);
        }
      }, 450);
    },
    { passive: true }
  );
}

function renderScriptStatusBar() {
  const modal = store.scriptModal;
  if (!modal || modal.mode !== 'studio') return;
  const projectId = modal.projectId;
  const localWip = getLocalWip(projectId);
  const bundle = getProjectScriptBundle(projectId);
  const saveMeta = getStudioSaveStatusMeta(localWip, bundle.wip);
  const statusEl = $('#script-autosave-status');
  if (statusEl) {
    statusEl.className = `scr-save-status tone-${saveMeta.tone}`;
    statusEl.textContent = saveMeta.label;
  }
  const textarea = $('#script-editor-textarea');
  const wordEl = $('#script-word-meta');
  if (wordEl && textarea) {
    const wc = countWords(textarea.value);
    wordEl.textContent = `${wc.toLocaleString()} words · ${estimateRuntimeLabel(wc)} est.`;
  }
}

function renderReaderSearchResultsOnly() {
  const modal = store.scriptModal;
  if (!modal || modal.mode !== 'reader') return;
  const bundle = getProjectScriptBundle(modal.projectId);
  const localWip = getLocalWip(modal.projectId);
  let text = '';
  if (modal.selectedDraftId === 'wip') {
    text = localWip?.content || bundle.wip?.content || '';
  } else {
    const draft = bundle.drafts.find((d) => d.id === modal.selectedDraftId) || bundle.drafts[0];
    text = draft ? draft.content : localWip?.content || bundle.wip?.content || '';
  }
  const query = modal.searchQuery || '';
  const rendered =
    modal.readerFormat === 'raw'
      ? renderRawScriptHtml(text, { query, escFn: esc })
      : renderFormattedScriptHtml(parseScriptBlocks(text), { query, escFn: esc });
  const sheet = $('#script-reader-sheet');
  if (sheet) {
    sheet.innerHTML = rendered.html;
    if (modal.storyboarding) {
      captureHighlightFromSheet(sheet);
    } else if (bundle.highlight) {
      applyStoryboardHighlightToSheet(bundle.highlight, { autoScroll: false });
    }
  }
  const countEl = $('#script-search-count');
  if (countEl) {
    countEl.textContent = query.trim() ? `${rendered.matchCount} match${rendered.matchCount === 1 ? '' : 'es'}` : '';
  }
}

function getActiveReaderScript() {
  const modal = store.scriptModal;
  if (!modal) return null;
  const bundle = getProjectScriptBundle(modal.projectId);
  const localWip = getLocalWip(modal.projectId);
  if (modal.selectedDraftId === 'wip') {
    const content = localWip?.content || bundle.wip?.content || '';
    return content ? { content, label: 'working' } : null;
  }
  const draft = bundle.drafts.find((d) => d.id === modal.selectedDraftId) || bundle.drafts[0];
  if (draft) return { content: draft.content, label: `draft-v${draft.version}` };
  const fallback = localWip?.content || bundle.wip?.content || '';
  return fallback ? { content: fallback, label: 'working' } : null;
}

function openScriptStudioModal(projectId, tab = 'write') {
  if (!projectId) return;
  if (isViewer()) {
    pushToast('Switch out of Viewer mode to write or upload scripts.', 'warn');
    return;
  }
  if (store.scriptModal?.mode === 'reader' && store.scriptModal.storyboarding) {
    clearTimeout(sbSaveTimer);
    saveStoryboardHighlightNow(store.scriptModal, false, { keepalive: true });
    store.scriptModal.storyboarding = false;
  }
  const bundle = getProjectScriptBundle(projectId);
  const localWip = getLocalWip(projectId);
  store.scriptModal = {
    mode: 'studio',
    projectId,
    tab,
    selectedDraftId: bundle.drafts?.[0]?.id || null,
    readerFormat: 'formatted',
    readerSize: 'm',
    searchQuery: '',
    mobilePane: 'script',
    loading: false,
    error: null,
    conflictWip: null,
    recoveredNotice: localWip?.dirty && localWip?.content?.trim() ? 'Auto-saved working edits loaded from this device.' : null,
  };
  renderModals();
  if (tab === 'write') {
    requestAnimationFrame(() => {
      const ta = $('#script-editor-textarea');
      if (ta) {
        ta.focus();
        if (typeof localWip?.cursorPos === 'number') {
          const pos = Math.min(localWip.cursorPos, ta.value.length);
          ta.setSelectionRange(pos, pos);
        }
      }
    });
  }
  loadProjectScripts(projectId);
}

function openScriptReaderModal(projectId, selectedDraftId = null) {
  if (!projectId) return;
  const project = findProject(projectId);
  const scriptSec = project?.sectors?.find((s) => s.k === 'script');
  if (scriptSec?.scriptMeta?.latestVersion) {
    markScriptVersionViewed(projectId, scriptSec.scriptMeta.latestVersion);
  }
  const bundle = getProjectScriptBundle(projectId);
  const localWip = getLocalWip(projectId);
  const initialDraftId =
    selectedDraftId ||
    bundle.drafts?.[0]?.id ||
    (localWip?.content?.trim() || bundle.wip?.content?.trim() ? 'wip' : null);

  store.scriptModal = {
    mode: 'reader',
    projectId,
    tab: 'write',
    selectedDraftId: initialDraftId,
    readerFormat: store.scriptModal?.readerFormat || 'formatted',
    readerSize: store.scriptModal?.readerSize || 'm',
    storyboarding: false,
    sbFollow: true,
    searchQuery: '',
    mobilePane: 'script',
    loading: bundle.drafts.length === 0,
    error: null,
    conflictWip: null,
    recoveredNotice: null,
  };
  renderMainView();
  renderModals();
  loadProjectScripts(projectId);
}

function closeScriptModal() {
  if (!store.scriptModal) return;
  const modal = store.scriptModal;
  if (modal.storyboarding) {
    clearTimeout(sbSaveTimer);
    saveStoryboardHighlightNow(modal, false, { keepalive: true });
  }
  const projectId = modal.projectId;
  store.scriptModal = null;
  flushWipToCloud(projectId, { keepalive: true });
  render('all');
}

async function handleScriptFileUpload(file) {
  const modal = store.scriptModal;
  if (!modal || isViewer()) return;
  const check = validateScriptFile(file);
  if (!check.ok) {
    modal.error = check.error;
    renderModals();
    pushToast(check.error, 'error');
    return;
  }
  try {
    const rawText = await file.text();
    const contentCheck = validateScriptContent(rawText);
    if (!contentCheck.ok) {
      modal.error = contentCheck.error;
      renderModals();
      pushToast(contentCheck.error, 'error');
      return;
    }
    const bundle = getProjectScriptBundle(modal.projectId);
    const baseVersion = bundle.drafts?.[0]?.version || 0;
    saveLocalWipImmediate(modal.projectId, {
      content: rawText,
      sourceFilename: file.name,
      cursorPos: 0,
      baseVersion,
      updatedBy: store.actor && store.actor !== 'VIEWER' ? store.actor : 'D',
      dirty: true,
      saveState: navigator.onLine ? 'saving' : 'offline',
    });
    modal.tab = 'write';
    modal.error = null;
    modal.conflictWip = null;
    modal.recoveredNotice = `Loaded "${file.name}" into Script Studio — review & click Publish Draft when ready.`;
    renderModals();
    flushWipToCloud(modal.projectId);
    pushToast(`Loaded ${file.name} (auto-saved).`, 'success');
  } catch {
    modal.error = 'Could not read that file. Please try another plain text file.';
    renderModals();
  }
}

function insertScriptSnippet(snippetType) {
  const modal = store.scriptModal;
  const ta = $('#script-editor-textarea');
  if (!modal || !ta || isViewer()) return;

  const snippets = {
    scene: '\nSCENE 1 — LOCATION\n',
    character: '\nCHARACTER: ',
    beat: '\n(beat)\n',
    sfx: '\n[SFX: ]\n',
    cam: '\n[CAM: ]\n',
  };
  const insert = snippets[snippetType] || '';
  if (!insert) return;

  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const prefix = start === 0 && insert.startsWith('\n') ? insert.slice(1) : insert;
  const nextVal = ta.value.slice(0, start) + prefix + ta.value.slice(end);
  ta.value = nextVal;
  const caretOffset = snippetType === 'sfx' || snippetType === 'cam' ? prefix.length - 2 : prefix.length;
  const nextCaret = start + caretOffset;
  ta.focus();
  ta.setSelectionRange(nextCaret, nextCaret);

  const bundle = getProjectScriptBundle(modal.projectId);
  saveLocalWipImmediate(modal.projectId, {
    content: nextVal,
    cursorPos: nextCaret,
    baseVersion: bundle.drafts?.[0]?.version || 0,
    updatedBy: store.actor && store.actor !== 'VIEWER' ? store.actor : 'D',
    dirty: true,
    saveState: navigator.onLine ? 'saving' : 'offline',
  });
  renderScriptStatusBar();
  scheduleWipCloudSync(modal.projectId);
}

function render(scope = 'all') {
  if (scope === 'sync') {
    renderSyncBadge();
    return;
  }
  if (scope === 'script-status') {
    renderScriptStatusBar();
    return;
  }
  if (scope === 'storyboard-highlight') {
    const modal = store.scriptModal;
    if (modal?.mode === 'reader') {
      const bundle = getProjectScriptBundle(modal.projectId);
      applyStoryboardHighlightToSheet(bundle.highlight, {
        autoScroll: modal.sbFollow !== false && !modal.storyboarding,
      });
    }
    return;
  }
  if (scope === 'pwa') {
    renderTopBar();
    if (store.view === 'settings') renderMainView();
    return;
  }
  if (scope === 'toasts') {
    renderToasts();
    return;
  }
  if (scope === 'modal') {
    renderModals();
    return;
  }
  renderSidebar();
  renderTopBar();
  renderMainView();
  renderToasts();
  renderModals();
}

// Event Delegation — Single clean listener covering all buttons & controls
function handleClick(event) {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  switch (action) {
    case 'toggle-mobile-nav':
      store.mobileNavOpen = !store.mobileNavOpen;
      renderSidebar();
      break;

    case 'nav':
      setView(btn.dataset.view);
      break;

    case 'open-identity-modal':
      store.showIdentityModal = true;
      renderModals();
      break;

    case 'select-actor':
      flushAllDirtyWips({ keepalive: true });
      setActor(btn.dataset.actor);
      pushToast(
        btn.dataset.actor === 'VIEWER'
          ? 'Switched to Viewer mode (read-only).'
          : `Acting as crew member ${btn.dataset.actor}.`,
        'info'
      );
      break;

    case 'open-project':
      openProject(btn.dataset.projectId);
      break;

    case 'open-sector':
      openProject(btn.dataset.projectId, btn.dataset.sectorKey);
      break;

    case 'scroll-sector': {
      const target = document.querySelector(`[data-sector-key="${CSS.escape(btn.dataset.sectorKey)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.classList.add('sector-flash');
        setTimeout(() => target.classList.remove('sector-flash'), 800);
      }
      break;
    }

    case 'project-filter':
      store.projectFilter = btn.dataset.filter;
      renderMainView();
      break;

    case 'lb-range':
      store.leaderboardRange = btn.dataset.range;
      renderMainView();
      break;

    case 'act-filter':
      store.activityFilter = btn.dataset.filter;
      renderMainView();
      break;

    case 'toggle-day': {
      const key = btn.dataset.dayKey;
      const next = !store.openDays[key];
      store.openDays[key] = next;
      persistOpenDays();
      // Scoped DOM toggle without rerendering
      const dayEl = btn.closest('.tl-day');
      if (dayEl) {
        dayEl.classList.toggle('is-open', next);
        btn.setAttribute('aria-expanded', String(next));
        const caret = btn.querySelector('.tl-caret');
        if (caret) caret.textContent = next ? '▾' : '▸';
        const body = dayEl.querySelector('.tl-day-body');
        if (body) body.hidden = !next;
      }
      break;
    }

    case 'set-status': {
      if (isViewer()) return;
      const sectorId = btn.dataset.sectorId;
      const status = parseInt(btn.dataset.status, 10);
      optimisticSetSectorStatus(sectorId, status);
      render('all');
      dispatchMutation('SET_SECTOR_STATUS', { sectorId, status });
      break;
    }

    case 'toggle-assignee': {
      if (isViewer()) return;
      const sectorId = btn.dataset.sectorId;
      const memberCode = btn.dataset.member;
      const found = findSector(sectorId);
      if (!found) return;
      const curr = new Set(found.sector.who);
      if (curr.has(memberCode)) {
        if (curr.size <= 1) {
          pushToast('Each sector needs at least one assigned member.', 'warn');
          return;
        }
        curr.delete(memberCode);
      } else {
        curr.add(memberCode);
      }
      const nextWho = [...curr];
      found.sector.who = nextWho;
      patchSectorCard(sectorId);
      dispatchMutation('SET_SECTOR_ASSIGNEES', { sectorId, who: nextWho });
      break;
    }

    case 'toggle-task': {
      if (isViewer()) return;
      const taskId = btn.dataset.taskId;
      const sectorId = btn.dataset.sectorId;
      const found = findTask(taskId);
      if (!found) return;
      const nextCompleted = !found.task.d;
      optimisticToggleTask(taskId, nextCompleted);
      if (store.view === 'project') patchSectorCard(sectorId);
      else renderMainView();
      dispatchMutation('UPDATE_TASK', { taskId, patch: { completed: nextCompleted } });
      break;
    }

    case 'delete-task': {
      if (isViewer()) return;
      const taskId = btn.dataset.taskId;
      const sectorId = btn.dataset.sectorId;
      optimisticDeleteTask(taskId);
      patchSectorCard(sectorId);
      dispatchMutation('DELETE_TASK', { taskId });
      break;
    }

    case 'submit-sector': {
      if (isViewer()) return;
      const sectorId = btn.dataset.sectorId;
      const simulatedAt = store.devMode && store.simClock ? new Date(store.simClock).toISOString() : undefined;
      optimisticSubmitSector(sectorId, simulatedAt);
      render('all');
      dispatchMutation('SUBMIT_SECTOR', { sectorId, body: simulatedAt ? { simulatedAt } : {} });
      pushToast('Work submitted — awaiting peer stars.', 'success');
      break;
    }

    case 'toggle-star': {
      if (isViewer()) return;
      const sectorId = btn.dataset.sectorId;
      const approver = btn.dataset.approver || store.actor;
      const found = findSector(sectorId);
      if (!found) return;
      if (found.sector.who.includes(approver)) {
        pushToast('Contributors cannot star their own sector.', 'error');
        return;
      }
      optimisticToggleApproval(sectorId, approver);
      render('all');
      dispatchMutation('TOGGLE_APPROVAL', { sectorId, approver });
      break;
    }

    case 'reject-sector': {
      if (isViewer()) return;
      const sectorId = btn.dataset.sectorId;
      optimisticRejectSector(sectorId, '');
      render('all');
      dispatchMutation('REJECT_SECTOR', { sectorId, note: '' });
      pushToast('Changes requested — sector returned to Mostly done.', 'info');
      break;
    }

    case 'withdraw-sector': {
      if (isViewer()) return;
      const sectorId = btn.dataset.sectorId;
      optimisticWithdrawSector(sectorId);
      render('all');
      dispatchMutation('WITHDRAW_SECTOR', { sectorId });
      pushToast('Submission withdrawn.', 'info');
      break;
    }

    case 'toggle-archive': {
      if (isViewer()) return;
      const projectId = btn.dataset.projectId;
      const p = findProject(projectId);
      if (!p) return;
      const nextStatus = p.status === 'archived' ? 'active' : 'archived';
      optimisticUpdateProject(projectId, { status: nextStatus });
      render('all');
      dispatchMutation('UPDATE_PROJECT', { id: projectId, patch: { status: nextStatus } });
      pushToast(nextStatus === 'archived' ? 'Project archived (goals preserved).' : 'Project restored to active.', 'info');
      break;
    }

    case 'ask-delete-project': {
      if (isViewer()) return;
      const projectId = btn.dataset.projectId;
      const p = findProject(projectId);
      if (!p) return;
      store.confirmModal = {
        title: `Permanently delete Project ${String(p.no).padStart(2, '0')}?`,
        message: `Deleting "${p.title}" removes all its tasks, version history, and goals from the GOAT leaderboard. Consider archiving instead to keep your history.`,
        confirmLabel: 'Delete permanently',
        danger: true,
        onConfirm: () => {
          optimisticDeleteProject(projectId);
          render('all');
          dispatchMutation('DELETE_PROJECT', { id: projectId });
          pushToast(`Deleted Project ${String(p.no).padStart(2, '0')}.`, 'info');
        },
      };
      renderModals();
      break;
    }

    case 'modal-cancel':
      store.confirmModal = null;
      store.iosInstallModal = false;
      renderModals();
      break;

    case 'modal-confirm': {
      const fn = store.confirmModal?.onConfirm;
      store.confirmModal = null;
      renderModals();
      if (typeof fn === 'function') fn();
      break;
    }

    case 'cal-prev':
      if (store.calendarMonth === 0) {
        store.calendarMonth = 11;
        store.calendarYear--;
      } else {
        store.calendarMonth--;
      }
      renderMainView();
      break;

    case 'cal-next':
      if (store.calendarMonth === 11) {
        store.calendarMonth = 0;
        store.calendarYear++;
      } else {
        store.calendarMonth++;
      }
      renderMainView();
      break;

    case 'cal-today': {
      const now = new Date();
      store.calendarMonth = now.getMonth();
      store.calendarYear = now.getFullYear();
      store.calendarSelectedDate = todayIso();
      renderMainView();
      break;
    }

    case 'cal-select':
      store.calendarSelectedDate = btn.dataset.date;
      renderMainView();
      break;

    case 'sync-now':
      pullState(true).then((ok) => {
        if (ok) pushToast('Synced with shared backend.', 'success');
      });
      break;

    case 'flush-queue':
      flushQueue();
      break;

    case 'reset-api-url':
      setApiBaseUrlOverride('');
      pushToast('Reset API URL to default.', 'info');
      pullState(true);
      break;

    case 'migrate-legacy':
      migrateLegacyDataToServer();
      break;

    case 'toggle-member-active': {
      if (isViewer()) return;
      const code = btn.dataset.code;
      const active = btn.dataset.active === '1';
      dispatchMutation('UPDATE_MEMBER', { code, patch: { active } });
      break;
    }

    case 'toggle-dev-mode':
      setDevMode(!store.devMode);
      pushToast(store.devMode ? 'Developer Simulation Clock enabled.' : 'Developer Simulation Clock hidden.', 'info');
      break;

    case 'reset-sim-clock':
      store.simClock = '';
      renderMainView();
      break;

    case 'export-json': {
      const blob = new Blob(
        [JSON.stringify({ exportedAt: new Date().toISOString(), members: store.members, projects: store.projects, activity: store.activity }, null, 2)],
        { type: 'application/json' }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `the-lab-backup-${todayIso()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast('Backup JSON downloaded.', 'success');
      break;
    }

    case 'pwa-install':
      triggerInstall();
      break;

    case 'toast-act': {
      const toast = store.toasts.find((t) => t.id === btn.dataset.toastId);
      if (toast?.action?.onClick) toast.action.onClick();
      break;
    }

    // ---- Script Studio & Formatted Reader Actions ----
    case 'open-script-studio': {
      const projectId = btn.dataset.projectId || store.scriptModal?.projectId;
      const tab = btn.dataset.tab || 'write';
      openScriptStudioModal(projectId, tab);
      break;
    }

    case 'open-script-reader': {
      const projectId = btn.dataset.projectId || store.scriptModal?.projectId;
      if (store.scriptModal?.mode === 'studio') {
        flushWipToCloud(projectId, { keepalive: true });
      }
      openScriptReaderModal(projectId, btn.dataset.draftId || null);
      break;
    }

    case 'close-script-modal':
      closeScriptModal();
      break;

    case 'dismiss-script-notice':
      if (store.scriptModal) {
        store.scriptModal.recoveredNotice = null;
        renderModals();
      }
      break;

    case 'script-studio-tab':
      if (store.scriptModal) {
        if (store.scriptModal.tab === 'write') {
          flushWipToCloud(store.scriptModal.projectId);
        }
        store.scriptModal.tab = btn.dataset.tab || 'write';
        store.scriptModal.error = null;
        renderModals();
      }
      break;

    case 'script-insert-snippet':
      insertScriptSnippet(btn.dataset.snippet);
      break;

    case 'script-clear-source':
      if (store.scriptModal) {
        saveLocalWipImmediate(store.scriptModal.projectId, { sourceFilename: null, dirty: true });
        renderModals();
        scheduleWipCloudSync(store.scriptModal.projectId);
      }
      break;

    case 'script-resolve-conflict': {
      const modal = store.scriptModal;
      if (!modal || !modal.conflictWip) break;
      const choice = btn.dataset.choice;
      if (choice === 'cloud') {
        const c = modal.conflictWip;
        saveLocalWipImmediate(modal.projectId, {
          content: c.content,
          changeNote: c.changeNote || '',
          sourceFilename: c.sourceFilename || null,
          baseVersion: c.baseVersion || 0,
          updatedBy: c.updatedBy,
          updatedAt: c.updatedAt,
          cloudSavedAt: c.updatedAt,
          dirty: false,
          saveState: 'saved',
        });
        modal.conflictWip = null;
        modal.recoveredNotice = `Loaded ${c.updatedBy}'s cloud edits.`;
        renderModals();
      } else {
        modal.conflictWip = null;
        modal.recoveredNotice = 'Kept your local edits and syncing them to cloud.';
        renderModals();
        flushWipToCloud(modal.projectId);
      }
      break;
    }

    case 'script-discard-wip': {
      const projectId = btn.dataset.projectId || store.scriptModal?.projectId;
      if (!projectId || isViewer()) break;
      store.confirmModal = {
        title: 'Discard unpublished working edits?',
        message: 'This clears the auto-saved working copy on this device and in the shared database. Published drafts are not affected.',
        confirmLabel: 'Discard edits',
        danger: true,
        onConfirm: () => {
          clearLocalWip(projectId);
          const bundle = getProjectScriptBundle(projectId);
          store.scriptBundles[projectId] = { ...bundle, wip: null };
          if (store.scriptModal?.projectId === projectId) {
            store.scriptModal.conflictWip = null;
            store.scriptModal.recoveredNotice = null;
            store.scriptModal.error = null;
          }
          render('all');
          dispatchMutation('DELETE_SCRIPT_WIP', { projectId });
          pushToast('Working script edits discarded.', 'info');
        },
      };
      renderModals();
      break;
    }

    case 'script-select-draft':
      if (store.scriptModal) {
        store.scriptModal.selectedDraftId = btn.dataset.draftId;
        const bundle = getProjectScriptBundle(store.scriptModal.projectId);
        const found = bundle.drafts.find((d) => d.id === btn.dataset.draftId);
        if (found) markScriptVersionViewed(store.scriptModal.projectId, found.version);
        renderModals();
      }
      break;

    case 'script-reader-format':
      if (store.scriptModal) {
        store.scriptModal.readerFormat = btn.dataset.format === 'raw' ? 'raw' : 'formatted';
        renderModals();
      }
      break;

    case 'script-reader-size':
      if (store.scriptModal) {
        const s = btn.dataset.size;
        store.scriptModal.readerSize = ['s', 'm', 'l'].includes(s) ? s : 'm';
        renderModals();
      }
      break;

    case 'script-mobile-pane':
      if (store.scriptModal) {
        store.scriptModal.mobilePane = btn.dataset.pane === 'rail' ? 'rail' : 'script';
        renderModals();
      }
      break;

    case 'script-jump-scene': {
      const sceneId = btn.dataset.sceneId;
      const sheet = $('#script-reader-sheet');
      const target = sceneId && sheet ? sheet.querySelector(`#${CSS.escape(sceneId)}`) : null;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.classList.add('scr-scene-flash');
        setTimeout(() => target.classList.remove('scr-scene-flash'), 900);
      }
      break;
    }

    case 'script-copy': {
      const active = getActiveReaderScript();
      if (!active) break;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(active.content)
          .then(() => pushToast('Script copied to clipboard.', 'success'))
          .catch(() => pushToast('Could not access clipboard.', 'warn'));
      } else {
        pushToast('Clipboard API unavailable in this browser.', 'warn');
      }
      break;
    }

    case 'toggle-storyboarding': {
      if (isViewer()) break;
      const modal = store.scriptModal;
      if (!modal || modal.mode !== 'reader') break;
      const next = !modal.storyboarding;
      const prevSheet = $('#script-reader-sheet');
      const existingHl = getProjectScriptBundle(modal.projectId).highlight;
      modal.storyboarding = next;
      if (next) {
        // If user hasn't scrolled yet and there is a saved highlight, resume from it!
        if (prevSheet && prevSheet.scrollTop === 0 && existingHl) {
          const maxS = Math.max(0, prevSheet.scrollHeight - (prevSheet.clientHeight || 400));
          prevSheet.scrollTop = Math.round(existingHl.scrollRatio * maxS);
        }
        renderModals();
        requestAnimationFrame(() => saveStoryboardHighlightNow(modal, true));
      } else {
        clearTimeout(sbSaveTimer);
        saveStoryboardHighlightNow(modal, false, { keepalive: true });
        renderModals();
      }
      break;
    }

    case 'switch-sb-draft': {
      if (!store.scriptModal || !btn.dataset.draftId) break;
      store.scriptModal.selectedDraftId = btn.dataset.draftId;
      renderModals();
      const bundle = getProjectScriptBundle(store.scriptModal.projectId);
      if (bundle.highlight) {
        requestAnimationFrame(() => applyStoryboardHighlightToSheet(bundle.highlight, { autoScroll: true }));
      }
      break;
    }

    case 'toggle-sb-follow': {
      if (!store.scriptModal) break;
      store.scriptModal.sbFollow = store.scriptModal.sbFollow === false;
      const bundle = getProjectScriptBundle(store.scriptModal.projectId);
      applyStoryboardHighlightToSheet(bundle.highlight, {
        autoScroll: store.scriptModal.sbFollow !== false,
      });
      break;
    }

    case 'jump-sb-highlight': {
      if (!store.scriptModal) break;
      const bundle = getProjectScriptBundle(store.scriptModal.projectId);
      if (bundle.highlight) {
        applyStoryboardHighlightToSheet(bundle.highlight, { autoScroll: true });
      }
      break;
    }

    case 'clear-sb-highlight': {
      if (isViewer() || !store.scriptModal) break;
      clearTimeout(sbSaveTimer);
      const seq = ++sbSaveSeq;
      const projectId = store.scriptModal.projectId;
      const bundle = getProjectScriptBundle(projectId);
      applyProjectScriptsBundle(projectId, { ...bundle, highlight: null });
      for (const el of document.querySelectorAll('#script-reader-sheet .is-sb-highlighted')) {
        el.classList.remove('is-sb-highlighted');
      }
      renderStoryboardBarDom(store.scriptModal, null);
      api
        .clearStoryboardHighlight(projectId, store.actor || 'D')
        .then((res) => {
          if (seq === sbSaveSeq) {
            applyProjectScriptsBundle(projectId, res);
          }
        })
        .catch(() => pushToast('Could not clear highlight on server.', 'warn'));
      break;
    }

    case 'script-copy-link': {
      const projectId = btn.dataset.projectId || store.scriptModal?.projectId;
      if (!projectId) break;
      const shareUrl = `${window.location.origin}${window.location.pathname}?script=${encodeURIComponent(projectId)}`;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(shareUrl)
          .then(() => pushToast('One-click view link copied to clipboard.', 'success'))
          .catch(() => pushToast('Could not access clipboard.', 'warn'));
      } else {
        pushToast('Clipboard API unavailable in this browser.', 'warn');
      }
      break;
    }

    case 'script-download': {
      const active = getActiveReaderScript();
      const proj = findProject(store.scriptModal?.projectId);
      if (!active || !proj) break;
      const slug = proj.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'script';
      const blob = new Blob([active.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}-${active.label}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(`Downloaded ${slug}-${active.label}.txt`, 'success');
      break;
    }

    case 'toggle-script-note': {
      if (isViewer()) break;
      const projectId = btn.dataset.projectId;
      const noteId = btn.dataset.noteId;
      const resolved = btn.dataset.resolved === '1';
      optimisticToggleScriptNote(projectId, noteId, resolved);
      renderModals();
      dispatchMutation('TOGGLE_SCRIPT_NOTE', { projectId, noteId, resolved });
      break;
    }

    case 'delete-script-note': {
      if (isViewer()) break;
      const projectId = btn.dataset.projectId;
      const noteId = btn.dataset.noteId;
      optimisticDeleteScriptNote(projectId, noteId);
      renderModals();
      dispatchMutation('DELETE_SCRIPT_NOTE', { projectId, noteId });
      pushToast('Review note removed.', 'info');
      break;
    }
  }
}

function handleSubmit(event) {
  const form = event.target;

  // New project intake form
  if (form.id === 'new-project-form') {
    event.preventDefault();
    if (isViewer()) return;
    const title = form.elements.title.value.trim();
    const days = parseInt(form.elements.days.value, 10);
    const start = form.elements.start.value;
    const errEl = $('#np-error');

    if (!title || title.length > 80) {
      if (errEl) errEl.textContent = 'Enter a video title (1–80 characters).';
      form.elements.title.focus();
      return;
    }
    if (!Number.isInteger(days) || days < 4 || days > 365) {
      if (errEl) errEl.textContent = 'Days to finish must be between 4 and 365.';
      form.elements.days.focus();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) {
      if (errEl) errEl.textContent = 'Pick a valid start date.';
      form.elements.start.focus();
      return;
    }
    if (errEl) errEl.textContent = '';

    const clientMutationId = makeClientId('mut');
    const { projectId, sectorIds } = optimisticCreateProject({ title, days, start, clientMutationId });
    store.projectFilter = 'active';
    render('all');
    dispatchMutation('CREATE_PROJECT', { id: projectId, sectorIds, title, days, start, clientMutationId });
    pushToast(`Started "${title}" (${days} days).`, 'success');
    return;
  }

  // Inline daily task form inside a sector timeline
  if (form.dataset.action === 'add-task-form') {
    event.preventDefault();
    if (isViewer()) return;
    const sectorId = form.dataset.sectorId;
    const dayIndex = parseInt(form.dataset.dayIndex, 10);
    const input = form.elements.title;
    const title = input.value.trim();
    if (!title) return;
    const clientMutationId = makeClientId('mut');
    const taskId = optimisticAddTask(sectorId, { dayIndex, title, clientMutationId });
    patchSectorCard(sectorId, dayIndex);
    dispatchMutation('ADD_TASK', { sectorId, task: { id: taskId, dayIndex, title, clientMutationId } });
    return;
  }

  // Add 4th / 5th crew member form
  if (form.id === 'add-member-form') {
    event.preventDefault();
    if (isViewer()) return;
    const code = form.elements.code.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    const displayName = form.elements.displayName.value.trim() || code;
    const roleLabel = form.elements.roleLabel.value.trim() || 'collaborator';
    if (!code || code === 'VIEWER') {
      pushToast('Enter 1–4 letters or numbers for the crew code.', 'error');
      return;
    }
    dispatchMutation('ADD_MEMBER', { code, displayName, roleLabel });
    form.reset();
    pushToast(`Adding crew member ${code}...`, 'info');
    return;
  }

  // API URL override form
  if (form.id === 'api-url-form') {
    event.preventDefault();
    const url = form.elements.apiUrl.value.trim();
    setApiBaseUrlOverride(url);
    pushToast(url ? `API endpoint set to ${url}` : 'Using same-origin API endpoint.', 'success');
    pullState(true);
    return;
  }

  // Publish Script Draft form inside Script Studio
  if (form.id === 'publish-script-form') {
    event.preventDefault();
    if (isViewer()) return;
    const projectId = form.dataset.projectId || store.scriptModal?.projectId;
    if (!projectId) return;
    const ta = $('#script-editor-textarea');
    const working = getEffectiveStudioContent(projectId);
    const content = ta ? ta.value : working.content;
    const changeNote = form.elements.changeNote ? form.elements.changeNote.value.trim() : working.changeNote;
    const check = validateScriptContent(content);
    if (!check.ok) {
      if (store.scriptModal) store.scriptModal.error = check.error;
      const errEl = $('#script-studio-error');
      if (errEl) errEl.textContent = check.error;
      if (ta) ta.focus();
      return;
    }
    const draftId = makeClientId('scr');
    const wordCount = countWords(content);
    const sourceFilename = working.sourceFilename || null;
    const draft = optimisticPublishScriptDraft(projectId, {
      id: draftId,
      content,
      changeNote,
      sourceFilename,
      wordCount,
    });
    // Transition cleanly to Reader Modal displaying the newly published formatted draft
    store.scriptModal = {
      mode: 'reader',
      projectId,
      tab: 'write',
      selectedDraftId: draft.id,
      readerFormat: 'formatted',
      readerSize: store.scriptModal?.readerSize || 'm',
      searchQuery: '',
      mobilePane: 'script',
      loading: false,
      error: null,
      conflictWip: null,
      recoveredNotice: null,
    };
    render('all');
    dispatchMutation('PUBLISH_SCRIPT', {
      projectId,
      draft: { id: draftId, content, changeNote, sourceFilename },
    });
    pushToast(`Published Script Draft ${draft.version} (${wordCount.toLocaleString()} words).`, 'success');
    return;
  }

  // Add Review Note form inside Script Reader
  if (form.id === 'script-note-form') {
    event.preventDefault();
    if (isViewer()) return;
    const projectId = form.dataset.projectId;
    const draftId = form.dataset.draftId;
    const body = form.elements.body.value.trim();
    const sceneRef = form.elements.sceneRef ? form.elements.sceneRef.value.trim() : '';
    if (!body) return;
    const noteId = makeClientId('snt');
    optimisticAddScriptNote(projectId, draftId, { id: noteId, body, sceneRef });
    renderModals();
    dispatchMutation('ADD_SCRIPT_NOTE', {
      projectId,
      draftId,
      note: { id: noteId, body, sceneRef },
    });
    pushToast('Review note added.', 'success');
  }
}

function handleInput(event) {
  const target = event.target;
  if (target.id === 'project-search') {
    store.projectSearch = target.value;
    // Patch only project grid without losing search input focus
    const pos = target.selectionStart;
    renderMainView();
    const nextInput = $('#project-search');
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(pos, pos);
    }
    return;
  }

  // Tier-1 Instant Crash-Proof Auto-Save on EVERY keystroke in Script Studio
  if (target.id === 'script-editor-textarea' && store.scriptModal?.projectId) {
    const projectId = store.scriptModal.projectId;
    const bundle = getProjectScriptBundle(projectId);
    saveLocalWipImmediate(projectId, {
      content: target.value,
      cursorPos: target.selectionStart ?? target.value.length,
      baseVersion: bundle.drafts?.[0]?.version || 0,
      updatedBy: store.actor && store.actor !== 'VIEWER' ? store.actor : 'D',
      dirty: true,
      saveState: navigator.onLine ? 'saving' : 'offline',
    });
    const errEl = $('#script-studio-error');
    if (errEl && errEl.textContent) errEl.textContent = '';
    renderScriptStatusBar();
    scheduleWipCloudSync(projectId);
    return;
  }

  if (target.id === 'script-change-note' && store.scriptModal?.projectId) {
    const projectId = store.scriptModal.projectId;
    saveLocalWipImmediate(projectId, {
      changeNote: target.value,
      updatedBy: store.actor && store.actor !== 'VIEWER' ? store.actor : 'D',
      dirty: true,
    });
    scheduleWipCloudSync(projectId);
    return;
  }

  if (target.id === 'script-reader-search' && store.scriptModal?.mode === 'reader') {
    store.scriptModal.searchQuery = target.value;
    renderReaderSearchResultsOnly();
  }
}

function handleChange(event) {
  const target = event.target;
  if (target.id === 'activity-actor-filter') {
    store.activityActorFilter = target.value;
    renderMainView();
    return;
  }
  if (target.id === 'dev-sim-clock') {
    store.simClock = target.value;
    renderMainView();
    return;
  }
  if (target.id === 'script-file-input' && target.files && target.files[0]) {
    handleScriptFileUpload(target.files[0]);
    target.value = '';
  }
}

function boot() {
  subscribe((scope) => render(scope));
  document.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('input', handleInput);
  document.addEventListener('change', handleChange);

  // Drag-and-drop support for Script Studio file upload zone
  document.addEventListener('dragover', (e) => {
    const zone = e.target.closest?.('#script-dropzone');
    if (zone) {
      e.preventDefault();
      zone.classList.add('is-dragover');
    }
  });
  document.addEventListener('dragleave', (e) => {
    const zone = e.target.closest?.('#script-dropzone');
    if (zone) zone.classList.remove('is-dragover');
  });
  document.addEventListener('drop', (e) => {
    const zone = e.target.closest?.('#script-dropzone');
    if (!zone) return;
    e.preventDefault();
    zone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleScriptFileUpload(file);
  });

  // Escape closes modals / mobile drawer
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (store.confirmModal || store.iosInstallModal) {
        store.confirmModal = null;
        store.iosInstallModal = false;
        renderModals();
      } else if (store.scriptModal) {
        closeScriptModal();
      } else if (store.mobileNavOpen) {
        store.mobileNavOpen = false;
        renderSidebar();
      }
    }
  });

  // Live countdown ticker (every 60s on dashboard/project views when not typing)
  setInterval(() => {
    const active = document.activeElement;
    const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    if (!document.hidden && !typing && ['dashboard', 'project'].includes(store.view)) {
      renderMainView();
    }
  }, 60_000);

  initPWA();
  render('all');
  startSyncLoop();

  window.addEventListener('beforeunload', () => {
    if (store.scriptModal?.mode === 'reader' && store.scriptModal.storyboarding) {
      clearTimeout(sbSaveTimer);
      saveStoryboardHighlightNow(store.scriptModal, false, { keepalive: true });
    }
  });

  // One-click deep-link: ?script=<projectId> opens the Script Reader directly
  try {
    const params = new URLSearchParams(window.location.search);
    const scriptProjectId = params.get('script');
    if (scriptProjectId) {
      params.delete('script');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      pullState(true).finally(() => {
        if (findProject(scriptProjectId)) {
          openScriptReaderModal(scriptProjectId);
        } else {
          pushToast('Shared script project not found yet — try syncing.', 'warn');
        }
      });
    }
  } catch {
    // ignore URL parse errors
  }
}

boot();
