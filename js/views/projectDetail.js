/**
 * View: Project Control — Visual Production Pipeline, 4 Distinct Sector Workspaces,
 * Deadline Engine, Production Timeline, Peer Review & Version History.
 */

import { SECTOR_META, STATUS_LABELS } from '../config.js';
import { getDeadlineState } from '../deadlines.js';
import { getApprovalProgress, isSectorAccepted, projectPercent } from '../scoring.js';
import { countWords, estimateRuntimeLabel } from '../scriptParser.js';
import { findProject, getLocalWip, getNow, hasUnseenScriptUpdate, isViewer, store } from '../state.js';
import {
  dateFromStartOffset,
  esc,
  fmtRelativeTime,
  fmtShortDate,
  fmtTimeShort,
  formatPts,
} from '../utils.js';

function renderPipeline(project) {
  const nodes = (project.sectors || [])
    .map((s) => {
      const meta = SECTOR_META[s.k] || { glyph: '·', name: s.n };
      const accepted = isSectorAccepted(s);
      const stateClass = accepted ? 'pipe-done' : s.sub ? 'pipe-review' : s.status > 0 ? 'pipe-active' : 'pipe-idle';
      const symbol = accepted ? '✓' : s.sub ? '★' : s.status === 2 ? '●' : s.status === 1 ? '◐' : '○';
      const subText = accepted
        ? `Accepted ${formatPts(s.pts)}`
        : s.sub
          ? 'In review'
          : STATUS_LABELS[s.status];
      return `
        <button class="pipe-node ${stateClass}" data-action="scroll-sector" data-sector-key="${esc(s.k)}">
          <span class="pipe-top">
            <span class="pipe-glyph" aria-hidden="true">${meta.glyph}</span>
            <span class="pipe-symbol" aria-hidden="true">${symbol}</span>
          </span>
          <strong class="pipe-name">${esc(s.n)}</strong>
          <span class="pipe-meta">${esc(s.who.join(' + '))} · ${esc(subText)}</span>
        </button>`;
    })
    .join('<span class="pipe-arrow" aria-hidden="true">→</span>');

  const allAccepted = project.sectors?.length && project.sectors.every(isSectorAccepted);
  return `
    <section class="panel pipeline-wrap" aria-label="Visual production pipeline">
      <div class="pipeline-track">
        ${nodes}
        <span class="pipe-arrow" aria-hidden="true">→</span>
        <div class="pipe-node pipe-release ${allAccepted ? 'pipe-done' : 'pipe-idle'}">
          <span class="pipe-top"><span class="pipe-glyph" aria-hidden="true">▶</span><span class="pipe-symbol">${allAccepted ? '✓' : '○'}</span></span>
          <strong class="pipe-name">Release</strong>
          <span class="pipe-meta">${allAccepted ? 'Ready to publish' : 'Awaiting sectors'}</span>
        </div>
      </div>
    </section>`;
}

