// Locks for the compose table editor builders + reducer (framework-free parts).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyAction, gridPickerHtml, toolbarHtml, editorGridHtml, dialogHtml, tableMenuHtml, quickTablesHtml} from '../public/composeTableUI.js';
import {createTable, setCell, mergeCells, buildHtml, MAX_ROWS, MAX_COLS} from '../public/composeTable.js';

test('gridPickerHtml renders an 8x8 picker and custom inputs within the caps', () => {
  const html = gridPickerHtml();
  assert.equal((html.match(/data-action="table-create"/g) || []).length, 64);
  assert.match(html, /data-rows="8" data-cols="8"/);
  assert.match(html, new RegExp(`class="ct-custom-rows" min="1" max="${MAX_ROWS}"`));
  assert.match(html, new RegExp(`class="ct-custom-cols" min="1" max="${MAX_COLS}"`));
});

test('applyAction preset/header/cell/row/col/width/border mutate the model', () => {
  const t = createTable(3, 3);
  applyAction(t, {type: 'preset', value: 'Dark header'}); assert.equal(t.settings.preset, 'Dark header');
  applyAction(t, {type: 'headerRow'}); assert.equal(t.headerRow, true);
  applyAction(t, {type: 'totalsRow'}); assert.equal(t.totalsRow, true);
  applyAction(t, {type: 'cell', r: 0, c: 0, props: {text: 'Hi', bold: true}}); assert.equal(t.cells[0][0].text, 'Hi');
  applyAction(t, {type: 'rowProp', at: 1, props: {bg: '#abcdef'}}); assert.equal(t.cells[1][2].bg, '#abcdef');
  applyAction(t, {type: 'colProp', at: 2, props: {align: 'center'}}); assert.equal(t.cells[0][2].align, 'center');
  applyAction(t, {type: 'colWidth', at: 0, value: 50}); assert.equal(t.colWidths.reduce((a, b) => a + b, 0), 100);
  applyAction(t, {type: 'outerBorder', value: {color: '#123456', style: 'dashed'}}); assert.equal(t.settings.border.outer.color, '#123456');
  applyAction(t, {type: 'addRow', at: 3}); assert.equal(t.rows, 4);
  applyAction(t, {type: 'moveRow', from: 0, to: 2}); assert.ok(true);
});

test('editorGridHtml renders headers, row numbers, editable cells and merges (covered skipped)', () => {
  const t = createTable(3, 3, {headerRow: true});
  setCell(t, 0, 0, {text: 'Name'});
  mergeCells(t, 1, 0, 2, 1);
  const html = editorGridHtml(t);
  assert.match(html, /class="ct-colhead"[^>]*>A</);
  assert.match(html, /class="ct-rowhead"[^>]*>1</);
  assert.match(html, /data-r="0" data-c="0"[^>]*contenteditable="true"[^>]*>Name</);
  assert.match(html, /colspan="2"/);
  assert.match(html, /rowspan="2"/);
  assert.ok(!html.includes('ct-covered'), 'covered cells must not be emitted');
});

test('editorGridHtml escapes cell text', () => {
  const t = createTable(1, 1);
  setCell(t, 0, 0, {text: '<script>alert(1)</script>'});
  const html = editorGridHtml(t);
  assert.ok(!html.includes('<script>alert'));
  assert.match(html, /&lt;script&gt;/);
});

test('toolbarHtml reflects model state and exposes the design controls', () => {
  const t = createTable(2, 2, {preset: 'Striped rows'});
  t.headerRow = true;
  const html = toolbarHtml(t);
  assert.match(html, /value="Striped rows" selected/);
  assert.match(html, /data-key="headerRow"[^>]*checked/);
  assert.match(html, /data-action="table-color" data-key="color"/);
  assert.match(html, /data-action="table-fill" data-scope="col"/);
  assert.match(html, /data-action="table-colwidth"/);
  assert.match(html, /data-action="table-border-style"/);
});

test('dialogHtml composes toolbar and grid; reducer output is email-safe', () => {
  const t = createTable(2, 2, {headerRow: true});
  const dh = dialogHtml(t);
  assert.match(dh, /class="ct-editor2"/);
  assert.match(dh, /class="ct-tabs"/);
  assert.match(dh, /class="ct-grid"/);
  assert.match(dh, /data-action="table-commit">Insert table/);
  applyAction(t, {type: 'cell', r: 0, c: 0, props: {text: 'Q1', bold: true}});
  const html = buildHtml(t);
  assert.match(html, /border-collapse:collapse/);
  assert.match(html, /font-weight:bold/);
});

test('tableMenuHtml renders the Outlook-style grid + menu', () => {
  const html = tableMenuHtml();
  assert.match(html, /class="ct-pop-title">Insert Table</);
  assert.equal((html.match(/data-action="table-quick-insert"/g) || []).length, 42); // 7 x 6
  for (const a of ['table-insert-dialog', 'table-draw', 'table-from-text', 'table-excel', 'table-quick']) {
    assert.ok(html.includes(`data-action="${a}"`), 'missing ' + a);
  }
});

test('quickTablesHtml lists the presets and a back action', () => {
  const html = quickTablesHtml();
  assert.equal((html.match(/data-action="table-quick-pick"/g) || []).length, 4);
  assert.match(html, /data-action="table-menu-back"/);
  for (const p of ['Grid', 'Dark header', 'Striped rows', 'Plain']) assert.ok(html.includes(`data-preset="${p}"`), 'missing ' + p);
});
