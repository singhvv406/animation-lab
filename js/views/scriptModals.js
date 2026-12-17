/**
 * Views: Script Studio (Live Writer + Crash-Proof Auto-Save + File Upload)
 *        & Auto-Formatted Screenplay Reader Modal (Draft History + Review Notes + Quick Star Bar)
 */

import { STATUS_LABELS } from '../config.js';
import { getApprovalProgress, isSectorAccepted } from '../scoring.js';
import {
  countWords,
  estimateRuntimeLabel,
  parseScriptBlocks,
  renderFormattedScriptHtml,
  renderRawScriptHtml,
} from '../scriptParser.js';
import {
  findProject,
  getLocalWip,
  getNow,
  getProjectScriptBundle,
  isViewer,
  store,
} from '../state.js';
import { esc, fmtRelativeTime, formatPts } from '../utils.js';

export function getStudioSaveStatusMeta(localWip, cloudWip) {
  const hasContent = Boolean((localWip?.content || cloudWip?.content || '').trim());
  if (!hasContent) {
    return { tone: 'idle', label: 'Auto-save ready' };
  }
  if (!navigator.onLine || localWip?.saveState === 'offline') {
    return { tone: 'offline', label: 'Saved on this device · Offline (will sync)' };
  }
  if (localWip?.saveState === 'saving') {
    return { tone: 'saving', label: 'Saved on device · Syncing to cloud…' };
  }
  if (localWip?.saveState === 'error') {
    return { tone: 'warn', label: 'Saved on this device · Cloud retry pending' };
  }
  if (localWip?.dirty) {
    return { tone: 'saving', label: 'Saved on device · Syncing shortly…' };
  }
  return { tone: 'saved', label: 'All changes saved (local + cloud)' };
}

export function getEffectiveStudioContent(projectId) {
  const local = getLocalWip(projectId);
  const bundle = getProjectScriptBundle(projectId);
  if (local && typeof local.content === 'string') {
    return {
      content: local.content,
      changeNote: local.changeNote || '',
      sourceFilename: local.sourceFilename || null,
      hasWip: Boolean(local.content.trim()),
    };
  }
  if (bundle.wip && typeof bundle.wip.content === 'string') {
    return {
      content: bundle.wip.content,
      changeNote: bundle.wip.changeNote || '',
      sourceFilename: bundle.wip.sourceFilename || null,
      hasWip: Boolean(bundle.wip.content.trim()),
    };
  }
  const latest = bundle.drafts?.[0] || null;
  return {
    content: latest ? latest.content : '',
    changeNote: '',
    sourceFilename: null,
    hasWip: false,
  };
}

