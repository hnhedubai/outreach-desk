// Pure locks for the in-message table bar markup. (DOM helpers are browser-only.)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tableBarHtml} from '../public/composeTableMessage.js';

test('tableBarHtml renders the edit/move/delete actions, non-editable', () => {
  const html = tableBarHtml();
  assert.match(html, /contenteditable="false"/);
  for (const a of ['ct-bar-edit', 'ct-bar-up', 'ct-bar-down', 'ct-bar-delete']) {
    assert.ok(html.includes(`data-action="${a}"`), 'missing ' + a);
  }
});
