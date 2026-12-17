import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countWords,
  estimateRuntimeLabel,
  getFocusedBlockRange,
  getScriptMarkContext,
  highlightEscapedText,
  MAX_SCRIPT_CHARS,
  parseScriptBlocks,
  renderFormattedScriptHtml,
  validateScriptContent,
  validateScriptFile,
} from './scriptParser.js';

test('countWords and estimateRuntimeLabel compute expected metrics', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   hello   world\nnew line '), 4);
  assert.equal(estimateRuntimeLabel(0), '0m');
  assert.equal(estimateRuntimeLabel(40), '<1m');
  assert.equal(estimateRuntimeLabel(140), '~1m');
  assert.equal(estimateRuntimeLabel(210), '~1m 30s');
});

test('parseScriptBlocks identifies scenes, cues, inline dialogue, screenplay cues, and action', () => {
  const sample = `
SCENE 1 — ROOFTOP AT DUSK
Rain hammers the neon skylight.

[SFX: Distant thunder rumbles]

KAI (whispering): Did you bring the drive?
We only get one shot tonight.

MIRA
(checking her watch)
Relax. The guard changes in ten seconds.

INT. LAB CORRIDOR - NIGHT
(Silence falls over the hallway)
FADE OUT.
`.trim();

  const parsed = parseScriptBlocks(sample);
  assert.equal(parsed.scenes.length, 2);
  assert.equal(parsed.scenes[0].id, 'scene-1');
  assert.equal(parsed.scenes[0].heading, 'SCENE 1 — ROOFTOP AT DUSK');
  assert.equal(parsed.scenes[1].heading, 'INT. LAB CORRIDOR - NIGHT');

  const types = parsed.blocks.map((b) => b.type);
  assert.deepEqual(types, [
    'scene',
    'action',
    'cue',
    'dialogue',
    'dialogue',
    'scene',
    'parenthetical',
    'cue',
  ]);

  assert.equal(parsed.blocks[3].speaker, 'KAI');
  assert.equal(parsed.blocks[3].parenthetical, '(whispering)');
  assert.deepEqual(parsed.blocks[3].lines, [
    'Did you bring the drive?',
    'We only get one shot tonight.',
  ]);

  assert.equal(parsed.blocks[4].speaker, 'MIRA');
  assert.equal(parsed.blocks[4].parenthetical, '(checking her watch)');
  assert.deepEqual(parsed.blocks[4].lines, ['Relax. The guard changes in ten seconds.']);
});

test('parseScriptBlocks handles markdown headings as scene headers', () => {
  const parsed = parseScriptBlocks('## Act I: Opening\n\nA paper crane drifts across the frame.');
  assert.equal(parsed.scenes.length, 1);
  assert.equal(parsed.scenes[0].heading, 'Act I: Opening');
  assert.equal(parsed.blocks[1].type, 'action');
});

test('highlightEscapedText safely escapes HTML and avoids corrupting HTML entities', () => {
  const { html, count } = highlightEscapedText('Tom & Jerry <script>alert(1)</script> amp', 'amp');
  assert.equal(count, 1);
  assert.ok(html.includes('&amp; Jerry'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<mark class="scr-hit">amp</mark>'));
  assert.ok(!html.includes('<script>'));
});

test('renderFormattedScriptHtml renders scene anchors and counts search hits', () => {
  const parsed = parseScriptBlocks('SCENE 1 — STUDIO\nNOVA: Ready the camera.\n[CAM: Push in on NOVA]');
  const { html, matchCount } = renderFormattedScriptHtml(parsed, { query: 'nova' });
  assert.equal(matchCount, 2);
  assert.ok(html.includes('id="scene-1"'));
  assert.ok(html.includes('class="scr-dialogue"'));
  assert.ok(html.includes('class="scr-cue"'));
});

test('validateScriptContent and validateScriptFile enforce limits and types', () => {
  assert.equal(validateScriptContent('   ').ok, false);
  assert.equal(validateScriptContent('Hello scene').ok, true);
  assert.equal(validateScriptContent('a'.repeat(MAX_SCRIPT_CHARS + 1)).ok, false);

  assert.equal(validateScriptFile({ name: 'ep1.txt', type: 'text/plain', size: 1024 }).ok, true);
  assert.equal(validateScriptFile({ name: 'ep1.fountain', type: '', size: 4096 }).ok, true);
  assert.equal(validateScriptFile({ name: 'video.mp4', type: 'video/mp4', size: 1024 }).ok, false);
  assert.equal(validateScriptFile({ name: 'huge.txt', type: 'text/plain', size: 200 * 1024 }).ok, false);
});

test('getFocusedBlockRange and renderFormattedScriptHtml focus only on marked scene', () => {
  const script = [
    'SCENE 1 — LAB',
    'NOVA: Scene one line.',
    'SCENE 2 — ROOFTOP',
    'KAI: Scene two line.',
    'SCENE 3 — STREET',
    'NOVA: Scene three line.',
  ].join('\n');
  const parsed = parseScriptBlocks(script);
  const range = getFocusedBlockRange(parsed.blocks, 3);
  assert.deepEqual(range, { start: 2, end: 4, isFocused: true });

  const ctx = getScriptMarkContext(parsed, 3);
  assert.equal(ctx.sceneLabel, 'SC 02 · SCENE 2 — ROOFTOP');
  assert.ok(ctx.excerpt.includes('KAI: Scene two line.'));

  const rendered = renderFormattedScriptHtml(parsed, {
    markIndex: 3,
    markedBy: 'D',
    focusMarked: true,
    canMark: true,
  });
  assert.ok(rendered.html.includes('SCENE 2 — ROOFTOP'));
  assert.ok(rendered.html.includes('D is here'));
  assert.ok(!rendered.html.includes('Scene one line.'));
  assert.ok(!rendered.html.includes('Scene three line.'));
});