function renderScriptStudioModal(project, sector, modal) {
  const readonly = isViewer();
  const bundle = getProjectScriptBundle(project.id);
  const localWip = getLocalWip(project.id);
  const working = getEffectiveStudioContent(project.id);
  const nextVersion = (bundle.drafts?.[0]?.version || 0) + 1;
  const wordCount = countWords(working.content);
  const runtimeLabel = estimateRuntimeLabel(wordCount);
  const saveMeta = getStudioSaveStatusMeta(localWip, bundle.wip);
  const activeTab = modal.tab || 'write';
  const nowMs = getNow().getTime();

  const conflictBanner = modal.conflictWip
    ? `<div class="scr-banner tone-warn" role="alert">
        <div>
          <strong>Teammate ${esc(modal.conflictWip.updatedBy)} saved newer edits</strong>
          <span class="muted"> (${esc(fmtRelativeTime(modal.conflictWip.updatedAt, nowMs))} · ${modal.conflictWip.wordCount || 0} words). Choose which working copy to keep:</span>
        </div>
        <div class="scr-banner-actions">
          <button type="button" class="btn-ghost-sm" data-action="script-resolve-conflict" data-choice="cloud">Load ${esc(modal.conflictWip.updatedBy)}'s edits</button>
          <button type="button" class="btn-go-sm" data-action="script-resolve-conflict" data-choice="local">Keep my local edits</button>
        </div>
      </div>`
    : '';

  const recoveredBanner =
    modal.recoveredNotice && !modal.conflictWip
      ? `<div class="scr-banner tone-info" role="status">
          <span>${esc(modal.recoveredNotice)}</span>
          <button type="button" class="btn-link" data-action="dismiss-script-notice">Dismiss</button>
        </div>`
      : '';

  let bodyHtml = '';
  if (activeTab === 'write') {
    bodyHtml = `
      <div class="scr-toolbar">
        <div class="scr-snippets" role="group" aria-label="Insert script formatting">
          <button type="button" class="btn-ghost-sm" data-action="script-insert-snippet" data-snippet="scene" ${readonly ? 'disabled' : ''}>+ Scene</button>
          <button type="button" class="btn-ghost-sm" data-action="script-insert-snippet" data-snippet="character" ${readonly ? 'disabled' : ''}>+ Character</button>
          <button type="button" class="btn-ghost-sm" data-action="script-insert-snippet" data-snippet="beat" ${readonly ? 'disabled' : ''}>+ (Beat)</button>
          <button type="button" class="btn-ghost-sm" data-action="script-insert-snippet" data-snippet="sfx" ${readonly ? 'disabled' : ''}>+ [SFX]</button>
          <button type="button" class="btn-ghost-sm" data-action="script-insert-snippet" data-snippet="cam" ${readonly ? 'disabled' : ''}>+ [CAM]</button>
        </div>
        <div class="scr-word-meta tabular muted" id="script-word-meta">
          ${wordCount.toLocaleString()} words · ${esc(runtimeLabel)} est.
        </div>
      </div>
      ${
        working.sourceFilename
          ? `<div class="scr-source-strip">
              <span>Loaded from <strong>${esc(working.sourceFilename)}</strong></span>
              <button type="button" class="btn-link" data-action="script-clear-source">Clear tag</button>
            </div>`
          : ''
      }
      <label class="sr-only" for="script-editor-textarea">Script text</label>
      <textarea
        id="script-editor-textarea"
        class="scr-editor-area"
        name="content"
        placeholder="SCENE 1 — OPENING&#10;&#10;[SFX: Rain taps on the studio window]&#10;&#10;KAI (whispering): Start writing your script here...&#10;&#10;Every keystroke auto-saves instantly on this device and syncs to the shared Lab database."
        spellcheck="true"
        ${readonly ? 'readonly' : ''}
      >${esc(working.content)}</textarea>`;
  } else if (activeTab === 'preview') {
    const parsed = parseScriptBlocks(working.content);
    const { html } = renderFormattedScriptHtml(parsed, { escFn: esc });
    bodyHtml = `
      <div class="scr-preview-meta muted tabular">
        <span>Previewing as teammates will read it</span>
        <span>${parsed.scenes.length} scene${parsed.scenes.length === 1 ? '' : 's'} · ${parsed.wordCount.toLocaleString()} words · ${esc(parsed.runtimeLabel)}</span>
      </div>
      <div class="scr-sheet scr-sheet-preview size-m">${html}</div>`;
  } else {
    bodyHtml = `
      <div class="scr-upload-wrap">
        <div class="scr-dropzone" id="script-dropzone">
          <div class="scr-drop-icon" aria-hidden="true">⌁</div>
          <h3>Upload a script text file</h3>
          <p class="muted">Drop a <strong>.txt</strong>, <strong>.md</strong>, <strong>.fountain</strong>, or <strong>.script</strong> file here (max 150 KB). It will load into your auto-saved working draft so you can inspect or edit before publishing.</p>
          <label class="btn-go scr-file-btn" for="script-file-input">Choose script file</label>
          <input
            type="file"
            id="script-file-input"
            class="sr-only"
            accept=".txt,.md,.fountain,.script,text/plain,text/markdown"
            ${readonly ? 'disabled' : ''}
          />
        </div>
        <div class="scr-upload-tip muted">
          Tip: You can also paste formatted or plain dialogue directly in the <strong>Write</strong> tab. Scene headers (<code>INT.</code>, <code>EXT.</code>, <code>SCENE 1</code>), character cues (<code>NAME: line</code>), parentheticals <code>(whispering)</code>, and cues <code>[SFX: ...]</code> auto-format automatically.
        </div>
      </div>`;
  }

  return `
    <div class="modal-backdrop script-backdrop" role="dialog" aria-modal="true" aria-labelledby="script-studio-title">
      <div class="panel script-modal-shell script-studio-shell">
        <header class="scr-head">
          <div class="scr-head-left">
            <div class="scr-kicker">
              <span>Project ${String(project.no).padStart(2, '0')} · ${esc(project.title)}</span>
              <span aria-hidden="true">·</span>
              <span class="scr-save-status tone-${esc(saveMeta.tone)}" id="script-autosave-status" role="status">${esc(saveMeta.label)}</span>
            </div>
            <h2 id="script-studio-title">Script Studio</h2>
          </div>
          <div class="scr-head-actions">
            ${
              bundle.drafts.length > 0
                ? `<button type="button" class="btn-ghost-sm" data-action="open-script-reader" data-project-id="${esc(project.id)}">Open Reader (${bundle.drafts.length})</button>`
                : ''
            }
            <button type="button" class="btn-ghost-sm" data-action="close-script-modal" aria-label="Close Script Studio">Close</button>
          </div>
        </header>

        ${conflictBanner}
        ${recoveredBanner}

        <div class="scr-studio-tabs">
          <div class="seg-tabs" role="tablist" aria-label="Script Studio mode">
            <button type="button" role="tab" aria-selected="${activeTab === 'write'}" class="${activeTab === 'write' ? 'on' : ''}" data-action="script-studio-tab" data-tab="write">Write</button>
            <button type="button" role="tab" aria-selected="${activeTab === 'preview'}" class="${activeTab === 'preview' ? 'on' : ''}" data-action="script-studio-tab" data-tab="preview">Live Preview</button>
            <button type="button" role="tab" aria-selected="${activeTab === 'upload'}" class="${activeTab === 'upload' ? 'on' : ''}" data-action="script-studio-tab" data-tab="upload">Upload File</button>
          </div>
          <span class="muted tabular">Next version: Draft ${nextVersion}</span>
        </div>

        <div class="scr-studio-body">
          ${bodyHtml}
        </div>

        <form class="scr-studio-footer" id="publish-script-form" data-project-id="${esc(project.id)}">
          <div class="scr-publish-inputs">
            <label class="sr-only" for="script-change-note">Revision note</label>
            <input
              type="text"
              id="script-change-note"
              name="changeNote"
              value="${esc(working.changeNote)}"
              placeholder="Revision note (optional — e.g. tightened Scene 2 dialogue)"
              maxlength="160"
              autocomplete="off"
              ${readonly ? 'disabled' : ''}
            />
          </div>
          <div class="scr-footer-bar">
            <div class="scr-footer-left">
              ${
                !readonly && (working.hasWip || localWip?.content?.trim() || bundle.wip?.content?.trim())
                  ? `<button type="button" class="btn-danger-ghost btn-sm-h" data-action="script-discard-wip" data-project-id="${esc(project.id)}">Discard working edits</button>`
                  : `<span class="muted">Status: ${esc(STATUS_LABELS[sector?.status ?? 0])}</span>`
              }
              <span class="form-error" id="script-studio-error" role="alert">${esc(modal.error || '')}</span>
            </div>
            <div class="scr-footer-right">
              <button type="submit" class="btn-go" ${readonly ? 'disabled' : ''}>Publish Draft ${nextVersion}</button>
            </div>
          </div>
        </form>
      </div>
    </div>`;
}

