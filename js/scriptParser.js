/**
 * Pure Screenplay & Script Auto-Formatter + Validation
 * Zero DOM dependencies — unit-tested directly with node:test.
 */

export const MAX_SCRIPT_CHARS = 150_000;
export const MAX_SCRIPT_BYTES = 150 * 1024;
export const ALLOWED_SCRIPT_EXTS = ['.txt', '.md', '.fountain', '.script'];

const CUE_PREFIX_RE = /^(?:SFX|MUSIC|BGM|CAM|CAMERA|VFX|FX|SOUND|AUDIO|TITLE|SUPER|CHYRON|TRANSITION|CUT TO|SMASH CUT TO|DISSOLVE TO|FADE IN|FADE OUT|FADE TO)\b/i;
const SCENE_HEADING_RE = /^(?:(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\.|EXT\.|I\/E\.|EST\.)\s*.+|(?:SCENE|ACT|EPISODE|CHAPTER|SEQUENCE)\s+[A-Z0-9IVX]+(?:[\s:—–-].*)?)$/i;
const MD_HEADING_RE = /^#{1,3}\s+(.+)$/;
const INLINE_SPEAKER_RE = /^([A-Za-z][A-Za-z0-9 .'\-]{0,28})(?:\s*(\([^)]{1,36}\)))?:\s+(.+)$/;
const STANDALONE_CUE_RE = /^[A-Z][A-Z0-9 .'\-]{1,28}(?:\s*\([A-Z0-9 .'\-]{1,20}\))?$/;
const RESERVED_SPEAKER_WORDS = new Set([
  'SFX', 'MUSIC', 'BGM', 'CAM', 'CAMERA', 'VFX', 'FX', 'SOUND', 'AUDIO',
  'NOTE', 'NOTES', 'SCENE', 'ACT', 'EPISODE', 'CHAPTER', 'SEQUENCE',
  'INT', 'EXT', 'CUT TO', 'SMASH CUT TO', 'DISSOLVE TO', 'FADE IN', 'FADE OUT', 'FADE TO',
  'TITLE', 'SUPER', 'CHYRON', 'TRANSITION', 'END', 'THE END',
]);

export function defaultEscapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function countWords(text) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

export function estimateRuntimeLabel(wordCount) {
  const words = Math.max(0, Number(wordCount) || 0);
  if (words === 0) return '0m';
  const totalSec = Math.max(10, Math.round((words / 140) * 60));
  if (totalSec < 60) return '<1m';
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.round((totalSec % 60) / 10) * 10;
  if (remSec >= 60) return `~${mins + 1}m`;
  return remSec > 0 ? `~${mins}m ${remSec}s` : `~${mins}m`;
}

export function validateScriptContent(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) {
    return { ok: false, error: 'Script text cannot be empty.' };
  }
  if (raw.length > MAX_SCRIPT_CHARS) {
    return {
      ok: false,
      error: `Script exceeds the ${MAX_SCRIPT_CHARS.toLocaleString()} character limit.`,
    };
  }
  return { ok: true };
}

export function validateScriptFile(file) {
  if (!file) return { ok: false, error: 'No file selected.' };
  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  const hasAllowedExt = ALLOWED_SCRIPT_EXTS.some((ext) => name.endsWith(ext));
  const isTextMime = type.startsWith('text/') || type === '';
  if (!hasAllowedExt && !type.startsWith('text/')) {
    return {
      ok: false,
      error: 'Please upload a plain text script (.txt, .md, .fountain, or .script).',
    };
  }
  if (!hasAllowedExt && !isTextMime) {
    return {
      ok: false,
      error: 'Unsupported file type. Use .txt, .md, .fountain, or .script.',
    };
  }
  if (typeof file.size === 'number' && file.size > MAX_SCRIPT_BYTES) {
    return {
      ok: false,
      error: 'File is larger than 150 KB. Please trim or split the script.',
    };
  }
  return { ok: true };
}

function isBracketCue(trimmed) {
  return trimmed.startsWith('[') && trimmed.endsWith(']') && trimmed.length >= 3;
}

