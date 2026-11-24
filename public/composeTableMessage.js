// In-message table editing for the Thread compose (.th-edit). Lets you click an already
// inserted table and change its properties (reopen the editor) or move/delete it.
// readTableFromDom parses the rendered table's inline styles back into a model, so a
// table survives the save→sanitize round-trip and can be reopened. Browser-only DOM
// helpers here are not unit-tested; tableBarHtml() is pure.
import { createTable, setCell, buildHtml } from './composeTable.js';

export function tableBarHtml() {
  const b = (a, l, t) => `<button type="button" class="btn subtle ct-bar-btn" data-action="${a}" title="${t}" aria-label="${t}">${l}</button>`;
  return `<div class="ct-bar" contenteditable="false">` +
    b('ct-bar-edit', 'Edit', 'Edit table properties') +
    b('ct-bar-up', '↑', 'Move table up') +
    b('ct-bar-down', '↓', 'Move table down') +
    b('ct-bar-delete', 'Delete', 'Delete table') +
    `</div>`;
}

function styleOf(el) {
  const s = el.getAttribute('style') || '';
  const get = (p) => { const m = new RegExp('(?:^|;)\\s*' + p + '\\s*:\\s*([^;]+)', 'i').exec(s); return m ? m[1].trim() : ''; };
  return {
    bg: get('background-color') || get('background'),
    color: get('color'),
    bold: /font-weight:\s*bold/i.test(s),
    italic: /font-style:\s*italic/i.test(s),
    align: get('text-align') || 'left',
    valign: get('vertical-align') || 'top',
  };
}

// Rebuild a model from a rendered <table> (rows, cols, spans, per-cell styles, header row).
export function readTableFromDom(tableEl) {
  const trs = [...tableEl.querySelectorAll(':scope > tr, :scope > tbody > tr, :scope > thead > tr')];
  const rows = Math.max(1, trs.length);
  let cols = 1;
  for (const tr of trs) { let n = 0; for (const cell of tr.children) n += Number(cell.getAttribute('colspan')) || 1; if (n > cols) cols = n; }
  const t = createTable(Math.min(rows, 30), Math.min(cols, 10));
  t.headerRow = trs.length > 0 && [...trs[0].children].some((c) => c.tagName.toLowerCase() === 'th');
  let rr = 0;
  for (const tr of trs) {
    let cc = 0;
    for (const cell of tr.children) {
      while (t.cells[rr]?.[cc]?.covered) cc++;
      if (!t.cells[rr] || !t.cells[rr][cc]) break;
      const st = styleOf(cell);
      setCell(t, rr, cc, { text: cell.textContent, bold: st.bold, italic: st.italic, color: st.color, bg: st.bg, align: st.align, valign: st.valign });
      const cs = Number(cell.getAttribute('colspan')) || 1, rs = Number(cell.getAttribute('rowspan')) || 1;
      if (cs > 1 || rs > 1) {
        t.cells[rr][cc].colspan = cs; t.cells[rr][cc].rowspan = rs;
        for (let a = rr; a < rr + rs; a++) for (let b = cc; b < cc + cs; b++) { if (a === rr && b === cc) continue; if (t.cells[a]?.[b]) t.cells[a][b].covered = true; }
      }
      cc += cs;
    }
    rr++;
  }
  return t;
}

// Replace a table element with freshly built email-safe HTML for the model.
export function replaceTableDom(tableEl, model) {
  const wrap = document.createElement('div');
  wrap.innerHTML = buildHtml(model);
  const fresh = wrap.querySelector('table');
  if (fresh) tableEl.replaceWith(fresh);
  return fresh || null;
}

export function moveTable(tableEl, direction) {
  const parent = tableEl.parentElement; if (!parent) return false;
  const skipBar = (s) => { while (s && s.classList && s.classList.contains('ct-bar')) s = direction === 'up' ? s.previousElementSibling : s.nextElementSibling; return s; };
  if (direction === 'up') { const prev = skipBar(tableEl.previousElementSibling); if (!prev) return false; parent.insertBefore(tableEl, prev); return true; }
  const next = skipBar(tableEl.nextElementSibling); if (!next) return false; parent.insertBefore(next, tableEl); return true;
}

let activeBar = null;
export function showTableBar(tableEl) {
  if (activeBar) activeBar.remove();
  const host = document.createElement('div');
  host.innerHTML = tableBarHtml();
  activeBar = host.firstElementChild;
  tableEl.after(activeBar);
  return activeBar;
}