function renderReaderApprovalFooter(sector) {
  if (!sector) return '';
  const readonly = isViewer();
  const accepted = isSectorAccepted(sector);
  const approval = getApprovalProgress(sector, store.members);

  if (accepted) {
    return `
      <footer class="scr-reader-footer is-accepted">
        <div class="scr-footer-status">
          <span class="stamp ${sector.pts >= 0 ? 'pos' : 'neg'}">ACCEPTED ${'★'.repeat(Math.max(1, approval.count))} ${formatPts(sector.pts)} GOALS EACH</span>
          <span class="muted">Script v${sector.version} · Starred by ${esc(approval.starred.join(', '))}</span>
        </div>
        ${
          readonly
            ? ''
            : `<button type="button" class="btn-link" data-action="withdraw-sector" data-sector-id="${esc(sector.id)}">Undo / withdraw</button>`
        }
      </footer>`;
  }

  if (sector.sub) {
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
              ? `Switch identity to ${code} to give ${code}'s star`
              : isOn
                ? 'Remove your star'
                : 'Approve Script with your star';
        return `
          <button
            type="button"
            class="btn-star ${isOn ? 'on' : ''}"
            data-action="toggle-star"
            data-sector-id="${esc(sector.id)}"
            data-approver="${esc(code)}"
            title="${esc(titleHint)}"
            ${canClick ? '' : 'disabled'}
          >${isOn ? '★' : '☆'} ${isCurrentActor && canClick ? `Approve as ${esc(code)}` : esc(code)}</button>`;
      })
      .join('');

    return `
      <footer class="scr-reader-footer is-waiting">
        <div class="scr-footer-status">
          <span class="stamp wait">AWAITING ★ ${approval.count}/${approval.required}</span>
          <span class="muted tabular">Script v${sector.version} · ${formatPts(sector.pts)} goals each once approved</span>
        </div>
        <div class="scr-footer-stars">
          ${starButtons}
          ${
            readonly
              ? ''
              : `<button type="button" class="btn-ghost-sm" data-action="reject-sector" data-sector-id="${esc(sector.id)}">Request changes</button>`
          }
        </div>
      </footer>`;
  }

  return `
    <footer class="scr-reader-footer">
      <div class="scr-footer-status">
        <strong>Script status: ${esc(STATUS_LABELS[sector.status])}</strong>
        <span class="muted">Incharge: ${esc(sector.who.join(' + '))}</span>
      </div>
      ${
        readonly
          ? `<span class="muted">Viewer mode (read-only)</span>`
          : `<button type="button" class="btn-go-sm" data-action="submit-sector" data-sector-id="${esc(sector.id)}">Submit Script for review</button>`
      }
    </footer>`;
}