export function renderSectorCard(project, sector, nowDate) {
  const meta = SECTOR_META[sector.k] || { glyph: '·', labTitle: sector.n, name: sector.n };
  const dl = getDeadlineState(project, sector, nowDate);
  const readonly = isViewer();
  const accepted = isSectorAccepted(sector);
  const approval = getApprovalProgress(sector, store.members);
  const activeCrew = store.members.filter((m) => m.active);
  const showAssigneeEditor = !readonly && activeCrew.length > 3 && !sector.sub;

  // Group tasks by day index
  const byDay = new Map();
  for (const t of sector.todos || []) {
    if (!byDay.has(t.dayIndex)) byDay.set(t.dayIndex, []);
    byDay.get(t.dayIndex).push(t);
  }

  let timelineHtml = '';
  for (let i = 0; i < sector.len; i++) {
    const dayKey = `${sector.id}:${i}`;
    const isOpen = Boolean(store.openDays[dayKey]);
    const list = byDay.get(i) || [];
    const doneCount = list.filter((t) => t.d).length;
    const dayDate = fmtShortDate(dateFromStartOffset(project.start, sector.off + i));

    const tasksHtml = list.length
      ? list
          .map(
            (t) => `
          <div class="tl-item ${t.d ? 'is-done' : ''}" data-task-id="${esc(t.id)}">
            <button
              type="button"
              class="tl-check"
              data-action="toggle-task"
              data-task-id="${esc(t.id)}"
              data-sector-id="${esc(sector.id)}"
              aria-label="${t.d ? 'Mark incomplete' : 'Mark complete'}"
              ${readonly ? 'disabled' : ''}
            >${t.d ? '◉' : '○'}</button>
            <div class="tl-body">
              <span class="tl-text">${esc(t.t)}</span>
              ${
                t.d && (t.completedBy || t.completedAt)
                  ? `<span class="tl-stamp">${esc(t.completedBy || '')}${t.completedAt ? ` · ${esc(fmtTimeShort(t.completedAt))}` : ''}</span>`
                  : ''
              }
            </div>
            ${
              readonly
                ? ''
                : `<button type="button" class="tl-del" data-action="delete-task" data-task-id="${esc(t.id)}" data-sector-id="${esc(sector.id)}" aria-label="Remove task">×</button>`
            }
          </div>`
          )
          .join('')
      : `<div class="tl-empty muted">No tasks logged for this day yet.</div>`;

    timelineHtml += `
      <div class="tl-day ${isOpen ? 'is-open' : ''}" data-day-key="${esc(dayKey)}">
        <button type="button" class="tl-day-head" data-action="toggle-day" data-day-key="${esc(dayKey)}" aria-expanded="${isOpen}">
          <span class="tl-day-label">
            <span class="tl-caret" aria-hidden="true">${isOpen ? '▾' : '▸'}</span>
            <strong>Day ${String(sector.off + i + 1).padStart(2, '0')}</strong>
            <span class="muted">· ${esc(dayDate)}</span>
          </span>
          <span class="tabular ${doneCount === list.length && list.length > 0 ? 'tone-good' : 'muted'}">${doneCount}/${list.length}</span>
        </button>
        <div class="tl-day-body" ${isOpen ? '' : 'hidden'}>
          <div class="tl-rail">${tasksHtml}</div>
          ${
            readonly
              ? ''
              : `<form class="tl-add" data-action="add-task-form" data-sector-id="${esc(sector.id)}" data-day-index="${i}">
                  <input type="text" name="title" placeholder="Add a production task..." maxlength="100" autocomplete="off" aria-label="Add task for Day ${sector.off + i + 1}" />
                  <button type="submit" class="btn-ghost-sm">Add</button>
                </form>`
          }
        </div>
      </div>`;
  }

  // Approval / Submission section
  let reviewHtml = '';
  if (!sector.sub) {
    reviewHtml = `
      <div class="review-box">
        <div class="review-row">
          <span class="muted">Ready for peer review? Submit to lock deadline timestamp &amp; calculate goals.</span>
          <button
            type="button"
            class="btn-go"
            data-action="submit-sector"
            data-sector-id="${esc(sector.id)}"
            ${readonly ? 'disabled' : ''}
          >Submit work${sector.version > 0 ? ` (v${sector.version + 1})` : ''}</button>
        </div>
      </div>`;
  } else if (accepted) {
    reviewHtml = `
      <div class="review-box is-accepted">
        <div class="review-row">
          <div>
            <span class="stamp ${sector.pts >= 0 ? 'pos' : 'neg'}">ACCEPTED ${'★'.repeat(Math.max(1, approval.count))} ${formatPts(sector.pts)} GOALS EACH</span>
            <div class="muted" style="margin-top:6px">
              v${sector.version} · Awarded to ${esc(sector.who.join(' + '))} · Starred by ${esc(approval.starred.join(', '))}
            </div>
          </div>
          ${
            readonly
              ? ''
              : `<button type="button" class="btn-link" data-action="withdraw-sector" data-sector-id="${esc(sector.id)}">Undo / withdraw</button>`
          }
        </div>
      </div>`;
  } else {
    const starButtons = approval.approvers
      .map((code) => {
        const isOn = Boolean(sector.ok && sector.ok[code]);
        const isCurrentActor = store.actor === code;
        const canClick = !readonly && isCurrentActor && !sector.who.includes(store.actor);
        const titleHint = readonly
          ? 'Switch out of Viewer mode to review'
          : sector.who.includes(store.actor)
            ? 'You cannot star your own assigned sector'
            : !isCurrentActor
              ? `Switch active identity to ${code} to give ${code}'s star`
              : isOn
                ? 'Remove your star'
                : 'Approve with your star';
        return `
          <button
            type="button"
            class="btn-star ${isOn ? 'on' : ''}"
            data-action="toggle-star"
            data-sector-id="${esc(sector.id)}"
            data-approver="${esc(code)}"
            title="${esc(titleHint)}"
            ${canClick ? '' : 'disabled'}
          >${isOn ? '★' : '☆'} ${esc(code)}</button>`;
      })
      .join('');

    const ownWorkNote =
      !readonly && sector.who.includes(store.actor)
        ? `<div class="muted" style="margin-top:6px">You are assigned to this sector — awaiting peer stars from ${esc(approval.approvers.join(' & '))}.</div>`
        : '';

    reviewHtml = `
      <div class="review-box is-waiting">
        <div class="review-top">
          <span class="stamp wait">AWAITING ★ ${approval.count}/${approval.required} · v${sector.version}</span>
          <span class="muted tabular">${formatPts(sector.pts)} goals each once ${approval.required} star${approval.required === 1 ? '' : 's'} given</span>
        </div>
        <div class="review-actions">
          ${starButtons}
          ${
            readonly
              ? ''
              : `<button type="button" class="btn-ghost-sm" data-action="reject-sector" data-sector-id="${esc(sector.id)}">Request changes</button>
                 <button type="button" class="btn-link" data-action="withdraw-sector" data-sector-id="${esc(sector.id)}">Withdraw</button>`
          }
        </div>
        ${ownWorkNote}
      </div>`;
  }

  // Version history log
  const historyList = Array.isArray(sector.history) ? [...sector.history].reverse() : [];
  const historyHtml = historyList.length
    ? `<details class="ver-history">
        <summary>Version history (${historyList.length} event${historyList.length === 1 ? '' : 's'})</summary>
        <div class="ver-list">
          ${historyList
            .map(
              (h) => `
            <div class="ver-row">
              <span class="tabular">v${h.version || 1}</span>
              <span>${esc(h.actor || '')} · ${esc(String(h.action || '').replace(/_/g, ' '))}${h.points !== undefined && h.points !== null ? ` (${formatPts(h.points)})` : ''}${h.note ? ` — "${esc(h.note)}"` : ''}</span>
              <span class="muted tabular">${esc(fmtRelativeTime(h.timestamp, nowDate.getTime()))}</span>
            </div>`
            )
            .join('')}
        </div>
      </details>`
    : '';

  const assigneeRow = showAssigneeEditor
    ? `<div class="assignee-bar">
        <span class="muted">Assigned:</span>
        ${activeCrew
          .map((m) => {
            const assigned = sector.who.includes(m.code);
            return `<button type="button" class="chip-btn ${assigned ? 'on' : ''}" data-action="toggle-assignee" data-sector-id="${esc(sector.id)}" data-member="${esc(m.code)}">${esc(m.code)}</button>`;
          })
          .join('')}
      </div>`
    : '';

  // Script Vault strip inside Script Lab sector
  let scriptVaultHtml = '';
  if (sector.k === 'script') {
    const sm = sector.scriptMeta || null;
    const localWip = getLocalWip(project.id);
    const hasLocalWip = Boolean(localWip && localWip.content && localWip.content.trim());
    const hasCloudWip = Boolean(sm && sm.hasWip);
    const hasDrafts = Boolean(sm && sm.draftCount > 0);
    const unseen = hasUnseenScriptUpdate(project.id, sm);
    const wipWords = hasLocalWip ? countWords(localWip.content) : sm?.wipWordCount || 0;
    const wipBy = hasLocalWip ? localWip.updatedBy : sm?.wipUpdatedBy;
    const openNotes = sm?.openNotesCount || 0;
    const latestBy = sm?.uploadedBy || 'Crew';
    const latestTime = sm?.uploadedAt ? fmtRelativeTime(sm.uploadedAt, nowDate.getTime()) : '';

    const statusLine = hasDrafts
      ? `<div class="sv-meta">
          <strong>Draft ${sm.latestVersion}</strong>
          <span class="muted">by ${esc(latestBy)}${latestTime ? ` · ${esc(latestTime)}` : ''} · ${sm.wordCount.toLocaleString()} words (${esc(estimateRuntimeLabel(sm.wordCount))})${openNotes ? ` · ${openNotes} open note${openNotes === 1 ? '' : 's'}` : ''}</span>
        </div>
        ${sm.changeNote ? `<div class="sv-note muted">"${esc(sm.changeNote)}"</div>` : ''}`
      : `<div class="sv-meta">
          <strong>Script Vault</strong>
          <span class="muted">No published draft yet — write live with crash-proof auto-save or upload a .txt file.</span>
        </div>`;

    const wipCue =
      hasLocalWip || hasCloudWip
        ? `<div class="sv-wip-cue">
            <span class="sv-dot" aria-hidden="true"></span>
            <span>Auto-saved working edits (${wipWords.toLocaleString()} words${wipBy ? ` · ${esc(wipBy)}` : ''})</span>
          </div>`
        : '';

    const markCue = sm?.mark
      ? `<div class="sv-wip-cue">
          <span>📌 <strong>${esc(sm.mark.markedBy)}</strong> is on ${esc(sm.mark.sceneLabel || `Part ${(sm.mark.blockIndex || 0) + 1}`)}</span>
        </div>`
      : '';

    scriptVaultHtml = `
      <div class="script-vault ${unseen ? 'has-update' : ''}" data-testid="script-vault">
        <div class="sv-top">
          <div class="sv-info">
            <div class="sv-kicker-row">
              <span class="sv-kicker">SCRIPT VAULT</span>
              ${unseen ? `<span class="sv-updated">Updated</span>` : ''}
            </div>
            ${statusLine}
            ${wipCue}
            ${markCue}
          </div>
          <div class="sv-actions">
            ${
              hasDrafts || hasCloudWip || hasLocalWip
                ? `<button type="button" class="btn-go-sm" data-action="open-script-reader" data-project-id="${esc(project.id)}">Read Script${hasDrafts ? ` (v${sm.latestVersion})` : ''}</button>`
                : ''
            }
            ${
              readonly
                ? ''
                : `<button type="button" class="${hasDrafts ? 'btn-ghost-sm' : 'btn-go-sm'}" data-action="open-script-studio" data-project-id="${esc(project.id)}" data-tab="write">${hasLocalWip || hasCloudWip ? 'Resume Writing' : hasDrafts ? 'Write / Edit' : 'Write Script'}</button>
                   <button type="button" class="btn-ghost-sm" data-action="open-script-studio" data-project-id="${esc(project.id)}" data-tab="upload">Upload .txt</button>`
            }
          </div>
        </div>
      </div>`;
  }

  return `
    <section class="panel sector-card state-${sector.status} ${accepted ? 'state-accepted' : ''}" data-sector-id="${esc(sector.id)}" data-sector-key="${esc(sector.k)}">
      <div class="sector-head">
        <div>
          <span class="sector-kicker"><span class="glyph" aria-hidden="true">${meta.glyph}</span> ${esc(meta.labTitle)}</span>
          <h3>${esc(sector.n)}</h3>
        </div>
        <div class="sector-who tabular">
          <strong>${esc(sector.who.join(' + '))}</strong>
          <span class="muted">Days ${sector.off + 1}–${sector.off + sector.len}</span>
        </div>
      </div>

      <div class="dl-box tier-${dl.tier.toLowerCase()}">
        <div class="dl-box-top">
          <span class="dl-box-label">Deadline · ${esc(dl.label)}</span>
          <strong class="tabular">${esc(dl.countdownText)}</strong>
        </div>
        <div class="dl-bar"><i style="transform:scaleX(${dl.timeProgressPct / 100})"></i></div>
        <div class="dl-box-sub muted">${esc(dl.dueLabel)}</div>
      </div>

      <div class="status-seg" role="group" aria-label="Sector status">
        ${STATUS_LABELS.map(
          (label, idx) => `
          <button
            type="button"
            class="seg-s${idx} ${sector.status === idx ? 'on' : ''}"
            data-action="set-status"
            data-sector-id="${esc(sector.id)}"
            data-status="${idx}"
            ${readonly ? 'disabled' : ''}
          >${idx + 1}. ${esc(label)}</button>`
        ).join('')}
      </div>

      ${assigneeRow}
      ${scriptVaultHtml}

      <div class="timeline-wrap" aria-label="Daily production timeline">
        ${timelineHtml}
      </div>

      ${reviewHtml}
      ${historyHtml}
    </section>`;
}

