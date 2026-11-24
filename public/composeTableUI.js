// Thread compose table editor UI. Pure builders + reducer are framework-free and
// unit-tested; mountTableEditor / mountGridPicker wire the live dialog over .th-edit.
import {
  createTable, buildHtml, setCell, setRowProp, setColProp, setColWidth, setOuterBorder,
  addRow, removeRow, addCol, removeCol, moveRow, moveCol, mergeCells, splitCell, applyPreset,
  MAX_ROWS, MAX_COLS, PRESETS, SAFE_FONTS, ALIGNMENTS, BORDER_STYLES, escapeHtml,
} from './composeTable.js';

const e = escapeHtml;
const colName = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const opt = (list, value) => list.map((x) => `<option value="${e(x)}"${x === value ? ' selected' : ''}>${e(x)}</option>`).join('');

// ---------- grid picker (hover preview) ----------
export function gridPickerHtml() {
  const rows = [];
  for (let r = 1; r <= 8; r++) {
    const cells = [];
    for (let c = 1; c <= 8; c++) cells.push(`<button type="button" class="ct-pick" data-action="table-create" data-rows="${r}" data-cols="${c}" aria-label="${r} by ${c} table"><span></span></button>`);
    rows.push(`<div class="ct-pick-row">${cells.join('')}</div>`);
  }
  return `<div class="ct-picker">` +
    `<div class="ct-pick-grid">${rows.join('')}</div>` +
    `<output class="ct-pick-readout">Grid size</output>` +
    `<div class="ct-pick-custom"><span>Custom</span>` +
    `<label>Rows<input type="number" class="ct-custom-rows" min="1" max="${MAX_ROWS}" value="3" aria-label="Rows"></label>` +
    `<label>Cols<input type="number" class="ct-custom-cols" min="1" max="${MAX_COLS}" value="3" aria-label="Columns"></label>` +
    `<button type="button" class="btn" data-action="table-create-custom">Create</button></div>` +
  `</div>`;
}

// Hover highlight + readout only; the click is handled by the app's onClick (table-create).
export function mountGridPicker(host) {
  const readout = host.querySelector('.ct-pick-readout');
  const marks = (r, c) => {
    host.querySelectorAll('.ct-pick').forEach((b) => b.classList.toggle('on', Number(b.dataset.rows) <= r && Number(b.dataset.cols) <= c));
    if (readout) readout.textContent = `${r} × ${c}`;
  };
  host.addEventListener('mouseover', (ev) => { const b = ev.target.closest('.ct-pick'); if (b) marks(Number(b.dataset.rows), Number(b.dataset.cols)); });
  host.addEventListener('mouseleave', () => { host.querySelectorAll('.ct-pick.on').forEach((b) => b.classList.remove('on')); if (readout) readout.textContent = 'Grid size'; });
}

// ---------- Outlook-style "Insert Table" dropdown ----------
// 7×6 hover grid with a size readout, then the menu list, mirroring Outlook's ribbon.
export function tableMenuHtml() {
  const rows = [];
  for (let r = 1; r <= 6; r++) {
    const cells = [];
    for (let c = 1; c <= 7; c++) cells.push(`<button type="button" class="ct-mcell" data-action="table-quick-insert" data-rows="${r}" data-cols="${c}"><span></span></button>`);
    rows.push(`<div class="ct-mrow">${cells.join('')}</div>`);
  }
  const item = (action, label, icon) => `<button type="button" class="ct-mitem" data-action="${action}"><span class="ct-micon" aria-hidden="true">${icon}</span><span class="ct-mlabel">${e(label)}</span></button>`;
  return `<div class="ct-pop" role="menu">` +
    `<div class="ct-pop-title">Insert Table</div>` +
    `<div class="ct-pop-size">Select size</div>` +
    `<div class="ct-pop-grid">${rows.join('')}</div>` +
    `<div class="ct-pop-sep"></div>` +
    item('table-insert-dialog', 'Insert Table…', '▦') +
    item('table-draw', 'Draw Table', '✎') +
    item('table-from-text', 'Convert Text to Table…', '⇄') +
    item('table-excel', 'Excel Spreadsheet', '▤') +
    `<button type="button" class="ct-mitem" data-action="table-quick"><span class="ct-micon" aria-hidden="true">▦</span><span class="ct-mlabel">Quick Tables</span><span class="ct-mchev" aria-hidden="true">▸</span></button>` +
  `</div>`;
}

