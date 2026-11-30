/**
 * View: GOAT Leaderboard & Production Streaks
 */

import { computeLeaderboard } from '../scoring.js';
import { getNow, store } from '../state.js';
import { esc, formatPts } from '../utils.js';

export function renderLeaderboard() {
  const nowMs = getNow().getTime();
  const range = store.leaderboardRange || 'all';
  const rows = computeLeaderboard(store.projects, store.members, range, nowMs);
  const goats = rows.filter((r) => r.isGoat);
  const maxGoals = Math.max(1, ...rows.map((r) => Math.max(0, r.goals)));

  const spotlight = goats.length
    ? `<section class="panel goat-spotlight">
        <div class="goat-crown" aria-hidden="true">GOAT CROWN</div>
        <div class="goat-names">${goats.map((g) => esc(g.displayName)).join(' &amp; ')}</div>
        <div class="goat-score tabular">${goats[0].goals} GOALS</div>
        <div class="goat-sub muted tabular">
          ${goats[0].weekGoals !== 0 ? `${formatPts(goats[0].weekGoals)} this week · ` : ''}
          ${goats[0].earlyCount} early (+7) · ${goats[0].streak} on-time delivery streak
        </div>
      </section>`
    : `<section class="panel goat-spotlight is-empty">
        <div class="goat-crown">GOAT CROWN UNCLAIMED</div>
        <div class="goat-names">Awaiting first accepted sector</div>
        <div class="goat-sub muted">Submit work and collect peer stars to claim the crown.</div>
      </section>`;

  const barsHtml = rows
    .map((r) => {
      const pct = r.goals > 0 ? Math.max(4, Math.round((r.goals / maxGoals) * 100)) : 0;
      return `
        <div class="lb-bar-row ${r.isGoat ? 'is-goat' : ''}">
          <div class="lb-who">
            <strong>${esc(r.code)}</strong>
            <span class="muted">${esc(r.roleLabel)}</span>
          </div>
          <div class="lb-track">
            <i style="transform:scaleX(${pct / 100})"></i>
          </div>
          <div class="lb-score tabular">
            <strong>${r.goals}</strong>
            <span class="muted">${r.isGoat ? 'GOAT' : 'goals'}</span>
          </div>
        </div>`;
    })
    .join('');

  const tableRows = rows
    .map(
      (r) => `
      <tr class="${r.isGoat ? 'is-goat-row' : ''}">
        <td>
          <strong>${esc(r.code)}</strong>
          ${r.displayName !== r.code ? `<span class="muted"> · ${esc(r.displayName)}</span>` : ''}
          ${r.isGoat ? `<span class="goat-inline">GOAT</span>` : ''}
        </td>
        <td class="muted">${esc(r.roleLabel)}</td>
        <td class="num tabular"><strong>${r.goals}</strong></td>
        <td class="num tabular ${r.streak >= 2 ? 'tone-good' : ''}">${r.streak}</td>
        <td class="num tabular">${r.earlyCount}</td>
        <td class="num tabular">${r.onTimeCount}</td>
        <td class="num tabular ${r.lateCount > 0 ? 'tone-amber' : 'muted'}">${r.lateCount}</td>
        <td class="num tabular">${r.tasksCompleted}</td>
        <td class="num tabular">${r.starsGiven}</td>
      </tr>`
    )
    .join('');

  return `
    <div class="toolbar-row">
      <div>
        <h2>GOAT Leaderboard</h2>
        <p class="muted">Server-authoritative goals and on-time production streaks</p>
      </div>
      <div class="seg-tabs" role="tablist" aria-label="Leaderboard timeframe">
        <button role="tab" aria-selected="${range === 'week'}" class="${range === 'week' ? 'on' : ''}" data-action="lb-range" data-range="week">This week</button>
        <button role="tab" aria-selected="${range === 'month'}" class="${range === 'month' ? 'on' : ''}" data-action="lb-range" data-range="month">This month</button>
        <button role="tab" aria-selected="${range === 'all'}" class="${range === 'all' ? 'on' : ''}" data-action="lb-range" data-range="all">All time</button>
      </div>
    </div>

    ${spotlight}

    <section class="panel lb-bars-panel">
      <div class="panel-head">
        <h3>Goal standings</h3>
        <span class="muted">Early +7 · On time +5 · ≤7h late +3 · Later −2</span>
      </div>
      <div class="lb-bars">${barsHtml}</div>
    </section>

    <section class="panel table-panel">
      <div class="panel-head">
        <h3>Production streaks &amp; telemetry</h3>
        <span class="muted">Consecutive on-time deliveries &amp; review throughput</span>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Crew</th>
              <th>Focus</th>
              <th class="num">Goals</th>
              <th class="num">Streak</th>
              <th class="num">Early (+7)</th>
              <th class="num">On time (+5)</th>
              <th class="num">Late</th>
              <th class="num">Tasks done</th>
              <th class="num">Stars given</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </section>`;
}
