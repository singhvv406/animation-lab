/**
 * View: Mission Control Dashboard
 */

import { SECTOR_META, STATUS_LABELS } from '../config.js';
import { getDeadlineRadar, getNextProjectDeadline } from '../deadlines.js';
import { computeLeaderboard, isSectorAccepted, projectPercent } from '../scoring.js';
import { getLocalWip, getNow, hasUnseenScriptUpdate, store } from '../state.js';
import { dateFromStartOffset, esc, fmtRelativeTime, fmtShortDate, formatPts } from '../utils.js';

export function renderProjectCard(project, nowDate) {
  const pct = projectPercent(project);
  const acceptedCount = (project.sectors || []).filter(isSectorAccepted).length;
  const nextDl = getNextProjectDeadline(project, nowDate);
  const startStr = fmtShortDate(dateFromStartOffset(project.start, 0));
  const endStr = fmtShortDate(dateFromStartOffset(project.start, Math.max(0, project.days - 1)));

  const sectorRows = (project.sectors || [])
    .map((s) => {
      const meta = SECTOR_META[s.k] || { glyph: '·', name: s.n };
      const accepted = isSectorAccepted(s);
      const statusText = accepted
        ? `ACCEPTED ${formatPts(s.pts)}`
        : s.sub
          ? 'IN REVIEW'
          : STATUS_LABELS[s.status] || 'In progress';
      const tone = accepted ? 'tone-good' : s.sub ? 'tone-cyan' : s.status === 2 ? 'tone-good' : s.status === 1 ? 'tone-cyan' : 'tone-amber';
      const fillPct = accepted ? 100 : s.status === 2 ? 100 : s.status === 1 ? 65 : 25;
      return `
        <div class="mini-sec">
          <span class="mini-sec-name"><span class="glyph" aria-hidden="true">${meta.glyph}</span> ${esc(s.n)}</span>
          <span class="mini-bar"><i class="${tone}" style="transform:scaleX(${fillPct / 100})"></i></span>
          <span class="mini-sec-state ${tone}">${esc(statusText)}</span>
        </div>`;
    })
    .join('');

  const dlHtml = nextDl
    ? `<div class="card-dl tier-${nextDl.deadline.tier.toLowerCase()}">
        <span class="dl-kicker">Next deadline · ${esc(nextDl.sector.n)}</span>
        <span class="dl-val">${esc(nextDl.deadline.countdownText)} · ${esc(nextDl.deadline.label)}</span>
      </div>`
    : `<div class="card-dl tier-done">
        <span class="dl-kicker">Pipeline complete</span>
        <span class="dl-val">All 4 sectors accepted</span>
      </div>`;

  const scriptSec = (project.sectors || []).find((s) => s.k === 'script');
  const sm = scriptSec?.scriptMeta || null;
  const hasDrafts = Boolean(sm && sm.draftCount > 0);
  const hasLocalWip = Boolean(getLocalWip(project.id)?.content?.trim());
  const hasScript = hasDrafts || Boolean(sm?.hasWip) || hasLocalWip;
  const unseenScript = hasUnseenScriptUpdate(project.id, sm);

  return `
    <article class="panel proj-card ${project.status === 'archived' ? 'is-archived' : ''}" data-project-id="${esc(project.id)}">
      <div class="proj-card-head">
        <span class="proj-no">Project ${String(project.no).padStart(2, '0')} ${project.status === 'archived' ? '· Archived' : ''}</span>
        <span class="proj-dates">${project.days}d · ${esc(startStr)} – ${esc(endStr)}</span>
      </div>
      <h3 class="proj-title">${esc(project.title)}</h3>
      <div class="proj-progress-row">
        <div class="progress-track"><i style="transform:scaleX(${pct / 100})"></i></div>
        <span class="tabular proj-pct">${pct}%</span>
      </div>
      <div class="mini-sectors">${sectorRows}</div>
      ${dlHtml}
      <div class="proj-card-foot">
        <span class="muted tabular">${acceptedCount}/4 sectors accepted</span>
        <div class="proj-card-actions">
          ${
            hasScript
              ? `<button type="button" class="btn-go-sm" data-action="open-script-reader" data-project-id="${esc(project.id)}">Read Script${hasDrafts ? ` (v${sm.latestVersion})` : ''}${unseenScript ? ' · New' : ''}</button>`
              : ''
          }
          <button type="button" class="btn-primary-sm" data-action="open-project" data-project-id="${esc(project.id)}">Open project →</button>
        </div>
      </div>
    </article>`;
}