// Quick Tables submenu: preset-styled sample tables (Outlook's Quick Tables concept).
export function quickTablesHtml() {
  const q = (preset, label) => `<button type="button" class="ct-mitem" data-action="table-quick-pick" data-preset="${e(preset)}"><span class="ct-micon" aria-hidden="true">▦</span><span class="ct-mlabel">${e(label)}</span></button>`;
  return `<div class="ct-pop ct-pop-sub" role="menu">` +
    `<div class="ct-pop-title">Quick Tables</div>` +
    `<button type="button" class="ct-mitem" data-action="table-menu-back"><span class="ct-mlabel">← Back</span></button>` +
    `<div class="ct-pop-sep"></div>` +
    q('Grid', 'Grid') + q('Dark header', 'Dark header') + q('Striped rows', 'Striped rows') + q('Plain', 'Plain') +
  `</div>`;
}

// Hover highlight for the dropdown grid (Outlook shows "cols × rows" above the grid).
export function mountTableMenu(host) {
  const readout = host.querySelector('.ct-pop-size');
  const marks = (r, c) => {
    host.querySelectorAll('.ct-mcell').forEach((b) => b.classList.toggle('on', Number(b.dataset.rows) <= r && Number(b.dataset.cols) <= c));
    if (readout) readout.textContent = `${c} × ${r}`;
  };
  host.addEventListener('mouseover', (ev) => { const b = ev.target.closest('.ct-mcell'); if (b) marks(Number(b.dataset.rows), Number(b.dataset.cols)); });
  host.addEventListener('mouseleave', () => { host.querySelectorAll('.ct-mcell.on').forEach((b) => b.classList.remove('on')); if (readout) readout.textContent = 'Select size'; });
}

// ---------- reducer ----------
export function applyAction(t, a = {}) {
  switch (a.type) {
    case 'preset': t.settings = applyPreset(a.value); break;
    case 'headerRow': t.headerRow = !t.headerRow; break;
    case 'headerCol': t.headerCol = !t.headerCol; break;
    case 'totalsRow': t.totalsRow = !t.totalsRow; break;
    case 'addRow': addRow(t, a.at); break;
    case 'removeRow': removeRow(t, a.at); break;
    case 'addCol': addCol(t, a.at); break;
    case 'removeCol': removeCol(t, a.at); break;
    case 'moveRow': moveRow(t, a.from, a.to); break;
    case 'moveCol': moveCol(t, a.from, a.to); break;
    case 'merge': mergeCells(t, a.r1, a.c1, a.r2, a.c2); break;
    case 'split': splitCell(t, a.r, a.c); break;
    case 'cell': setCell(t, a.r, a.c, a.props); break;
    case 'rowProp': setRowProp(t, a.at, a.props); break;
    case 'colProp': setColProp(t, a.at, a.props); break;
    case 'colWidth': setColWidth(t, a.at, a.value); break;
    case 'outerBorder': setOuterBorder(t, a.value); break;
    case 'font': t.settings.font = { family: SAFE_FONTS.includes(a.value.family) ? a.value.family : t.settings.font.family, size: Math.min(20, Math.max(11, Number(a.value.size) || 14)) }; break;
    default: break;
  }
  return t;
}

