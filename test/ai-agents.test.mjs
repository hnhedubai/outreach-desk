// AI Agents must render natively in-app (the published page blocks framing), searchable + filterable.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspacePage} from '../public/workspace.js';

const fakeWs = () => ({ id:'grynh2', name:'grynh2', timezone:'Asia/Dubai',
  members:[{ id:'owner', name:'Mubashir', email:'', role:'Owner', status:'Active' }],
  projects:[], suppressions:[], audit:[], icpConfig:{} });

test('ai-agents page renders the library natively (no iframe)', () => {
  const html = workspacePage('ai-agents', fakeWs(), {}, {}, {});
  assert.doesNotMatch(html, /<iframe/);
  assert.match(html, /data-input="aiAgentsQuery"/);
  assert.match(html, /data-action="ai-agents-filter"/);
  assert.match(html, /ICP Research Agent/);
  assert.match(html, /Lead Generation Manager Agent/);
  assert.match(html, /100 agents/);
});

test('ai-agents search narrows the native list', () => {
  const hit = workspacePage('ai-agents', fakeWs(), { aiAgentsQuery:'enrichment' }, {}, {});
  assert.match(hit, /Contact Enrichment Agent/);
  assert.doesNotMatch(hit, /Breakup Email Agent/);
});

test('ai-agents category filter shows only that group', () => {
  const only = workspacePage('ai-agents', fakeWs(), { aiAgentsFilter:'sales' }, {}, {});
  assert.match(only, /SDR Script Agent/);
  assert.doesNotMatch(only, /ICP Research Agent</); // not present as a pill/link (the legend note is fine)
});

test('recommended agents are highlighted green; non-recommended are plain', () => {
  const html = workspacePage('ai-agents', fakeWs(), {}, {}, {});
  assert.match(html, /style="color:#1a7f37[^"]*">Contact Finder Agent</);
  assert.match(html, /color:#1a7f37[^>]*>ICP Research Agent</);
  assert.match(html, /<span class="pill">Cold Email Copywriter Agent</); // outreach group: no green
});