function isTechnicalCue(trimmed) {
  if (isBracketCue(trimmed)) return true;
  if (CUE_PREFIX_RE.test(trimmed)) {
    // Must either end with colon, contain colon, or be short all-caps transition like "FADE OUT."
    if (trimmed.includes(':')) return true;
    if (trimmed === trimmed.toUpperCase() && trimmed.length <= 40) return true;
  }
  return false;
}

function matchSceneHeading(trimmed) {
  const md = trimmed.match(MD_HEADING_RE);
  if (md) return md[1].trim();
  if (SCENE_HEADING_RE.test(trimmed)) return trimmed;
  return null;
}

function matchInlineSpeaker(trimmed) {
  const m = trimmed.match(INLINE_SPEAKER_RE);
  if (!m) return null;
  const rawName = m[1].trim();
  const upperName = rawName.toUpperCase();
  if (RESERVED_SPEAKER_WORDS.has(upperName)) return null;
  // Avoid false positives on long prose sentences containing a colon
  if (rawName.split(/\s+/).length > 4) return null;
  let parenthetical = m[2] ? m[2].trim() : null;
  let speech = m[3].trim();
  if (!parenthetical) {
    const leadParen = speech.match(/^(\([^)]{1,40}\))\s+(.+)$/);
    if (leadParen) {
      parenthetical = leadParen[1].trim();
      speech = leadParen[2].trim();
    }
  }
  return {
    speaker: rawName.toUpperCase(),
    parenthetical,
    firstLine: speech,
  };
}

function isStandaloneCharacterCue(trimmed, nextTrimmed) {
  if (!nextTrimmed) return false;
  if (!STANDALONE_CUE_RE.test(trimmed)) return false;
  if (/[.!?]$/.test(trimmed)) return false;
  if (trimmed.includes(':')) return false;
  const baseName = trimmed.replace(/\s*\([^)]+\)\s*$/, '').trim();
  if (RESERVED_SPEAKER_WORDS.has(baseName)) return false;
  if (matchSceneHeading(trimmed) || isTechnicalCue(trimmed)) return false;
  // Next line shouldn't itself be a scene heading or cue
  if (matchSceneHeading(nextTrimmed) || isTechnicalCue(nextTrimmed)) return false;
  return true;
}

function isParentheticalLine(trimmed) {
  return trimmed.startsWith('(') && trimmed.endsWith(')') && trimmed.length >= 3 && trimmed.length <= 80;
}

export function parseScriptBlocks(text) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks = [];
  const scenes = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Scene heading
    const sceneHeading = matchSceneHeading(trimmed);
    if (sceneHeading) {
      const number = scenes.length + 1;
      const id = `scene-${number}`;
      scenes.push({ id, number, heading: sceneHeading });
      blocks.push({ type: 'scene', id, number, text: sceneHeading });
      i += 1;
      continue;
    }

    // 2. Technical cue ([SFX: ...], [CAM: ...], CUT TO:, FADE IN:)
    if (isTechnicalCue(trimmed)) {
      blocks.push({ type: 'cue', text: trimmed });
      i += 1;
      continue;
    }

    // 3. Inline dialogue ("CHARACTER: dialogue line")
    const inline = matchInlineSpeaker(trimmed);
    if (inline) {
      const dialogueLines = [inline.firstLine];
      let parenthetical = inline.parenthetical;
      i += 1;
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) break;
        if (matchSceneHeading(next) || isTechnicalCue(next) || matchInlineSpeaker(next)) break;
        const afterNext = i + 1 < lines.length ? lines[i + 1].trim() : '';
        if (isStandaloneCharacterCue(next, afterNext)) break;
        if (isParentheticalLine(next) && !parenthetical && dialogueLines.length === 0) {
          parenthetical = next;
        } else {
          dialogueLines.push(next);
        }
        i += 1;
      }
      blocks.push({
        type: 'dialogue',
        speaker: inline.speaker,
        parenthetical,
        lines: dialogueLines,
      });
      continue;
    }

    // 4. Standalone screenplay character cue (UPPERCASE line followed by dialogue)
    const nextTrimmed = i + 1 < lines.length ? lines[i + 1].trim() : '';
    if (isStandaloneCharacterCue(trimmed, nextTrimmed)) {
      const speaker = trimmed;
      let parenthetical = null;
      const dialogueLines = [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (!cur) break;
        if (matchSceneHeading(cur) || isTechnicalCue(cur) || matchInlineSpeaker(cur)) break;
        const peek = i + 1 < lines.length ? lines[i + 1].trim() : '';
        if (dialogueLines.length > 0 && isStandaloneCharacterCue(cur, peek)) break;
        if (isParentheticalLine(cur) && !parenthetical && dialogueLines.length === 0) {
          parenthetical = cur;
        } else {
          dialogueLines.push(cur);
        }
        i += 1;
      }
      if (dialogueLines.length > 0 || parenthetical) {
        blocks.push({
          type: 'dialogue',
          speaker,
          parenthetical,
          lines: dialogueLines,
        });
      } else {
        blocks.push({ type: 'action', lines: [speaker] });
      }
      continue;
    }

    // 5. Standalone parenthetical beat
    if (isParentheticalLine(trimmed)) {
      blocks.push({ type: 'parenthetical', text: trimmed });
      i += 1;
      continue;
    }

    // 6. Action / narrative paragraph
    const actionLines = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (!next) break;
      const peek = i + 1 < lines.length ? lines[i + 1].trim() : '';
      if (
        matchSceneHeading(next) ||
        isTechnicalCue(next) ||
        matchInlineSpeaker(next) ||
        isStandaloneCharacterCue(next, peek) ||
        isParentheticalLine(next)
      ) {
        break;
      }
      actionLines.push(next);
      i += 1;
    }
    blocks.push({ type: 'action', lines: actionLines });
  }

  const wordCount = countWords(normalized);
  return {
    blocks,
    scenes,
    wordCount,
    lineCount: normalized ? lines.length : 0,
    runtimeLabel: estimateRuntimeLabel(wordCount),
  };
}

