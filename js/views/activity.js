/**
 * View: Activity Audit Log — Filterable production event stream from shared D1 activity table.
 */

import { getNow, store } from '../state.js';
import { esc, fmtRelativeTime, fmtTimeShort, formatPts } from '../utils.js';

const CATEGORIES = [
  { id: 'ALL', label: 'All events' },
  { id: 'SCRIPTS', label: 'Scripts' },
  { id: 'GOALS', label: 'Goals & stars' },
  { id: 'SUBMISSIONS', label: 'Submissions' },
  { id: 'TASKS', label: 'Tasks' },
  { id: 'PROJECTS', label: 'Projects' },
];

function matchesCategory(eventType, cat) {
  if (cat === 'ALL') return true;
  if (cat === 'SCRIPTS') return ['SCRIPT_UPLOADED', 'SCRIPT_NOTE_ADDED'].includes(eventType);
  if (cat === 'GOALS') return ['GOAL_AWARDED', 'SECTOR_STARRED'].includes(eventType);
  if (cat === 'SUBMISSIONS') return ['SECTOR_SUBMITTED', 'SECTOR_REJECTED', 'SECTOR_WITHDRAWN'].includes(eventType);
  if (cat === 'TASKS') return eventType === 'TASK_COMPLETED';
  if (cat === 'PROJECTS') return ['PROJECT_CREATED', 'PROJECT_ARCHIVED', 'PROJECT_RESTORED', 'PROJECT_DELETED', 'LEGACY_IMPORT', 'MEMBER_ADDED'].includes(eventType);
  return true;
}

export function renderActivity() {
  const nowMs = getNow().getTime();
  const cat = store.activityFilter || 'ALL';
  const actorFilter = store.activityActorFilter || 'ALL';

  const items = store.activity.filter((a) => {
    if (!matchesCategory(a.eventType, cat)) return false;
    if (actorFilter !== 'ALL' && a.actor !== actorFilter) return false;
    return true;
  });

  const actorOptions = [
    `<option value="ALL" ${actorFilter === 'ALL' ? 'selected' : ''}>All crew</option>`,
    ...store.members.map(
      (m) => `<option value="${esc(m.code)}" ${actorFilter === m.code ? 'selected' : ''}>${esc(m.code)} · ${esc(m.displayName)}</option>`
    ),
  ].join('');

  const rowsHtml = items.length
    ? items
        .map(
          (a) => `
          <tr>
            <td class="tabular muted">${esc(fmtRelativeTime(a.createdAt, nowMs))} · ${esc(fmtTimeShort(a.createdAt))}</td>
            <td><strong>${esc(a.actor)}</strong></td>
            <td class="muted">${esc(a.eventType.replace(/_/g, ' '))}</td>
            <td>${esc(a.summary)}</td>
            <td class="num tabular">
              ${
                a.pointsDelta !== null && a.pointsDelta !== undefined
                  ? `<strong class="${a.pointsDelta >= 0 ? 'tone-good' : 'tone-red'}">${formatPts(a.pointsDelta)}</strong>`
                  : '<span class="muted">—</span>'
              }
            </td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="5" class="muted" style="text-align:center;padding:28px">No matching activity events yet.</td></tr>`;

  return `
    <div class="toolbar-row">
      <div class="seg-tabs" role="tablist" aria-label="Filter activity category">
        ${CATEGORIES.map(
          (c) => `
          <button role="tab" aria-selected="${cat === c.id}" class="${cat === c.id ? 'on' : ''}" data-action="act-filter" data-filter="${c.id}">${esc(c.label)}</button>`
        ).join('')}
      </div>
      <div class="search-wrap">
        <select id="activity-actor-filter" aria-label="Filter by crew member">${actorOptions}</select>
      </div>
    </div>

    <section class="panel table-panel">
      <div class="panel-head">
        <h2>Shared activity audit log</h2>
        <span class="muted tabular">${items.length} event${items.length === 1 ? '' : 's'}</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Event</th>
              <th>Summary</th>
              <th class="num">Goals</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>`;
}