// ---------- toolbar (grouped into labelled sections) ----------
export function toolbarHtml(t) {
  const s = t.settings;
  const toggle = (label, key, on) => `<label class="ct-check"><input type="checkbox" data-action="table-toggle" data-key="${key}"${on ? ' checked' : ''}><span>${e(label)}</span></label>`;
  const btn = (label, action, extra = '') => `<button type="button" class="btn" data-action="${action}"${extra}>${e(label)}</button>`;
  return `<div class="ct-toolbar">` +
    `<div class="ct-section"><span class="ct-section-title">Style</span><div class="ct-row">` +
      `<label>Preset<select data-action="table-preset">${opt(PRESETS, s.preset)}</select></label>` +
      `<label>Font<select data-action="table-font-family">${opt(SAFE_FONTS, s.font.family)}</select></label>` +
      `<label>Size<select data-action="table-font-size">${opt([11, 12, 13, 14, 15, 16, 17, 18, 19, 20], s.font.size)}</select></label>` +
    `</div></div>` +
    `<div class="ct-section"><span class="ct-section-title">Header</span><div class="ct-row">` +
      toggle('Header row', 'headerRow', t.headerRow) + toggle('Header column', 'headerCol', t.headerCol) + toggle('Totals row', 'totalsRow', t.totalsRow) +
    `</div></div>` +
    `<div class="ct-section"><span class="ct-section-title">Cell</span><div class="ct-row">` +
      `<label>Align<select data-action="table-align">${opt(ALIGNMENTS, 'left')}</select></label>` +
      `<label class="ct-color">Text<input type="color" data-action="table-color" data-key="color" value="#000000"></label>` +
      `<label class="ct-color">Fill<input type="color" data-action="table-color" data-key="bg" value="#ffffff"></label>` +
      `<button type="button" class="btn" data-action="table-format" data-key="bold">Bold</button>` +
      `<button type="button" class="btn" data-action="table-format" data-key="italic">Italic</button>` +
    `</div></div>` +
    `<div class="ct-section"><span class="ct-section-title">Row / column</span><div class="ct-row">` +
      `<label class="ct-color">Fill colour<input type="color" data-action="table-linecolor" value="#ffffff"></label>` +
      `<button type="button" class="btn" data-action="table-fill" data-scope="row">Fill row</button>` +
      `<button type="button" class="btn" data-action="table-fill" data-scope="col">Fill column</button>` +
      `<label>Width %<input type="number" class="ct-colwidth" data-action="table-colwidth" min="1" max="100" value="25" aria-label="Selected column width percent"></label>` +
    `</div></div>` +
    `<div class="ct-section"><span class="ct-section-title">Border</span><div class="ct-row">` +
      `<label>Style<select data-action="table-border-style">${opt(BORDER_STYLES, s.border.outer.style)}</select></label>` +
      `<label>Width<input type="number" class="ct-border-width" data-action="table-border-width" min="0" max="12" value="${s.border.outer.width}" aria-label="Outer border width"></label>` +
      `<label class="ct-color">Colour<input type="color" class="ct-border-color" data-action="table-border-color" value="${s.border.outer.color || '#999999'}" aria-label="Outer border colour"></label>` +
    `</div></div>` +
    `<div class="ct-section"><span class="ct-section-title">Structure</span><div class="ct-row">` +
      `<button type="button" class="btn" data-action="table-merge">Merge</button>` +
      `<button type="button" class="btn" data-action="table-split">Split</button>` +
      `<span class="ct-sep"></span>` +
      `<button type="button" class="btn" data-action="table-add" data-what="row">+ Row</button>` +
      `<button type="button" class="btn" data-action="table-remove" data-what="row">− Row</button>` +
      `<button type="button" class="btn" data-action="table-add" data-what="col">+ Col</button>` +
      `<button type="button" class="btn" data-action="table-remove" data-what="col">− Col</button>` +
      `<span class="ct-sep"></span>` +
      `<button type="button" class="btn" data-action="table-move" data-what="row-up" aria-label="Move row up">↑</button>` +
      `<button type="button" class="btn" data-action="table-move" data-what="row-down" aria-label="Move row down">↓</button>` +
      `<button type="button" class="btn" data-action="table-move" data-what="col-left" aria-label="Move column left">←</button>` +
      `<button type="button" class="btn" data-action="table-move" data-what="col-right" aria-label="Move column right">→</button>` +
    `</div></div>` +
  `</div>`;
}

