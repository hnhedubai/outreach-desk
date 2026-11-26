// Step 1c locks: the ICP admin page builder (pure string, DOM-free).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspacePage} from '../public/workspace.js';
import {defaultIcpConfig} from '../icp.mjs';

const fakeWs = () => ({ id:'grynh2', name:'grynh2', timezone:'Asia/Dubai',
  members:[{ id:'owner', name:'Mubashir', email:'', role:'Owner', status:'Active' }],
  projects:[], suppressions:[], audit:[], icpConfig:defaultIcpConfig() });

test('icp-agent page renders the config form (default tab)', () => {
  const html = workspacePage('icp-agent', fakeWs(), {}, {});
  assert.match(html, /data-form="icp-config"/);
  assert.match(html, /ICP Research Agent/);
  assert.match(html, /name="maxCreditsPerDay"/);
  assert.match(html, /name="batchSize"/);
});

test('icp-agent docs tab renders the searchable documentation hub', () => {
  const html = workspacePage('icp-agent', fakeWs(), { icpTab:'docs' }, {});
  assert.match(html, /data-input="icpDocsQuery"/);
  assert.match(html, /Evidence discipline/);
  assert.match(html, /Registries/);
});

test('icp docs search filters entries (hit and miss)', () => {
  const hit = workspacePage('icp-agent', fakeWs(), { icpTab:'docs', icpDocsQuery:'SAILIS' }, {});
  assert.match(hit, /Registries/);
  assert.ok(!/Deal-type templates/.test(hit)); // non-matching doc hidden
  const miss = workspacePage('icp-agent', fakeWs(), { icpTab:'docs', icpDocsQuery:'zzzznotfound' }, {});
  assert.match(miss, /No docs match/);
});

test('icp-agent Adapters tab renders the per-adapter setup reference', () => {
  const html = workspacePage('icp-agent', fakeWs(), { icpTab:'adapters' }, {});
  assert.match(html, /data-value="adapters"/);
  assert.match(html, /Companies House/);
  assert.match(html, /OPENCORPORATES_API_KEY/);
  assert.match(html, /icp:probe/);
});

test('icp-agent config renders provider checkboxes from the registry (a new API needs no UI edit)', () => {
  const html = workspacePage('icp-agent', fakeWs(), {}, {}, { contactProviders:[{id:'limadata',label:'LimaData',credits:4},{id:'fullenrich',label:'FullEnrich',credits:1},{id:'brandnew',label:'Brand New API',credits:2}] });
  assert.match(html, /name="cp_limadata"/);
  assert.match(html, /name="cp_fullenrich"/);
  assert.match(html, /name="cp_brandnew"/);
  assert.match(html, /Brand New API/);
});