export function renderDashboard() {
  const nowDate = getNow();
  const activeProjects = store.projects.filter((p) => p.status !== 'archived');
  const completedProjects = store.projects.filter(
    (p) => p.sectors?.length && p.sectors.every(isSectorAccepted)
  );
  const radar = getDeadlineRadar(store.projects, nowDate);
  const dueSoonCount = radar.filter(
    (item) => item.deadline.remainingHours <= 24
  ).length;
  const board = computeLeaderboard(store.projects, store.members, 'all', nowDate.getTime());
  const totalGoals = board.reduce((sum, r) => sum + r.goals, 0);
  const goat = board.find((r) => r.isGoat);

  const kpis = `
    <section class="kpi-grid" aria-label="Production summary">
      <div class="panel kpi">
        <span class="kpi-label">Active projects</span>
        <strong class="kpi-val tabular">${activeProjects.length}</strong>
        <span class="muted">${store.projects.length} total tracked</span>
      </div>
      <div class="panel kpi ${dueSoonCount > 0 ? 'kpi-warn' : ''}">
        <span class="kpi-label">Due within 24h</span>
        <strong class="kpi-val tabular">${dueSoonCount}</strong>
        <span class="muted">${radar.filter((r) => r.deadline.tier === 'OVERDUE').length} overdue</span>
      </div>
      <div class="panel kpi">
        <span class="kpi-label">Completed videos</span>
        <strong class="kpi-val tabular">${completedProjects.length}</strong>
        <span class="muted">All 4 sectors accepted</span>
      </div>
      <div class="panel kpi">
        <span class="kpi-label">Total goals</span>
        <strong class="kpi-val tabular">${totalGoals}</strong>
        <span class="muted">${goat ? `GOAT: ${esc(goat.displayName)} (${goat.goals})` : 'No goals awarded yet'}</span>
      </div>
    </section>`;

  const projectsSection = activeProjects.length
    ? `<div class="proj-grid">${activeProjects.slice(0, 6).map((p) => renderProjectCard(p, nowDate)).join('')}</div>`
    : `<div class="panel empty-state">
        <h3>No active productions running</h3>
        <p class="muted">Start your first animation project to generate the Script, Storyboard, Scenes, and Edit schedule automatically.</p>
        <button class="btn-go" data-action="nav" data-view="projects">Create Project 01</button>
      </div>`;

  const radarItems = radar.slice(0, 6);
  const radarHtml = radarItems.length
    ? radarItems
        .map(
          (item) => `
          <button class="radar-row tier-${item.deadline.tier.toLowerCase()}" data-action="open-sector" data-project-id="${esc(item.project.id)}" data-sector-key="${esc(item.sector.k)}">
            <div class="radar-main">
              <span class="radar-title">${esc(item.sector.n)} · Project ${String(item.project.no).padStart(2, '0')} (${esc(item.project.title)})</span>
              <span class="muted">${esc(item.sector.who.join(' + '))} · ${esc(item.deadline.dueLabel)}</span>
            </div>
            <div class="radar-meta">
              <strong class="tabular">${esc(item.deadline.countdownText)}</strong>
              <span class="tier-text tier-${item.deadline.tier.toLowerCase()}">${esc(item.deadline.label)}</span>
            </div>
          </button>`
        )
        .join('')
    : `<p class="muted empty-inline">All active sector deadlines are either submitted or clear.</p>`;

  const recentActivity = store.activity.slice(0, 8);
  const activityHtml = recentActivity.length
    ? recentActivity
        .map(
          (a) => `
          <div class="feed-row">
            <span class="feed-actor">${esc(a.actor)}</span>
            <span class="feed-msg">${esc(a.summary)}</span>
            <span class="feed-right tabular">
              ${a.pointsDelta !== null && a.pointsDelta !== undefined ? `<strong class="${a.pointsDelta >= 0 ? 'tone-good' : 'tone-red'}">${formatPts(a.pointsDelta)}</strong>` : ''}
              <span class="muted">${esc(fmtRelativeTime(a.createdAt, nowDate.getTime()))}</span>
            </span>
          </div>`
        )
        .join('')
    : `<p class="muted empty-inline">Activity events will appear here as your crew creates projects, finishes tasks, and awards stars.</p>`;

  return `
    ${kpis}
    <section class="section-block">
      <div class="section-head">
        <div>
          <h2>Active productions</h2>
          <p class="muted">Four-sector pipeline status across active channel videos</p>
        </div>
        <button class="btn-ghost" data-action="nav" data-view="projects">Manage projects →</button>
      </div>
      ${projectsSection}
    </section>
    <div class="split-2">
      <section class="panel list-panel">
        <div class="panel-head">
          <h2>Deadline radar</h2>
          <span class="muted tabular">${radar.length} open</span>
        </div>
        <div class="radar-list">${radarHtml}</div>
      </section>
      <section class="panel list-panel">
        <div class="panel-head">
          <h2>Live activity</h2>
          <button class="btn-link" data-action="nav" data-view="activity">View audit log</button>
        </div>
        <div class="feed-list">${activityHtml}</div>
      </section>
    </div>
    <section class="rules-note">
      Goals: early +7 (before the final day) · on time +5 (by end of due day) · late within 7h +3 · later −2.
      Peer stars required: 2 stars for Script, Scenes, and Edit; 1 star from P for Storyboard. Contributors cannot star their own work.
    </section>`;
}