// ---------- editable grid (clickable column/row headers select the line) ----------
export function editorGridHtml(t, sel = null) {
  const head = `<tr><th class="ct-corner"></th>${Array.from({ length: t.cols }, (_, c) => `<th class="ct-colhead${sel && sel.c1 === c && sel.c2 === c ? ' ct-sel' : ''}" data-col="${c}" role="button" tabindex="0" title="Select column ${colName(c)}">${e(colName(c))}</th>`).join('')}</tr>`;
  const body = [];
  for (let r = 0; r < t.rows; r++) {
    const cells = [];
    for (let c = 0; c < t.cols; c++) {
      const cell = t.cells[r][c];
      if (cell.covered) continue; // the anchor's rowspan/colspan already spans these
      const isHead = (t.headerRow && r === 0) || (t.headerCol && c === 0);
      const span = [cell.colspan > 1 ? `colspan="${cell.colspan}"` : '', cell.rowspan > 1 ? `rowspan="${cell.rowspan}"` : ''].filter(Boolean).join(' ');
      const style = [cell.bg ? `background:${e(cell.bg)}` : '', cell.color ? `color:${e(cell.color)}` : '', cell.bold ? 'font-weight:bold' : '', cell.italic ? 'font-style:italic' : '', `text-align:${e(cell.align)}`].filter(Boolean).join(';');
      const selected = sel && r >= Math.min(sel.r1, sel.r2) && r <= Math.max(sel.r1, sel.r2) && c >= Math.min(sel.c1, sel.c2) && c <= Math.max(sel.c1, sel.c2);
      cells.push(`<td class="${isHead ? 'ct-head ' : ''}ct-cell${selected ? ' ct-sel' : ''}" data-r="${r}" data-c="${c}" contenteditable="true" ${span} style="${style}">${e(cell.text)}</td>`);
    }
    body.push(`<tr><th class="ct-rowhead${sel && sel.r1 === r && sel.r2 === r ? ' ct-sel' : ''}" data-row="${r}" role="button" tabindex="0" title="Select row ${r + 1}">${r + 1}</th>${cells.join('')}</tr>`);
  }
  return `<div class="ct-grid-wrap"><table class="ct-grid"><tbody>${head}${body.join('')}</tbody></table></div>`;
}

export function tabsHtml(active) {
  const tab = (id, label) => `<button type="button" class="ct-tab${active === id ? ' active' : ''}" data-action="tab" data-tab="${id}" role="tab" aria-selected="${active === id}">${e(label)}</button>`;
  return `<div class="ct-tabs" role="tablist">${tab('style', 'Style')}${tab('cells', 'Cells')}${tab('borders', 'Borders')}${tab('structure', 'Structure')}</div>`;
}