export function renderProjectDetail() {
  const project = findProject(store.activeProjectId);
  if (!project) {
    return `<div class="panel empty-state">
      <h3>Project not found</h3>
      <button class="btn-go" data-action="nav" data-view="projects">Back to projects</button>
    </div>`;
  }

  const nowDate = getNow();
  const pct = projectPercent(project);
  const readonly = isViewer();
  const startStr = fmtShortDate(dateFromStartOffset(project.start, 0));
  const endStr = fmtShortDate(dateFromStartOffset(project.start, Math.max(0, project.days - 1)));
  const isArchived = project.status === 'archived';

  const devClockBar = store.devMode
    ? `<div class="panel dev-clock-bar">
        <span>Developer Simulation Clock:</span>
        <input type="datetime-local" id="dev-sim-clock" value="${esc(store.simClock)}" aria-label="Simulated lab clock" />
        ${store.simClock ? `<button type="button" class="btn-ghost-sm" data-action="reset-sim-clock">Use real time</button>` : `<span class="muted">Using real server time</span>`}
      </div>`
    : '';

  return `
    <div class="detail-top">
      <button type="button" class="btn-ghost" data-action="nav" data-view="projects">← All projects</button>
      ${
        readonly
          ? ''
          : `<div class="detail-actions">
              <button type="button" class="btn-ghost" data-action="toggle-archive" data-project-id="${esc(project.id)}">
                ${isArchived ? 'Restore project' : 'Archive project'}
              </button>
              <button type="button" class="btn-danger-ghost" data-action="ask-delete-project" data-project-id="${esc(project.id)}">
                Delete permanently
              </button>
            </div>`
      }
    </div>

    <section class="panel detail-hero">
      <div class="detail-hero-row">
        <div>
          <span class="proj-no">Project ${String(project.no).padStart(2, '0')} · ${project.days} days · ${esc(startStr)} to ${esc(endStr)} ${isArchived ? '· ARCHIVED' : ''}</span>
          <h2 class="detail-title">${esc(project.title)}</h2>
        </div>
        <div class="detail-pct">
          <strong class="tabular">${pct}%</strong>
          <span class="muted">Complete</span>
        </div>
      </div>
      <div class="progress-track"><i style="transform:scaleX(${pct / 100})"></i></div>
    </section>

    ${devClockBar}
    ${renderPipeline(project)}

    <div class="sector-grid" id="sector-grid">
      ${(project.sectors || []).map((s) => renderSectorCard(project, s, nowDate)).join('')}
    </div>`;
}
