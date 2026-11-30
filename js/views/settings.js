/**
 * View: Crew Roster, Shared Sync Settings, Legacy Data Migration, Developer Clock & PWA Install
 */

import { DEFAULT_API_BASE_URL, getApiBaseUrl } from '../config.js';
import { canShowInstallButton, pwaState } from '../pwa.js';
import { isViewer, store } from '../state.js';
import { esc, fmtRelativeTime } from '../utils.js';

export function renderSettings() {
  const readonly = isViewer();
  const currentApiUrl = getApiBaseUrl();

  const crewCards = store.members
    .map(
      (m) => `
      <div class="crew-row ${store.actor === m.code ? 'is-active' : ''}">
        <div class="crew-info">
          <strong>${esc(m.code)}</strong>
          <span>${esc(m.displayName !== m.code ? `${m.displayName} · ` : '')}${esc(m.roleLabel)}</span>
          ${m.isCore ? '<span class="muted">Core incharge</span>' : '<span class="muted">Additional member</span>'}
        </div>
        <div class="crew-actions">
          <button type="button" class="${store.actor === m.code ? 'btn-go-sm' : 'btn-ghost-sm'}" data-action="select-actor" data-actor="${esc(m.code)}">
            ${store.actor === m.code ? 'Active' : `Use as ${esc(m.code)}`}
          </button>
          ${
            !m.isCore && !readonly
              ? `<button type="button" class="btn-link" data-action="toggle-member-active" data-code="${esc(m.code)}" data-active="${m.active ? '0' : '1'}">${m.active ? 'Disable' : 'Enable'}</button>`
              : ''
          }
        </div>
      </div>`
    )
    .join('');

  const addMemberForm = readonly
    ? `<p class="muted">Switch out of Viewer mode to add a 4th or 5th team member.</p>`
    : `<form class="inline-form" id="add-member-form">
        <div class="field">
          <label for="nm-code">Initials (1–4 chars)</label>
          <input id="nm-code" name="code" type="text" placeholder="e.g. A or M" maxlength="4" required />
        </div>
        <div class="field">
          <label for="nm-name">Display name</label>
          <input id="nm-name" name="displayName" type="text" placeholder="e.g. Alex" maxlength="32" />
        </div>
        <div class="field">
          <label for="nm-role">Role / focus</label>
          <input id="nm-role" name="roleLabel" type="text" placeholder="e.g. backgrounds · sound" maxlength="48" />
        </div>
        <div class="field field-cta">
          <button type="submit" class="btn-go">Add member</button>
        </div>
      </form>`;

  const legacySection = store.legacyData
    ? `<div class="panel settings-panel">
        <div class="panel-head">
          <h3>Legacy device data detected</h3>
          <span class="tone-amber tabular">${store.legacyData.projects.length} project${store.legacyData.projects.length === 1 ? '' : 's'} found in browser storage</span>
        </div>
        <p class="muted">Migrate your older single-device projects (<code>animlab_v1</code>) directly into the shared D1 database without duplicating existing titles.</p>
        <div class="settings-actions">
          <button type="button" class="btn-go" data-action="migrate-legacy" ${readonly ? 'disabled' : ''}>Import legacy projects</button>
        </div>
      </div>`
    : '';

  const pwaCard = canShowInstallButton()
    ? `<section class="panel settings-panel">
        <div class="panel-head">
          <h3>Install The Lab (PWA)</h3>
          <span class="tone-good">Installable</span>
        </div>
        <p class="muted">Install The Lab on your desktop or phone home screen for standalone full-screen launch and offline task caching.</p>
        <div class="settings-actions">
          <button type="button" class="btn-go" data-action="pwa-install">${pwaState.isIOS ? 'Install on iPhone / iPad' : 'Install App'}</button>
        </div>
      </section>`
    : pwaState.isInstalled
      ? `<section class="panel settings-panel">
          <div class="panel-head">
            <h3>PWA Status</h3>
            <span class="tone-good">Installed (standalone)</span>
          </div>
          <p class="muted">The Lab is running as an installed app with offline shell caching active.</p>
        </section>`
      : '';

  return `
    <div class="settings-stack">
      <section class="panel settings-panel">
        <div class="panel-head">
          <h2>Team identity &amp; crew roster</h2>
          <span class="muted">Active: <strong>${esc(store.actor || 'Unselected')}</strong></span>
        </div>
        <p class="muted">Simple team selector for attribution and self-approval protection — no passwords or OAuth required.</p>
        <div class="crew-list">
          ${crewCards}
          <div class="crew-row ${store.actor === 'VIEWER' ? 'is-active' : ''}">
            <div class="crew-info">
              <strong>VIEWER</strong>
              <span>Read-only guest view</span>
              <span class="muted">Cannot edit projects or star work</span>
            </div>
            <div class="crew-actions">
              <button type="button" class="${store.actor === 'VIEWER' ? 'btn-go-sm' : 'btn-ghost-sm'}" data-action="select-actor" data-actor="VIEWER">
                ${store.actor === 'VIEWER' ? 'Active' : 'Switch to Viewer'}
              </button>
            </div>
          </div>
        </div>
        <div class="divider"></div>
        <h3>Add a 4th or 5th team member</h3>
        ${addMemberForm}
      </section>

      <section class="panel settings-panel">
        <div class="panel-head">
          <h2>Shared backend &amp; sync</h2>
          <span class="muted tabular">Mode: ${esc(store.backendMode === 'd1' ? 'Cloudflare D1' : 'Local Dev Mirror')} · ${store.lastSyncAt ? `Last sync ${esc(fmtRelativeTime(store.lastSyncAt))}` : 'Not yet synced'}</span>
        </div>
        <p class="muted">
          Auto-refreshes every 45 seconds. Pending offline queue: <strong class="tabular">${store.queue.length}</strong> item${store.queue.length === 1 ? '' : 's'}.
        </p>
        <form class="inline-form" id="api-url-form">
          <div class="field" style="grid-column:span 3">
            <label for="api-url-input">Cloudflare Worker API URL (leave empty for same-origin local server)</label>
            <input id="api-url-input" name="apiUrl" type="url" placeholder="https://the-lab-api.your-subdomain.workers.dev" value="${esc(currentApiUrl)}" />
          </div>
          <div class="field field-cta">
            <button type="submit" class="btn-ghost">Save API URL</button>
          </div>
        </form>
        <div class="settings-actions">
          <button type="button" class="btn-ghost-sm" data-action="sync-now">Sync now</button>
          ${store.queue.length ? `<button type="button" class="btn-go-sm" data-action="flush-queue">Flush ${store.queue.length} queued</button>` : ''}
          ${currentApiUrl !== DEFAULT_API_BASE_URL ? `<button type="button" class="btn-link" data-action="reset-api-url">Reset to default</button>` : ''}
          <button type="button" class="btn-ghost-sm" data-action="export-json">Export JSON backup</button>
        </div>
      </section>

      ${legacySection}
      ${pwaCard}

      <section class="panel settings-panel">
        <div class="panel-head">
          <h3>Developer tools</h3>
          <span class="muted">${store.devMode ? 'Enabled' : 'Hidden in production'}</span>
        </div>
        <p class="muted">Enables the simulation clock inside Project Control so you can test early (+7), on-time (+5), late (+3), and overdue (−2) scoring rules without waiting.</p>
        <div class="settings-actions">
          <button type="button" class="${store.devMode ? 'btn-go-sm' : 'btn-ghost-sm'}" data-action="toggle-dev-mode">
            ${store.devMode ? 'Disable Simulation Clock' : 'Enable Simulation Clock'}
          </button>
        </div>
      </section>
    </div>`;
}