export function tabPanelHtml(t, tab = 'style') {
  const s = t.settings;
  const toggle = (label, key, on) => `<label class="ct-check"><input type="checkbox" data-action="table-toggle" data-key="${key}"${on ? ' checked' : ''}><span>${e(label)}</span></label>`;
  const swatch = (label, action, key, val) => `<label class="ct-color"><span>${e(label)}</span><input type="color" data-action="${action}"${key ? ` data-key="${key}"` : ''} value="${e(val)}"></label>`;
  const b = (label, action, extra = '') => `<button type="button" class="btn" data-action="${action}"${extra}>${e(label)}</button>`;
  if (tab === 'cells') {
    return `<div class="ct-panel">` +
      `<label class="ct-field">Align<select data-action="table-align">${opt(ALIGNMENTS, 'left')}</select></label>` +
      `<div class="ct-group">${swatch('Text', 'table-color', 'color', '#000000')}${swatch('Fill', 'table-color', 'bg', '#ffffff')}</div>` +
      `<div class="ct-group">${b('Bold', 'table-format', ' data-key="bold"')}${b('Italic', 'table-format', ' data-key="italic"')}</div>` +
      `<div class="ct-divider"></div>` +
      `<div class="ct-group">${swatch('Fill colour', 'table-linecolor', null, '#ffffff')}${b('Fill row', 'table-fill', ' data-scope="row"')}${b('Fill column', 'table-fill', ' data-scope="col"')}</div>` +
      `<label class="ct-field">Column width %<input type="number" class="ct-colwidth" data-action="table-colwidth" min="1" max="100" value="25"></label>` +
    `</div>`;
  }
  if (tab === 'borders') {
    return `<div class="ct-panel">` +
      `<label class="ct-field">Style<select data-action="table-border-style">${opt(BORDER_STYLES, s.border.outer.style)}</select></label>` +
      `<label class="ct-field">Width<input type="number" class="ct-border-width" data-action="table-border-width" min="0" max="12" value="${s.border.outer.width}"></label>` +
      `<label class="ct-field">Colour<input type="color" class="ct-border-color" data-action="table-border-color" value="${s.border.outer.color || '#999999'}"></label>` +
    `</div>`;
  }
  if (tab === 'structure') {
    return `<div class="ct-panel">` +
      `<div class="ct-group">${b('Merge', 'table-merge')}${b('Split', 'table-split')}</div>` +
      `<div class="ct-divider"></div>` +
      `<div class="ct-group">${b('+ Row', 'table-add', ' data-what="row"')}${b('− Row', 'table-remove', ' data-what="row"')}${b('+ Col', 'table-add', ' data-what="col"')}${b('− Col', 'table-remove', ' data-what="col"')}</div>` +
      `<div class="ct-group">${b('↑', 'table-move', ' data-what="row-up"')}${b('↓', 'table-move', ' data-what="row-down"')}${b('←', 'table-move', ' data-what="col-left"')}${b('→', 'table-move', ' data-what="col-right"')}</div>` +
    `</div>`;
  }
  // style
  return `<div class="ct-panel">` +
    `<label class="ct-field">Preset<select data-action="table-preset">${opt(PRESETS, s.preset)}</select></label>` +
    `<label class="ct-field">Font<select data-action="table-font-family">${opt(SAFE_FONTS, s.font.family)}</select></label>` +
    `<label class="ct-field">Size<select data-action="table-font-size">${opt([11, 12, 13, 14, 15, 16, 17, 18, 19, 20], s.font.size)}</select></label>` +
    `<div class="ct-divider"></div>` +
    `<div class="ct-group ct-group-col">${toggle('Header row', 'headerRow', t.headerRow)}${toggle('Header column', 'headerCol', t.headerCol)}${toggle('Totals row', 'totalsRow', t.totalsRow)}</div>` +
  `</div>`;
}

export function dialogHtml(t, sel = null, tab = 'style') {
  return `<div class="ct-editor2">` +
    `<div class="ct-editor-grid">${editorGridHtml(t, sel)}</div>` +
    `<div class="ct-editor-side">${tabsHtml(tab)}${tabPanelHtml(t, tab)}<div class="ct-actions"><button type="button" class="btn primary" data-action="table-commit">Insert table</button></div></div>` +
  `</div>`;
}

