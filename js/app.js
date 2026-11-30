/**
 * The Lab — Main Application Shell, Event Delegation & Scoped DOM Patching
 */

import { setApiBaseUrlOverride } from './config.js';
import { canShowInstallButton, initPWA, pwaState, triggerInstall } from './pwa.js';
import { computeLeaderboard, pendingReviewsForActor } from './scoring.js';
import {
  emit,
  findProject,
  findSector,
  findTask,
  getNow,
  isViewer,
  openProject,
  optimisticAddTask,
  optimisticCreateProject,
  optimisticDeleteProject,
  optimisticDeleteTask,
  optimisticRejectSector,
  optimisticSetSectorStatus,
  optimisticSubmitSector,
  optimisticToggleApproval,
  optimisticToggleTask,
  optimisticUpdateProject,
  optimisticWithdrawSector,
  persistOpenDays,
  pushToast,
  setActor,
  setDevMode,
  setView,
  store,
  subscribe,
} from './state.js';
import { dispatchMutation, flushQueue, migrateLegacyDataToServer, pullState, startSyncLoop } from './sync.js';
import { esc, makeClientId, todayIso } from './utils.js';

import { renderActivity } from './views/activity.js';
import { renderCalendar } from './views/calendar.js';
import { renderDashboard } from './views/dashboard.js';
import { renderLeaderboard } from './views/leaderboard.js';
import { renderNotifications } from './views/notifications.js';
import { renderProjectDetail, renderSectorCard } from './views/projectDetail.js';
import { renderProjects } from './views/projects.js';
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

  root.innerHTML = '';
}

function render(scope = 'all') {
  if (scope === 'sync') {
    renderSyncBadge();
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
  }
}

function handleChange(event) {
  const target = event.target;
  if (target.id === 'activity-actor-filter') {
    store.activityActorFilter = target.value;
    renderMainView();
  }
  if (target.id === 'dev-sim-clock') {
    store.simClock = target.value;
    renderMainView();
  }
}

function boot() {
  subscribe((scope) => render(scope));
  document.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('input', handleInput);
  document.addEventListener('change', handleChange);

  // Escape closes modals / mobile drawer
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (store.confirmModal || store.iosInstallModal) {
        store.confirmModal = null;
        store.iosInstallModal = false;
        renderModals();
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
}

boot();
