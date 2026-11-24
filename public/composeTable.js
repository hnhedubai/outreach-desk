// Configurable, email-safe HTML table builder for the Thread compose editor.
// Framework-free (no DOM) so it imports cleanly into node --test. Emits INLINE styles
// only (every property is in sanitize.js SAFE_STYLE) so the design survives sanitizeHtml
// on save and renders in Outlook/Gmail/Apple Mail. Recipient never sees editor settings.

export const MAX_ROWS = 30;
export const MAX_COLS = 10;
export const MAX_WIDTH_PX = 1000;
export const WARN_BYTES = 60 * 1024;

export const SAFE_FONTS = ['Arial', 'Calibri', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New'];
export const ALIGNMENTS = ['left', 'center', 'right'];
export const VALIGNMENTS = ['top', 'middle', 'bottom'];
export const BORDER_STYLES = ['solid', 'dashed', 'dotted', 'double', 'none'];
export const PRESETS = ['Grid', 'Dark header', 'Striped rows', 'Plain'];

const clampInt = (v, min, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
const hex = (v) => { if (typeof v !== 'string') return null; const s = v.trim().toLowerCase(); return /^#[0-9a-f]{3}$/.test(s) || /^#[0-9a-f]{6}$/.test(s) ? s : null; };
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const px = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(MAX_WIDTH_PX, Math.round(n))) : 0; };

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function makeCell(text = '') {
  return { text: String(text ?? ''), bold: false, italic: false, color: null, bg: null, align: 'left', valign: 'top', colspan: 1, rowspan: 1, covered: false };
}

export function applyPreset(name) {
  switch (oneOf(name, PRESETS, 'Grid')) {
    case 'Dark header':
      return { preset: 'Dark header', font: { family: 'Calibri', size: 14 },
        border: { outer: { style: 'solid', width: 1, color: '#444444' }, innerH: { style: 'solid', width: 1, color: '#cccccc' }, innerV: { style: 'solid', width: 1, color: '#cccccc' }, headerUnder: { style: 'solid', width: 2, color: '#444444' } },
        header: { bg: '#333333', color: '#ffffff', bold: true }, stripe: { bg: '#f2f2f2' }, layout: { width: 'full', align: 'left' } };
    case 'Striped rows':
      return { preset: 'Striped rows', font: { family: 'Calibri', size: 14 },
        border: { outer: { style: 'solid', width: 1, color: '#dddddd' }, innerH: { style: 'none', width: 0, color: null }, innerV: { style: 'none', width: 0, color: null }, headerUnder: { style: 'solid', width: 2, color: '#ea580c' } },
        header: { bg: '#fff3ea', color: '#1c1917', bold: true }, stripe: { bg: '#faf7f2' }, layout: { width: 'full', align: 'left' } };
    case 'Plain':
      return { preset: 'Plain', font: { family: 'Arial', size: 14 },
        border: { outer: { style: 'none', width: 0, color: null }, innerH: { style: 'none', width: 0, color: null }, innerV: { style: 'none', width: 0, color: null }, headerUnder: { style: 'none', width: 0, color: null } },
        header: { bg: null, color: null, bold: true }, stripe: { bg: null }, layout: { width: 'fit', align: 'left' } };
    case 'Grid':
    default:
      return { preset: 'Grid', font: { family: 'Calibri', size: 14 },
        border: { outer: { style: 'solid', width: 1, color: '#999999' }, innerH: { style: 'solid', width: 1, color: '#cccccc' }, innerV: { style: 'solid', width: 1, color: '#cccccc' }, headerUnder: { style: 'solid', width: 2, color: '#999999' } },
        header: { bg: '#f4f0e7', color: null, bold: true }, stripe: { bg: null }, layout: { width: 'full', align: 'left' } };
  }
}

export function createTable(rows = 3, cols = 3, opts = {}) {
  rows = clampInt(rows, 1, MAX_ROWS);
  cols = clampInt(cols, 1, MAX_COLS);
  const cells = Array.from({ length: rows }, () => Array.from({ length: cols }, () => makeCell()));
  const base = Math.floor(100 / cols);
  return {
    rows, cols, cells,
    headerRow: !!opts.headerRow, headerCol: !!opts.headerCol, totalsRow: !!opts.totalsRow,
    colWidths: Array.from({ length: cols }, (_, i) => (i === cols - 1 ? 100 - base * (cols - 1) : base)),
    settings: applyPreset(opts.preset),
  };
}

export function setCell(t, r, c, props = {}) {
  const cell = t.cells[clampInt(r, 0, t.rows - 1)]?.[clampInt(c, 0, t.cols - 1)];
  if (!cell) return false;
  if ('text' in props) cell.text = String(props.text ?? '');
  if ('bold' in props) cell.bold = !!props.bold;
  if ('italic' in props) cell.italic = !!props.italic;
  if ('color' in props) cell.color = hex(props.color);
  if ('bg' in props) cell.bg = hex(props.bg);
  if ('align' in props) cell.align = oneOf(props.align, ALIGNMENTS, 'left');
  if ('valign' in props) cell.valign = oneOf(props.valign, VALIGNMENTS, 'top');
  return true;
}
export function setRowProp(t, r, props) { r = clampInt(r, 0, t.rows - 1); for (let c = 0; c < t.cols; c++) setCell(t, r, c, props); return true; }
export function setColProp(t, c, props) { c = clampInt(c, 0, t.cols - 1); for (let r = 0; r < t.rows; r++) setCell(t, r, c, props); return true; }

export function setColWidth(t, c, pct) {
  c = clampInt(c, 0, t.cols - 1);
  t.colWidths[c] = clampInt(pct, 1, 100);
  const others = []; for (let i = 0; i < t.cols; i++) if (i !== c) others.push(i);
  if (!others.length) { t.colWidths[c] = 100; return true; }
  const remaining = 100 - t.colWidths[c];
  const each = Math.max(1, Math.floor(remaining / others.length));
  others.forEach((i) => { t.colWidths[i] = each; });
  t.colWidths[others[others.length - 1]] += 100 - t.colWidths.reduce((a, b) => a + b, 0);
  return true;
}

export function setOuterBorder(t, spec = {}) {
  const b = t.settings.border;
  b.outer = { style: oneOf(spec.style, BORDER_STYLES, b.outer.style), width: spec.width == null ? b.outer.width : clampInt(spec.width, 0, 12), color: hex(spec.color) ?? b.outer.color };
  return true;
}

// ---------- structure (add/remove/move rows & columns; merge/split) ----------
function rebalanceCols(t) { const base = Math.floor(100 / t.cols); t.colWidths = Array.from({ length: t.cols }, (_, i) => (i === t.cols - 1 ? 100 - base * (t.cols - 1) : base)); }
function clearSpans(t) { for (const row of t.cells) for (const c of row) { c.colspan = 1; c.rowspan = 1; c.covered = false; } }

export function addRow(t, at = t.rows) { if (t.rows >= MAX_ROWS) return false; t.rows += 1; const i = clampInt(at, 0, t.rows - 1); t.cells.splice(i, 0, Array.from({ length: t.cols }, () => makeCell())); clearSpans(t); return true; }
export function removeRow(t, at) { if (t.rows <= 1) return false; t.cells.splice(clampInt(at, 0, t.rows - 1), 1); t.rows -= 1; clearSpans(t); return true; }
export function addCol(t, at = t.cols) { if (t.cols >= MAX_COLS) return false; t.cols += 1; const i = clampInt(at, 0, t.cols - 1); for (const row of t.cells) row.splice(i, 0, makeCell()); rebalanceCols(t); clearSpans(t); return true; }
export function removeCol(t, at) { if (t.cols <= 1) return false; const i = clampInt(at, 0, t.cols - 1); for (const row of t.cells) row.splice(i, 1); t.cols -= 1; rebalanceCols(t); clearSpans(t); return true; }
export function moveRow(t, from, to) { from = clampInt(from, 0, t.rows - 1); to = clampInt(to, 0, t.rows - 1); if (from === to) return false; const [row] = t.cells.splice(from, 1); t.cells.splice(to, 0, row); clearSpans(t); return true; }
export function moveCol(t, from, to) { from = clampInt(from, 0, t.cols - 1); to = clampInt(to, 0, t.cols - 1); if (from === to) return false; for (const row of t.cells) { const [c] = row.splice(from, 1); row.splice(to, 0, c); } const [w] = t.colWidths.splice(from, 1); t.colWidths.splice(to, 0, w); clearSpans(t); return true; }

export function mergeCells(t, r1, c1, r2, c2) {
  r1 = clampInt(Math.min(r1, r2), 0, t.rows - 1); r2 = clampInt(Math.max(r1, r2), 0, t.rows - 1);
  c1 = clampInt(Math.min(c1, c2), 0, t.cols - 1); c2 = clampInt(Math.max(c1, c2), 0, t.cols - 1);
  if (r1 === r2 && c1 === c2) return false;
  const anchor = t.cells[r1][c1];
  anchor.colspan = c2 - c1 + 1; anchor.rowspan = r2 - r1 + 1;
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { if (r === r1 && c === c1) continue; t.cells[r][c].covered = true; }
  return true;
}
export function splitCell(t, r, c) {
  const cell = t.cells[clampInt(r, 0, t.rows - 1)]?.[clampInt(c, 0, t.cols - 1)];
  if (!cell || (cell.colspan === 1 && cell.rowspan === 1)) return false;
  const { colspan, rowspan } = cell; cell.colspan = 1; cell.rowspan = 1;
  for (let rr = r; rr < r + rowspan; rr++) for (let cc = c; cc < c + colspan; cc++) { if (rr === r && cc === c) continue; if (t.cells[rr]?.[cc]) t.cells[rr][cc].covered = false; }
  return true;
}
export function tableToTsv(t) { return t.cells.map((row) => row.map((c) => (c.covered ? '' : String(c.text ?? '').replace(/[\t\n]/g, ' '))).join('\t')).join('\n'); }

function cssBorder(spec) {
  if (!spec || spec.style === 'none' || spec.width <= 0) return 'none';
  return `${spec.width}px ${spec.style} ${spec.color || '#000000'}`;
}

// Build email-safe HTML: every style inline, width as attr + inline style, per-cell borders,
// fonts repeated on every cell (Outlook desktop does not inherit them). Trailing empty line
// so the user keeps typing after the table.
export function buildHtml(t) {
  const s = t.settings, font = `font-family:${s.font.family},sans-serif;font-size:${s.font.size}px`;
  const full = s.layout.width !== 'fit';
  const rows = [];
  for (let r = 0; r < t.rows; r++) {
    const cells = [];
    for (let c = 0; c < t.cols; c++) {
      const cell = t.cells[r][c];
      if (cell.covered) continue;
      const isHeader = (t.headerRow && r === 0) || (t.headerCol && c === 0);
      const isTotals = t.totalsRow && r === t.rows - 1 && t.rows > 1;
      const top = r === 0 ? s.border.outer : (t.headerRow && r === 1 ? s.border.headerUnder : (isTotals ? s.border.headerUnder : s.border.innerH));
      const bottom = r === t.rows - 1 ? s.border.outer : s.border.innerH;
      const left = c === 0 ? s.border.outer : s.border.innerV;
      const right = c === t.cols - 1 ? s.border.outer : s.border.innerV;
      const bg = cell.bg || (isHeader ? s.header.bg : (s.stripe.bg && r % 2 === 1 ? s.stripe.bg : null));
      const color = cell.color || (isHeader ? s.header.color : null);
      const bold = cell.bold || (isHeader && s.header.bold) || isTotals;
      let widthStyle = '';
      if (r === 0 && full) { const wpct = Math.max(1, Math.min(100, t.colWidths.slice(c, c + cell.colspan).reduce((a, b) => a + (Number(b) || 0), 0))); widthStyle = `width:${wpct}%;`; }
      const style = [
        font, widthStyle,
        `border-top:${cssBorder(top)}`, `border-right:${cssBorder(right)}`, `border-bottom:${cssBorder(bottom)}`, `border-left:${cssBorder(left)}`,
        `padding:8px 10px`, `text-align:${cell.align}`, `vertical-align:${cell.valign}`,
        bold ? 'font-weight:bold' : '', cell.italic ? 'font-style:italic' : '',
        bg ? `background-color:${bg}` : '', color ? `color:${color}` : '',
      ].filter(Boolean).join(';');
      const attrs = [
        cell.colspan > 1 ? `colspan="${cell.colspan}"` : '',
        cell.rowspan > 1 ? `rowspan="${cell.rowspan}"` : '',
      ].filter(Boolean).join(' ');
      cells.push(`<${isHeader ? 'th' : 'td'} ${attrs} style="${style}">${escapeHtml(cell.text)}</${isHeader ? 'th' : 'td'}>`);
    }
    rows.push(`<tr>${cells.join('')}</tr>`);
  }
  const tableWidth = full ? 'width:100%;' : 'width:auto;';
  const table = `<table style="border-collapse:collapse;${tableWidth}">${rows.join('')}</table>`;
  return `${table}<p><br></p>`;
}

// Build directly from a flat config object (what the compose dialog collects).
export function buildTableFromConfig(cfg = {}) {
  const t = createTable(cfg.rows || 3, cfg.cols || 3, { headerRow: cfg.headerRow !== false, headerCol: !!cfg.headerCol, totalsRow: !!cfg.totalsRow, preset: cfg.preset });
  if (cfg.headerText) String(cfg.headerText).split(',').slice(0, t.cols).forEach((label, c) => setCell(t, 0, c, { text: label.trim() }));
  if (cfg.headerBg) t.settings.header.bg = hex(cfg.headerBg);
  if (cfg.headerColor) t.settings.header.color = hex(cfg.headerColor);
  if (cfg.borderColor || cfg.borderStyle || cfg.borderWidth != null) setOuterBorder(t, { color: cfg.borderColor, style: cfg.borderStyle, width: cfg.borderWidth });
  if (cfg.fontFamily) t.settings.font.family = oneOf(cfg.fontFamily, SAFE_FONTS, t.settings.font.family);
  if (cfg.fontSize) t.settings.font.size = clampInt(cfg.fontSize, 11, 20);
  return buildHtml(t);
}

export function sizeWarning(html) {
  return new TextEncoder().encode(String(html ?? '')).length > WARN_BYTES;
}
