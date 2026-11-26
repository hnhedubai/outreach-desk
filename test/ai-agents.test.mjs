// AI Agents must live inside Settings and render in-app (iframe), not as a new-tab link.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspacePage} from '../public/workspace.js';

const fakeWs = () => ({ id:'grynh2', name:'grynh2', timezone:'Asia/Dubai',
  members:[{ id:'owner', name:'Mubashir', email:'', role:'Owner', status:'Active' }],
  projects:[], suppressions:[], audit:[], icpConfig:{} });

test('ai-agents page renders the AI Agents library embedded in-app', () => {
  const html = workspacePage('ai-agents', fakeWs(), {}, {}, {});
  assert.match(html, /<iframe[^>]+src="https:\/\/hblmg7ma\.qwenwork\.page\/"/);
  assert.match(html, /title="AI Agents"/);
  assert.match(html, /embedded inside Vitalise/);
});

test('ai-agents is NOT a Settings page tab (it lives in the account menu)', () => {
  const html = workspacePage('settings', fakeWs(), {}, {}, {});
  assert.doesNotMatch(html, /data-value="ai-agents"/);
});
