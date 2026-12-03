/**
 * View: Review Notifications Inbox — Actionable pending star approvals for the active crew member.
 */

import { SECTOR_META } from '../config.js';
import { pendingReviewsForActor } from '../scoring.js';
import { getNow, isViewer, store } from '../state.js';
import { esc, fmtRelativeTime, formatPts } from '../utils.js';

export function renderNotifications() {
  const nowMs = getNow().getTime();
  const readonly = isViewer();
  const { myPending, teamPending } = pendingReviewsForActor(
    store.projects,
    store.members,
    store.actor
  );

  const renderCard = (item, actionable) => {
    const { project, sector, progress } = item;
    const meta = SECTOR_META[sector.k] || { glyph: '·', labTitle: sector.n };
    return `
      <article class="panel notif-card ${actionable ? 'is-actionable' : ''}">
        <div class="notif-main">
          <div class="notif-kicker">
            <span>Project ${String(project.no).padStart(2, '0')} · ${esc(project.title)}</span>
            <span aria-hidden="true">·</span>
            <span>v${sector.version || 1}</span>
            <span aria-hidden="true">·</span>
            <span>Submitted ${esc(fmtRelativeTime(sector.sub, nowMs))}</span>
          </div>
          <h3><span class="glyph" aria-hidden="true">${meta.glyph}</span> ${esc(sector.n)} — awaiting review</h3>
          <p class="muted">
            Incharge: ${esc(sector.who.join(' + '))} ·
            Stars: ${progress.count}/${progress.required} ·
            Pending award: <strong class="${sector.pts >= 0 ? 'tone-good' : 'tone-red'}">${formatPts(sector.pts)} goals each</strong>
          </p>
        </div>
        <div class="notif-actions">
          ${
            sector.k === 'script' && (sector.scriptMeta?.draftCount > 0 || sector.scriptMeta?.hasWip)
              ? `<button type="button" class="btn-go-sm" data-action="open-script-reader" data-project-id="${esc(project.id)}">Read &amp; Review${sector.scriptMeta?.latestVersion ? ` (v${sector.scriptMeta.latestVersion})` : ''}</button>`
              : ''
          }
          ${
            actionable && !readonly
              ? `<button type="button" class="btn-star" data-action="toggle-star" data-sector-id="${esc(sector.id)}" data-approver="${esc(store.actor)}">★ Approve as ${esc(store.actor)}</button>
                 <button type="button" class="btn-ghost-sm" data-action="reject-sector" data-sector-id="${esc(sector.id)}">Request changes</button>`
              : ''
          }
          <button type="button" class="btn-ghost-sm" data-action="open-sector" data-project-id="${esc(project.id)}" data-sector-key="${esc(sector.k)}">Open sector →</button>
        </div>
      </article>`;
  };

  const mySection = readonly
    ? `<div class="panel readonly-banner">Viewer mode cannot approve submissions. Switch identity to <strong>D</strong>, <strong>V</strong>, <strong>P</strong>, or another crew member to review pending work.</div>`
    : myPending.length
      ? `<div class="notif-list">${myPending.map((item) => renderCard(item, true)).join('')}</div>`
      : `<div class="panel empty-state">
          <h3>No pending reviews for ${esc(store.actor || 'you')}</h3>
          <p class="muted">You are caught up. Whenever another crew member submits Script, Storyboard, Scenes, or Edit, it will appear here for your star.</p>
        </div>`;

  const teamSection = teamPending.length
    ? `<section class="section-block">
        <div class="section-head">
          <h3>Waiting on other teammates (${teamPending.length})</h3>
          <span class="muted">Your own submissions or items you have already starred</span>
        </div>
        <div class="notif-list">${teamPending.map((item) => renderCard(item, false)).join('')}</div>
      </section>`
    : '';

  return `
    <div class="section-head">
      <div>
        <h2>Review queue for ${esc(store.actor || 'Crew')}</h2>
        <p class="muted">Submitted sectors waiting for peer stars before goals are awarded</p>
      </div>
      <span class="muted tabular">${myPending.length} awaiting your star</span>
    </div>
    ${mySection}
    ${teamSection}`;
}
