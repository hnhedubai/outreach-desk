// Step 1b locks: ICP config persisted on the workspace + admin-level update action.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createState, perform} from '../model.mjs';
import {defaultIcpConfig} from '../icp.mjs';

const wsOf = state => state.workspaces.find(w => w.id === 'grynh2');

test('seed workspace carries the default ICP config', () => {
  assert.deepEqual(wsOf(createState()).icpConfig, defaultIcpConfig());
});

test('icp-config-update validates, clamps, persists and audits', () => {
  const state = createState();
  const out = perform(state, 'icp-config-update', { workspace:'grynh2', config:{ enabled:true, batchSize:20, maxCreditsPerDay:999, dealTemplates:['offtake','bogus'] } });
  const cfg = wsOf(state).icpConfig;
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.batchSize, 20);
  assert.equal(cfg.maxCreditsPerDay, 999); // within the raised ceiling (10000)
  assert.deepEqual(cfg.dealTemplates, ['offtake']);
  assert.equal(out.config.maxCreditsPerDay, 999);
  assert.ok(wsOf(state).audit.some(a => a.type === 'ICP config updated'));
});

test('icp-config-update rejects off-whitelist batch size (falls back to default)', () => {
  const state = createState();
  perform(state, 'icp-config-update', { workspace:'grynh2', config:{ batchSize:7 } });
  assert.equal(wsOf(state).icpConfig.batchSize, defaultIcpConfig().batchSize);
});

test('icp-config-update validates contactProviders to the known set (dedup, default)', () => {
  const state = createState();
  perform(state, 'icp-config-update', { workspace:'grynh2', config:{ contactProviders:['limadata','fullenrich','bogus','limadata'] } });
  assert.deepEqual(wsOf(state).icpConfig.contactProviders, ['limadata','fullenrich']);
  perform(state, 'icp-config-update', { workspace:'grynh2', config:{ contactProviders:['bogus'] } });
  assert.deepEqual(wsOf(state).icpConfig.contactProviders, ['limadata']); // unknown-only → default
  assert.deepEqual(defaultIcpConfig().contactProviders, ['limadata']);
});

test('icp-config-update validates contactIncludeMobile + contactDailyBudget', () => {
  const state = createState();
  perform(state, 'icp-config-update', { workspace:'grynh2', config:{ contactIncludeMobile:true, contactDailyBudget:9999 } });
  const cfg = wsOf(state).icpConfig;
  assert.equal(cfg.contactIncludeMobile, true);
  assert.equal(cfg.contactDailyBudget, 200); // clamped to the ceiling
  perform(state, 'icp-config-update', { workspace:'grynh2', config:{} });
  assert.equal(wsOf(state).icpConfig.contactIncludeMobile, false);
  assert.equal(wsOf(state).icpConfig.contactDailyBudget, 20); // default
});
