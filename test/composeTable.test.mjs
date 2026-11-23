// Locks the configurable, email-safe table builder AND that its design survives the
// stored-body sanitizer (the bug that previously made the table "un-wireable").
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildTableFromConfig, createTable, buildHtml, setColWidth, setOuterBorder, PRESETS, SAFE_FONTS} from '../public/composeTable.js';
import {sanitizeHtml} from '../public/sanitize.js';

test('buildTableFromConfig emits an email-safe inline-styled table', () => {
  const html = buildTableFromConfig({rows: 2, cols: 3, headerRow: true, preset: 'Grid'});
  assert.match(html, /<table style="border-collapse:collapse;width:100%/);
  assert.match(html, /<th [^>]*style="[^"]*background-color:#f4f0e7/);
  assert.match(html, /border-top:1px solid #999999/);
  assert.match(html, /vertical-align:top/);
  assert.match(html, /<p><br><\/p>$/); // trailing line so the user keeps typing
});

test('the table design SURVIVES sanitizeHtml (the wiring fix)', () => {
  const raw = buildTableFromConfig({rows: 2, cols: 2, headerRow: true, preset: 'Dark header'});
  const clean = sanitizeHtml(raw);
  // These properties used to be stripped; they must now persist.
  assert.match(clean, /border-collapse:collapse/);
  assert.match(clean, /border-top:1px solid #444444/);
  assert.match(clean, /background-color:#333333/);
  assert.match(clean, /width:50%/);
  assert.match(clean, /vertical-align:top/);
  assert.match(clean, /padding:8px 10px/);
});

test('custom header labels, colours, border and font are applied', () => {
  const html = buildTableFromConfig({rows: 2, cols: 2, headerRow: true, headerText: 'Name, Role', headerBg: '#abcdef', headerColor: '#012345', borderColor: '#ff0000', borderStyle: 'dashed', fontFamily: 'Georgia'});
  assert.match(html, /<th[^>]*>Name<\/th>/);
  assert.match(html, /<th[^>]*>Role<\/th>/);
  assert.match(html, /background-color:#abcdef/);
  assert.match(html, /color:#012345/);
  assert.match(html, /border-top:1px dashed #ff0000/);
  assert.match(html, /font-family:Georgia,sans-serif/);
});

test('header labels are HTML-escaped (no injection)', () => {
  const html = buildTableFromConfig({rows: 1, cols: 2, headerText: '<img src=x onerror=alert(1)>,ok'});
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img/);
});

test('setColWidth renormalises to 100 and buildHtml applies widths', () => {
  const t = createTable(2, 4);
  setColWidth(t, 0, 55);
  assert.equal(t.colWidths.reduce((a, b) => a + b, 0), 100);
  assert.match(buildHtml(t), /width:55%/);
});

test('setOuterBorder partial update keeps other fields', () => {
  const t = createTable(2, 2);
  setOuterBorder(t, {color: '#123456'});
  assert.equal(t.settings.border.outer.color, '#123456');
  assert.equal(t.settings.border.outer.style, 'solid');
});

test('unknown preset/font fall back to safe defaults', () => {
  assert.ok(PRESETS.includes('Grid') && SAFE_FONTS.includes('Arial'));
  const html = buildTableFromConfig({preset: 'Bogus', fontFamily: 'Evil Font; url(x)'});
  assert.match(html, /font-family:Calibri,sans-serif/); // rejected, defaulted
});