export function highlightEscapedText(raw, query = '', escFn = defaultEscapeHtml) {
  const str = String(raw ?? '');
  const q = String(query || '').trim();
  if (!q) {
    return { html: escFn(str), count: 0 };
  }
  const escapedRegex = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escapedRegex, 'gi');
  let out = '';
  let lastIdx = 0;
  let count = 0;
  let match;
  while ((match = re.exec(str)) !== null) {
    if (match.index > lastIdx) {
      out += escFn(str.slice(lastIdx, match.index));
    }
    out += `<mark class="scr-hit">${escFn(match[0])}</mark>`;
    count += 1;
    lastIdx = match.index + match[0].length;
    if (match[0].length === 0) break;
  }
  if (lastIdx < str.length) {
    out += escFn(str.slice(lastIdx));
  }
  return { html: out, count };
}

export function getFocusedBlockRange(blocks = [], markIndex = null) {
  const total = blocks.length;
  if (total === 0 || markIndex === null || markIndex === undefined) {
    return { start: 0, end: total, isFocused: false };
  }
  const idx = Math.max(0, Math.min(total - 1, Math.floor(Number(markIndex) || 0)));
  const hasScenes = blocks.some((b) => b.type === 'scene');
  if (hasScenes) {
    let start = 0;
    for (let i = idx; i >= 0; i--) {
      if (blocks[i].type === 'scene') {
        start = i;
        break;
      }
    }
    let end = total;
    for (let i = idx + 1; i < total; i++) {
      if (blocks[i].type === 'scene') {
        end = i;
        break;
      }
    }
    return { start, end, isFocused: start > 0 || end < total };
  }
  const start = Math.max(0, idx - 2);
  const end = Math.min(total, idx + 5);
  return { start, end, isFocused: start > 0 || end < total };
}

export function getScriptMarkContext(parsed, blockIndex = 0) {
  const blocks = parsed?.blocks || [];
  if (blocks.length === 0) {
    return { blockIndex: 0, sceneLabel: '', excerpt: '' };
  }
  const idx = Math.max(0, Math.min(blocks.length - 1, Math.floor(Number(blockIndex) || 0)));
  let sceneBlock = null;
  for (let i = idx; i >= 0; i--) {
    if (blocks[i].type === 'scene') {
      sceneBlock = blocks[i];
      break;
    }
  }
  const sceneLabel = sceneBlock
    ? `SC ${String(sceneBlock.number).padStart(2, '0')} · ${sceneBlock.text}`
    : `Part ${idx + 1} of ${blocks.length}`;
  const b = blocks[idx];
  let rawText = '';
  if (b.type === 'dialogue') {
    rawText = `${b.speaker}: ${(b.lines || []).join(' ')}`;
  } else if (b.lines) {
    rawText = b.lines.join(' ');
  } else {
    rawText = b.text || '';
  }
  const excerpt = rawText.trim().replace(/\s+/g, ' ').slice(0, 120);
  return { blockIndex: idx, sceneLabel: sceneLabel.slice(0, 120), excerpt };
}