// ---------- live dialog wiring (browser only; not unit-tested) ----------
export function mountTableEditor(host, { model, onInsert } = {}) {
  if (!model) model = createTable(3, 3);
  const state = { model, tab: 'style', sel: { r1: 0, c1: 0, r2: 0, c2: 0 } };
  const clampSel = () => { const s = state.sel; s.r1 = Math.min(s.r1, state.model.rows - 1); s.c1 = Math.min(s.c1, state.model.cols - 1); s.r2 = Math.min(s.r2, state.model.rows - 1); s.c2 = Math.min(s.c2, state.model.cols - 1); };
  const paint = () => { clampSel(); host.innerHTML = dialogHtml(state.model, state.sel, state.tab); };
  paint();
  const sel = () => state.sel;

  host.addEventListener('input', (ev) => { const td = ev.target.closest('.ct-cell'); if (td) setCell(state.model, Number(td.dataset.r), Number(td.dataset.c), { text: td.textContent }); });
  host.addEventListener('click', (ev) => {
    const colHead = ev.target.closest('.ct-colhead');
    const rowHead = ev.target.closest('.ct-rowhead');
    const td = ev.target.closest('.ct-cell');
    const b = ev.target.closest('[data-action]');
    if (colHead && !b) { const c = Number(colHead.dataset.col); state.sel = { r1: 0, c1: c, r2: state.model.rows - 1, c2: c }; paint(); return; }
    if (rowHead && !b) { const r = Number(rowHead.dataset.row); state.sel = { r1: r, c1: 0, r2: r, c2: state.model.cols - 1 }; paint(); return; }
    if (td && !b) { const r = Number(td.dataset.r), c = Number(td.dataset.c); state.sel = { r1: r, c1: c, r2: r, c2: c }; return; }
    if (!b) return;
    const a = b.dataset, s = sel();
    switch (a.action) {
      case 'tab': state.tab = a.tab; paint(); break;
      case 'table-toggle': applyAction(state.model, { type: a.key }); paint(); break;
      case 'table-format': { const cell = state.model.cells[s.r1]?.[s.c1]; if (cell) { applyAction(state.model, { type: 'cell', r: s.r1, c: s.c1, props: { [a.key]: !cell[a.key] } }); paint(); } break; }
      case 'table-merge': applyAction(state.model, { type: 'merge', ...s }); paint(); break;
      case 'table-split': applyAction(state.model, { type: 'split', r: s.r1, c: s.c1 }); paint(); break;
      case 'table-add': applyAction(state.model, { type: a.what === 'row' ? 'addRow' : 'addCol', at: a.what === 'row' ? state.model.rows : state.model.cols }); paint(); break;
      case 'table-remove': applyAction(state.model, { type: a.what === 'row' ? 'removeRow' : 'removeCol', at: a.what === 'row' ? s.r1 : s.c1 }); paint(); break;
      case 'table-move': { const m = { 'row-up': ['moveRow', s.r1, s.r1 - 1], 'row-down': ['moveRow', s.r1, s.r1 + 1], 'col-left': ['moveCol', s.c1, s.c1 - 1], 'col-right': ['moveCol', s.c1, s.c1 + 1] }[a.what]; if (m) applyAction(state.model, { type: m[0], from: m[1], to: m[2] }); paint(); break; }
      case 'table-commit': if (onInsert) onInsert(buildHtml(state.model)); break;
      default: break;
    }
  });
  host.addEventListener('change', (ev) => {
    const el = ev.target.closest('[data-action]'); if (!el) return;
    const a = el.dataset, s = sel();
    if (a.action === 'table-preset') applyAction(state.model, { type: 'preset', value: el.value });
    else if (a.action === 'table-font-family') applyAction(state.model, { type: 'font', value: { family: el.value, size: state.model.settings.font.size } });
    else if (a.action === 'table-font-size') applyAction(state.model, { type: 'font', value: { family: state.model.settings.font.family, size: Number(el.value) } });
    else if (a.action === 'table-align') applyAction(state.model, { type: 'cell', r: s.r1, c: s.c1, props: { align: el.value } });
    else if (a.action === 'table-color') { applyAction(state.model, { type: 'cell', r: s.r1, c: s.c1, props: { [a.key]: el.value } }); paint(); return; }
    else if (a.action === 'table-colwidth') applyAction(state.model, { type: 'colWidth', at: s.c1, value: Number(el.value) });
    else if (a.action === 'table-border-style') applyAction(state.model, { type: 'outerBorder', value: { style: el.value } });
    else if (a.action === 'table-border-width') applyAction(state.model, { type: 'outerBorder', value: { width: Number(el.value) } });
    else if (a.action === 'table-border-color') applyAction(state.model, { type: 'outerBorder', value: { color: el.value } });
    paint();
  });
  // "Fill row / Fill column" reads the line-colour swatch and applies it to the selected line.
  host.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-action="table-fill"]'); if (!b) return;
    const bg = host.querySelector('input[data-action="table-linecolor"]')?.value || '#ffffff';
    const s = sel();
    applyAction(state.model, { type: b.dataset.scope === 'row' ? 'rowProp' : 'colProp', at: b.dataset.scope === 'row' ? s.r1 : s.c1, props: { bg } });
    paint();
  });
  return { get model() { return state.model; }, paint };
}
