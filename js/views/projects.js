/**
 * View: Projects & Archive Workspace
 */

import { getNow, isViewer, store } from '../state.js';
import { esc, todayIso } from '../utils.js';
import { renderProjectCard } from './dashboard.js';

export function renderProjects() {
  const nowDate = getNow();
  const readonly = isViewer();
  const activeCount = store.projects.filter((p) => p.status !== 'archived').length;
  const archivedCount = store.projects.filter((p) => p.status === 'archived').length;

  const query = store.projectSearch.trim().toLowerCase();
  const filtered = store.projects.filter((p) => {
    if (store.projectFilter === 'active' && p.status === 'archived') return false;
    if (store.projectFilter === 'archived' && p.status !== 'archived') return false;
    if (query && !p.title.toLowerCase().includes(query) && !`project ${p.no}`.includes(query)) {
      return false;
    }
    return true;
  });

  const intakeForm = readonly
    ? `<div class="panel readonly-banner">You are in <strong>Viewer</strong> mode (read-only). Switch to D, V, P, or another crew member to start a new project.</div>`
    : `<form class="panel intake-form" id="new-project-form" novalidate>
        <div class="intake-head">
          <h2>Start a new animation project</h2>
          <span class="muted">Auto-splits 20% Script · 20% Storyboard · 40% Scenes · 20% Edit</span>
        </div>
        <div class="intake-grid">
          <div class="field">
            <label for="np-title">Video title</label>
            <input id="np-title" name="title" type="text" placeholder="e.g. The Last Frame" maxlength="80" required />
          </div>
          <div class="field">
            <label for="np-days">Days (4–365)</label>
            <input id="np-days" name="days" type="number" min="4" max="365" value="30" required />
          </div>
          <div class="field">
            <label for="np-start">Start date</label>
            <input id="np-start" name="start" type="date" value="${esc(todayIso())}" required />
          </div>
          <div class="field field-cta">
            <button type="submit" class="btn-go">Start project</button>
          </div>
        </div>
        <div class="form-error" id="np-error" role="alert" aria-live="polite"></div>
      </form>`;

  const cardsHtml = filtered.length
    ? `<div class="proj-grid">${filtered.map((p) => renderProjectCard(p, nowDate)).join('')}</div>`
    : `<div class="panel empty-state">
        <h3>${store.projectFilter === 'archived' ? 'No archived projects' : 'No matching projects'}</h3>
        <p class="muted">${
          query
            ? `No projects match "${esc(store.projectSearch)}".`
            : store.projectFilter === 'archived'
              ? 'Archived productions keep their GOAT history intact without cluttering active work.'
              : 'Name your video above to spin up a four-sector production schedule.'
        }</p>
      </div>`;

  return `
    ${intakeForm}
    <div class="toolbar-row">
      <div class="seg-tabs" role="tablist" aria-label="Project status filter">
        <button role="tab" aria-selected="${store.projectFilter === 'active'}" class="${store.projectFilter === 'active' ? 'on' : ''}" data-action="project-filter" data-filter="active">Active (${activeCount})</button>
        <button role="tab" aria-selected="${store.projectFilter === 'archived'}" class="${store.projectFilter === 'archived' ? 'on' : ''}" data-action="project-filter" data-filter="archived">Archived (${archivedCount})</button>
        <button role="tab" aria-selected="${store.projectFilter === 'all'}" class="${store.projectFilter === 'all' ? 'on' : ''}" data-action="project-filter" data-filter="all">All (${store.projects.length})</button>
      </div>
      <div class="search-wrap">
        <input type="search" id="project-search" placeholder="Filter by title or number..." value="${esc(store.projectSearch)}" aria-label="Filter projects" />
      </div>
    </div>
    ${cardsHtml}`;
}