export function renderFormattedScriptHtml(
  parsed,
  {
    query = '',
    escFn = defaultEscapeHtml,
    markIndex = null,
    markedBy = 'D',
    focusMarked = false,
    canMark = false,
  } = {}
) {
  const blocks = parsed?.blocks || [];
  let matchCount = 0;
  const hi = (txt) => {
    const res = highlightEscapedText(txt, query, escFn);
    matchCount += res.count;
    return res.html;
  };

  if (blocks.length === 0) {
    return {
      html: '<p class="scr-empty-sheet">No script text yet.</p>',
      matchCount: 0,
      focusedRange: { start: 0, end: 0, isFocused: false },
      totalBlocks: 0,
    };
  }

  const validMark =
    markIndex !== null && markIndex !== undefined && Number.isFinite(Number(markIndex))
      ? Math.max(0, Math.min(blocks.length - 1, Math.floor(Number(markIndex))))
      : null;
  const range = focusMarked && validMark !== null
    ? getFocusedBlockRange(blocks, validMark)
    : { start: 0, end: blocks.length, isFocused: false };

  const parts = [];
  for (let idx = range.start; idx < range.end; idx++) {
    const b = blocks[idx];
    const isMarked = validMark === idx;
    let inner = '';
    switch (b.type) {
      case 'scene':
        inner = `
          <div class="scr-scene" id="${escFn(b.id)}" data-scene-num="${b.number}">
            <span class="scr-scene-num">SC ${String(b.number).padStart(2, '0')}</span>
            <h4 class="scr-scene-title">${hi(b.text)}</h4>
          </div>`;
        break;
      case 'cue':
        inner = `<div class="scr-cue">${hi(b.text)}</div>`;
        break;
      case 'dialogue':
        inner = `
          <div class="scr-dialogue">
            <div class="scr-speaker">${hi(b.speaker)}</div>
            ${b.parenthetical ? `<div class="scr-paren">${hi(b.parenthetical)}</div>` : ''}
            <div class="scr-speech">${b.lines.map((l) => `<p>${hi(l)}</p>`).join('')}</div>
          </div>`;
        break;
      case 'parenthetical':
        inner = `<p class="scr-paren scr-paren-solo">${hi(b.text)}</p>`;
        break;
      case 'action':
      default:
        inner = `<p class="scr-action">${b.lines.map((l) => hi(l)).join('<br>')}</p>`;
        break;
    }

    const markUi = isMarked
      ? `<span class="scr-mark-badge" data-testid="active-script-mark">📌 ${escFn(markedBy || 'D')} is here</span>`
      : canMark
        ? `<button type="button" class="scr-mark-btn" data-action="script-set-mark" data-block-index="${idx}" title="Leave storyboard mark here">Mark here</button>`
        : '';

    parts.push(
      `<div class="scr-block ${isMarked ? 'is-marked-block' : ''}" data-block-index="${idx}"${isMarked ? ' id="script-active-mark"' : ''}>
        <div class="scr-block-body">${inner}</div>
        ${markUi ? `<div class="scr-block-rail">${markUi}</div>` : ''}
      </div>`
    );
  }

  return {
    html: parts.join('\n'),
    matchCount,
    focusedRange: range,
    totalBlocks: blocks.length,
  };
}

export function renderRawScriptHtml(rawText, { query = '', escFn = defaultEscapeHtml } = {}) {
  const res = highlightEscapedText(String(rawText ?? ''), query, escFn);
  return {
    html: `<pre class="scr-raw-pre">${res.html}</pre>`,
    matchCount: res.count,
  };
}
