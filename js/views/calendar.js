/**
 * View: Production Calendar — Monthly schedule mapping sector due dates and daily tasks.
 */

import { SECTOR_META } from '../config.js';
import { isSectorAccepted } from '../scoring.js';
import { isViewer, store } from '../state.js';
import { dateFromStartOffset, esc, fmtFullDate, todayIso, toIsoDateUtc } from '../utils.js';

function buildCalendarIndex() {
  const byDate = new Map(); // 'YYYY-MM-DD' -> { deadlines: [], tasks: [], spans: [] }
  const ensure = (iso) => {
    if (!byDate.has(iso)) byDate.set(iso, { deadlines: [], tasks: [], spans: [] });
    return byDate.get(iso);
  };

  for (const p of store.projects) {
    if (p.status === 'archived') continue;
    for (const s of p.sectors || []) {
      // Due day is off + len - 1 (midnight at end of that day)
      const dueIso = toIsoDateUtc(dateFromStartOffset(p.start, s.off + s.len - 1));
      ensure(dueIso).deadlines.push({ project: p, sector: s, accepted: isSectorAccepted(s) });

      for (let i = 0; i < s.len; i++) {
        const dayIso = toIsoDateUtc(dateFromStartOffset(p.start, s.off + i));
        ensure(dayIso).spans.push({ project: p, sector: s, dayNumber: s.off + i + 1 });
      }

      for (const t of s.todos || []) {
        const taskIso = toIsoDateUtc(dateFromStartOffset(p.start, s.off + t.dayIndex));
        ensure(taskIso).tasks.push({ project: p, sector: s, task: t });
      }
    }
  }
  return byDate;
}

export function renderCalendar() {
  const year = store.calendarYear;
  const month = store.calendarMonth;
  const firstOfMonth = new Date(Date.UTC(year, month, 1));
  const monthLabel = firstOfMonth.toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  // Monday-first grid
  const startDow = (firstOfMonth.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const today = todayIso();
  const selected = store.calendarSelectedDate || today;
  const index = buildCalendarIndex();
  const readonly = isViewer();

  const cells = [];
  for (let pad = 0; pad < startDow; pad++) {
    cells.push('<div class="cal-cell is-pad" aria-hidden="true"></div>');
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const info = index.get(iso);
    const dlCount = info?.deadlines.length || 0;
    const taskCount = info?.tasks.length || 0;
    const doneTasks = info?.tasks.filter((x) => x.task.d).length || 0;
    const spanCount = info?.spans.length || 0;
    const isToday = iso === today;
    const isSelected = iso === selected;

    const dlMarkers = (info?.deadlines || [])
      .slice(0, 2)
      .map(
        (item) =>
          `<span class="cal-due ${item.accepted ? 'is-done' : ''}">${esc(item.sector.n)} · P${item.project.no}</span>`
      )
      .join('');

    cells.push(`
      <button
        type="button"
        class="cal-cell ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${dlCount ? 'has-due' : ''}"
        data-action="cal-select"
        data-date="${iso}"
        aria-pressed="${isSelected}"
      >
        <div class="cal-cell-top">
          <span class="tabular cal-num">${d}</span>
          ${taskCount ? `<span class="tabular muted cal-tcount">${doneTasks}/${taskCount}</span>` : ''}
        </div>
        <div class="cal-markers">
          ${dlMarkers}
          ${dlCount > 2 ? `<span class="muted">+${dlCount - 2} more</span>` : ''}
          ${!dlCount && spanCount ? `<span class="cal-span-bar" title="${spanCount} active sector(s)"></span>` : ''}
        </div>
      </button>`);
  }

  const selInfo = index.get(selected) || { deadlines: [], tasks: [], spans: [] };

  const selDeadlines = selInfo.deadlines.length
    ? selInfo.deadlines
        .map(
          (item) => `
        <button type="button" class="cal-inspect-row" data-action="open-sector" data-project-id="${esc(item.project.id)}" data-sector-key="${esc(item.sector.k)}">
          <span><strong>${esc(item.sector.n)}</strong> — Project ${String(item.project.no).padStart(2, '0')} (${esc(item.project.title)})</span>
          <span class="${item.accepted ? 'tone-good' : 'tone-amber'}">${item.accepted ? 'Accepted' : 'Due midnight'}</span>
        </button>`
        )
        .join('')
    : '<p class="muted empty-inline">No sector deadlines due on this date.</p>';

  const selTasks = selInfo.tasks.length
    ? selInfo.tasks
        .map(
          (item) => `
        <div class="tl-item ${item.task.d ? 'is-done' : ''}">
          <button
            type="button"
            class="tl-check"
            data-action="toggle-task"
            data-task-id="${esc(item.task.id)}"
            data-sector-id="${esc(item.sector.id)}"
            ${readonly ? 'disabled' : ''}
            aria-label="Toggle task"
          >${item.task.d ? '◉' : '○'}</button>
          <div class="tl-body">
            <span class="tl-text">${esc(item.task.t)}</span>
            <span class="tl-stamp">P${item.project.no} · ${esc(item.sector.n)}</span>
          </div>
        </div>`
        )
        .join('')
    : '<p class="muted empty-inline">No tasks scheduled for this date.</p>';

  const selActive = selInfo.spans.length
    ? selInfo.spans
        .map((item) => {
          const meta = SECTOR_META[item.sector.k] || { glyph: '·' };
          return `
            <button type="button" class="cal-inspect-row" data-action="open-sector" data-project-id="${esc(item.project.id)}" data-sector-key="${esc(item.sector.k)}">
              <span>${meta.glyph} ${esc(item.sector.n)} · Project ${String(item.project.no).padStart(2, '0')}</span>
              <span class="muted tabular">Day ${item.dayNumber} · ${esc(item.sector.who.join('+'))}</span>
            </button>`;
        })
        .join('')
    : '<p class="muted empty-inline">No active sectors scheduled on this date.</p>';

  return `
    <div class="cal-layout">
      <section class="panel cal-board">
        <div class="cal-head">
          <h2>${esc(monthLabel)}</h2>
          <div class="cal-nav">
            <button type="button" class="btn-ghost-sm" data-action="cal-prev">← Prev</button>
            <button type="button" class="btn-ghost-sm" data-action="cal-today">Today</button>
            <button type="button" class="btn-ghost-sm" data-action="cal-next">Next →</button>
          </div>
        </div>
        <div class="cal-weekdays" aria-hidden="true">
          <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
        </div>
        <div class="cal-grid">${cells.join('')}</div>
      </section>

      <aside class="panel cal-inspector" aria-label="Selected day details">
        <div class="panel-head">
          <h2>${esc(fmtFullDate(selected))}</h2>
          <span class="muted tabular">${esc(selected)}</span>
        </div>
        <div class="cal-section">
          <h3>Deadlines</h3>
          ${selDeadlines}
        </div>
        <div class="cal-section">
          <h3>Tasks</h3>
          <div class="tl-rail">${selTasks}</div>
        </div>
        <div class="cal-section">
          <h3>Active sectors</h3>
          ${selActive}
        </div>
      </aside>
    </div>`;
}