function renderScriptReaderModal(project, sector, modal) {
  const readonly = isViewer();
  const bundle = getProjectScriptBundle(project.id);
  const localWip = getLocalWip(project.id);
  const nowMs = getNow().getTime();

  const wipSource =
    localWip && localWip.content && localWip.content.trim()
      ? {
          id: 'wip',
          isWip: true,
          version: null,
          content: localWip.content,
          wordCount: countWords(localWip.content),
          changeNote: localWip.changeNote || '',
          sourceFilename: localWip.sourceFilename || null,
          uploadedBy: localWip.updatedBy || store.actor || 'D',
          createdAt: localWip.updatedAt,
        }
      : bundle.wip && bundle.wip.content && bundle.wip.content.trim()
        ? {
            id: 'wip',
            isWip: true,
            version: null,
            content: bundle.wip.content,
            wordCount: bundle.wip.wordCount || countWords(bundle.wip.content),
            changeNote: bundle.wip.changeNote || '',
            sourceFilename: bundle.wip.sourceFilename || null,
            uploadedBy: bundle.wip.updatedBy || 'D',
            createdAt: bundle.wip.updatedAt,
          }
        : null;

  let activeItem = null;
  if (modal.selectedDraftId === 'wip' && wipSource) {
    activeItem = wipSource;
  } else if (modal.selectedDraftId) {
    activeItem = bundle.drafts.find((d) => d.id === modal.selectedDraftId) || null;
  }
  if (!activeItem) {
    activeItem = bundle.drafts[0] || wipSource || null;
  }

  const format = modal.readerFormat || 'formatted';
  const size = modal.readerSize || 'm';
  const query = modal.searchQuery || '';
  const mobilePane = modal.mobilePane || 'script';

  const parsed = activeItem ? parseScriptBlocks(activeItem.content) : null;
  const mark = bundle.mark || null;
  const totalBlocks = parsed?.blocks?.length || 0;
  const hasMark = Boolean(mark && totalBlocks > 0);
  const focusMarked = modal.focusMarked !== false && hasMark && format === 'formatted' && !query.trim();
  const canMark = !readonly && format === 'formatted';

  const rendered = activeItem
    ? format === 'raw'
      ? renderRawScriptHtml(activeItem.content, { query, escFn: esc })
      : renderFormattedScriptHtml(parsed, {
          query,
          escFn: esc,
          markIndex: hasMark ? mark.blockIndex : null,
          markedBy: mark?.markedBy || 'D',
          focusMarked,
          canMark,
        })
    : { html: '', matchCount: 0, focusedRange: { start: 0, end: 0, isFocused: false }, totalBlocks: 0 };

  const draftNotes =
    activeItem && !activeItem.isWip
      ? bundle.notes.filter((n) => n.draftId === activeItem.id)
      : [];
  const openNoteCount = draftNotes.filter((n) => !n.resolved).length;

  const sceneIndexHtml =
    parsed && parsed.scenes.length > 0 && format === 'formatted'
      ? `<nav class="scr-scene-nav" aria-label="Scene index">
          ${parsed.scenes
            .map(
              (sc) => `
            <button type="button" class="scr-scene-jump" data-action="script-jump-scene" data-scene-id="${esc(sc.id)}" title="${esc(sc.heading)}">
              <span class="tabular">SC ${String(sc.number).padStart(2, '0')}</span>
              <span>${esc(sc.heading)}</span>
            </button>`
            )
            .join('')}
        </nav>`
      : '';

  const draftsListHtml = `
    <div class="scr-rail-section">
      <div class="scr-rail-head">
        <h3>Drafts</h3>
        <span class="muted tabular">${bundle.drafts.length} saved</span>
      </div>
      <div class="scr-draft-list" role="list">
        ${
          wipSource
            ? `<button
                type="button"
                class="scr-draft-item is-wip ${activeItem?.id === 'wip' ? 'is-active' : ''}"
                data-action="script-select-draft"
                data-draft-id="wip"
              >
                <div class="scr-draft-top">
                  <strong>Working edits (unsaved draft)</strong>
                  <span class="muted tabular">${wipSource.wordCount}w</span>
                </div>
                <div class="scr-draft-meta muted">
                  Edited by ${esc(wipSource.uploadedBy)} · ${esc(fmtRelativeTime(wipSource.createdAt, nowMs))}
                </div>
              </button>`
            : ''
        }
        ${
          bundle.drafts.length
            ? bundle.drafts
                .map((d) => {
                  const nCount = bundle.notes.filter((n) => n.draftId === d.id && !n.resolved).length;
                  const isActive = activeItem?.id === d.id;
                  return `
                    <button
                      type="button"
                      class="scr-draft-item ${isActive ? 'is-active' : ''}"
                      data-action="script-select-draft"
                      data-draft-id="${esc(d.id)}"
                    >
                      <div class="scr-draft-top">
                        <strong>Draft ${d.version}</strong>
                        <span class="muted tabular">${d.wordCount}w${nCount ? ` · ${nCount} note${nCount === 1 ? '' : 's'}` : ''}</span>
                      </div>
                      <div class="scr-draft-meta muted">
                        By ${esc(d.uploadedBy)} · ${esc(fmtRelativeTime(d.createdAt, nowMs))}
                      </div>
                      ${d.changeNote ? `<div class="scr-draft-note">${esc(d.changeNote)}</div>` : ''}
                    </button>`;
                })
                .join('')
            : `<p class="muted">No published drafts yet.</p>`
        }
      </div>
    </div>`;

  const sceneSelectOptions = [
    '<option value="">General note (whole script)</option>',
    ...(parsed?.scenes || []).map(
      (sc) => `<option value="SC ${String(sc.number).padStart(2, '0')} · ${esc(sc.heading.slice(0, 42))}">SC ${String(sc.number).padStart(2, '0')} · ${esc(sc.heading.slice(0, 42))}</option>`
    ),
  ].join('');

  const notesSectionHtml = activeItem && !activeItem.isWip
    ? `<div class="scr-rail-section scr-notes-section">
        <div class="scr-rail-head">
          <h3>Review Notes</h3>
          <span class="muted tabular">${openNoteCount} open</span>
        </div>
        <div class="scr-notes-list">
          ${
            draftNotes.length
              ? draftNotes
                  .map(
                    (n) => `
                  <article class="scr-note-card ${n.resolved ? 'is-resolved' : ''}">
                    <div class="scr-note-top">
                      <span><strong>${esc(n.author)}</strong> · <span class="muted tabular">${esc(fmtRelativeTime(n.createdAt, nowMs))}</span></span>
                      ${
                        readonly
                          ? ''
                          : `<div class="scr-note-actions">
                              <button
                                type="button"
                                class="btn-link"
                                data-action="toggle-script-note"
                                data-project-id="${esc(project.id)}"
                                data-note-id="${esc(n.id)}"
                                data-resolved="${n.resolved ? '0' : '1'}"
                              >${n.resolved ? 'Reopen' : 'Resolve'}</button>
                              <button
                                type="button"
                                class="tl-del"
                                data-action="delete-script-note"
                                data-project-id="${esc(project.id)}"
                                data-note-id="${esc(n.id)}"
                                aria-label="Delete note by ${esc(n.author)}"
                              >×</button>
                            </div>`
                      }
                    </div>
                    ${n.sceneRef ? `<div class="scr-note-ref">${esc(n.sceneRef)}</div>` : ''}
                    <p class="scr-note-body">${esc(n.body)}</p>
                    ${n.resolved && n.resolvedBy ? `<div class="scr-note-done muted">Resolved by ${esc(n.resolvedBy)}</div>` : ''}
                  </article>`
                  )
                  .join('')
              : `<p class="muted">No review notes on Draft ${activeItem.version} yet.</p>`
          }
        </div>
        ${
          readonly
            ? ''
            : `<form class="scr-note-form" id="script-note-form" data-project-id="${esc(project.id)}" data-draft-id="${esc(activeItem.id)}">
                <label class="sr-only" for="script-note-scene">Scene reference</label>
                <select id="script-note-scene" name="sceneRef">${sceneSelectOptions}</select>
                <label class="sr-only" for="script-note-body">Review note</label>
                <textarea id="script-note-body" name="body" rows="2" maxlength="500" placeholder="Add a review note for Draft ${activeItem.version}..." required></textarea>
                <button type="submit" class="btn-go-sm">Post note</button>
              </form>`
        }
      </div>`
    : `<div class="scr-rail-section">
        <div class="scr-rail-head"><h3>Review Notes</h3></div>
        <p class="muted">Publish this working copy as a draft to attach persistent review notes.</p>
      </div>`;

  return `
    <div class="modal-backdrop script-backdrop" role="dialog" aria-modal="true" aria-labelledby="script-reader-title">
      <div class="panel script-modal-shell script-reader-shell">
        <header class="scr-head">
          <div class="scr-head-left">
            <div class="scr-kicker">
              <span>Project ${String(project.no).padStart(2, '0')} · ${esc(project.title)}</span>
              ${
                activeItem
                  ? `<span aria-hidden="true">·</span>
                     <span>${activeItem.isWip ? 'Working edits' : `Draft ${activeItem.version}`} by ${esc(activeItem.uploadedBy)} · ${esc(fmtRelativeTime(activeItem.createdAt, nowMs))} · ${activeItem.wordCount.toLocaleString()} words (${esc(estimateRuntimeLabel(activeItem.wordCount))})</span>`
                  : ''
              }
            </div>
            <h2 id="script-reader-title">
              ${activeItem ? (activeItem.isWip ? 'Working Script Preview' : `Script — Draft ${activeItem.version}`) : 'Script Reader'}
            </h2>
            ${activeItem?.changeNote ? `<p class="muted scr-head-note">"${esc(activeItem.changeNote)}"</p>` : ''}
          </div>
          <div class="scr-head-actions">
            ${
              activeItem
                ? `<div class="seg-tabs scr-mini-seg" role="group" aria-label="Script view format">
                    <button type="button" class="${format === 'formatted' ? 'on' : ''}" data-action="script-reader-format" data-format="formatted">Formatted</button>
                    <button type="button" class="${format === 'raw' ? 'on' : ''}" data-action="script-reader-format" data-format="raw">Raw</button>
                  </div>
                  <div class="seg-tabs scr-mini-seg" role="group" aria-label="Script text size">
                    <button type="button" class="${size === 's' ? 'on' : ''}" data-action="script-reader-size" data-size="s" aria-label="Small script text">S</button>
                    <button type="button" class="${size === 'm' ? 'on' : ''}" data-action="script-reader-size" data-size="m" aria-label="Medium script text">M</button>
                    <button type="button" class="${size === 'l' ? 'on' : ''}" data-action="script-reader-size" data-size="l" aria-label="Large script text">L</button>
                  </div>
                  <button type="button" class="btn-ghost-sm" data-action="script-copy">Copy</button>
                  <button type="button" class="btn-ghost-sm" data-action="script-copy-link" data-project-id="${esc(project.id)}">Share Link</button>
                  <button type="button" class="btn-ghost-sm" data-action="script-download">Download .txt</button>`
                : ''
            }
            ${
              readonly
                ? ''
                : `<button type="button" class="btn-go-sm" data-action="open-script-studio" data-project-id="${esc(project.id)}" data-tab="write">Write / New Draft</button>`
            }
            <button type="button" class="btn-ghost-sm" data-action="close-script-modal" aria-label="Close Script Reader">Close</button>
          </div>
        </header>

        <div class="scr-mobile-tabs" role="tablist" aria-label="Reader pane">
          <button type="button" role="tab" aria-selected="${mobilePane === 'script'}" class="${mobilePane === 'script' ? 'on' : ''}" data-action="script-mobile-pane" data-pane="script">Script</button>
          <button type="button" role="tab" aria-selected="${mobilePane === 'rail'}" class="${mobilePane === 'rail' ? 'on' : ''}" data-action="script-mobile-pane" data-pane="rail">Drafts &amp; Notes (${bundle.drafts.length}/${openNoteCount})</button>
        </div>

        <div class="scr-reader-body pane-${esc(mobilePane)}">
          <div class="scr-reader-main">
            ${
              modal.loading && !activeItem
                ? `<div class="scr-sheet-empty muted">Loading script drafts…</div>`
                : !activeItem
                  ? `<div class="scr-sheet-empty">
                      <h3>No script uploaded yet</h3>
                      <p class="muted">Open Script Studio to write live with auto-save or upload a .txt script file.</p>
                      ${
                        readonly
                          ? ''
                          : `<button type="button" class="btn-go" data-action="open-script-studio" data-project-id="${esc(project.id)}" data-tab="write">Open Script Studio</button>`
                      }
                    </div>`
                  : `<div class="scr-reader-subbar">
                      <div class="scr-search-wrap">
                        <label class="sr-only" for="script-reader-search">Search inside script</label>
                        <input
                          type="search"
                          id="script-reader-search"
                          value="${esc(query)}"
                          placeholder="Search dialogue, character, or scene…"
                          autocomplete="off"
                        />
                        <span class="muted tabular" id="script-search-count">${query.trim() ? `${rendered.matchCount} match${rendered.matchCount === 1 ? '' : 'es'}` : ''}</span>
                      </div>
                      ${sceneIndexHtml}
                    </div>
                    <div class="scr-mark-bar ${hasMark ? 'has-mark' : ''}" data-testid="script-mark-bar">
                      ${
                        hasMark
                          ? `<div class="scr-mark-info">
                              <span class="scr-mark-pill">📌 ${esc(mark.markedBy)} IS ON</span>
                              <strong>${esc(mark.sceneLabel || `Part ${mark.blockIndex + 1}`)}</strong>
                              ${mark.excerpt ? `<span class="muted scr-mark-excerpt">"${esc(mark.excerpt)}"</span>` : ''}
                              <span class="muted tabular">· ${esc(fmtRelativeTime(mark.updatedAt, nowMs))}</span>
                            </div>
                            <div class="scr-mark-actions">
                              <button type="button" class="${focusMarked ? 'btn-go-sm' : 'btn-ghost-sm'}" data-action="script-toggle-focus">
                                ${focusMarked ? 'Show Full Script' : 'Only Marked Part'}
                              </button>
                              ${
                                !readonly
                                  ? `<button type="button" class="btn-ghost-sm" data-action="script-mark-step" data-delta="-1" title="Move mark to previous part">← Prev</button>
                                     <button type="button" class="btn-ghost-sm" data-action="script-mark-step" data-delta="1" title="Move mark to next part">Next →</button>
                                     <button type="button" class="btn-link" data-action="script-clear-mark">Clear</button>`
                                  : ''
                              }
                            </div>`
                          : `<div class="scr-mark-info">
                              <span class="muted">📌 Storyboard Mark: ${
                                readonly
                                  ? 'No live mark set yet.'
                                  : 'Click <strong>Mark here</strong> on any part below so everyone sees only that section live.'
                              }</span>
                            </div>`
                      }
                    </div>
                    <div class="scr-sheet size-${esc(size)}" id="script-reader-sheet" tabindex="0">
                      ${rendered.html}
                    </div>`
            }
          </div>

          <aside class="scr-reader-rail" aria-label="Draft history and review notes">
            ${draftsListHtml}
            ${notesSectionHtml}
          </aside>
        </div>

        ${renderReaderApprovalFooter(sector)}
      </div>
    </div>`;
}

export function renderScriptModal() {
  const modal = store.scriptModal;
  if (!modal) return '';
  const project = findProject(modal.projectId);
  if (!project) return '';
  const sector = (project.sectors || []).find((s) => s.k === 'script') || null;
  if (modal.mode === 'studio') {
    return renderScriptStudioModal(project, sector, modal);
  }
  return renderScriptReaderModal(project, sector, modal);
}
