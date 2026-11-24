// Step 4b locks: real invokers behind an injected fetch — configured calls, not-configured guards.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createInvoker} from '../icpInvoke.mjs';

const okFetch = (payload, capture) => async (url, opts) => { capture && capture(url, opts); return { ok: true, status: 200, json: async () => payload }; };
const failFetch = (status) => async () => ({ ok: false, status, json: async () => ({}) });

test('Exa posts the query with the API key when configured', async () => {
  let seen;
  const invoke = createInvoker({ env: { EXA_API_KEY: 'k' }, fetchFn: okFetch({ hits: 1 }, (u, o) => { seen = [u, o]; }) });
  const data = await invoke('Exa', { query: 'green ammonia SA', numResults: 3 });
  assert.deepEqual(data, { hits: 1 });
  assert.equal(seen[0], 'https://api.exa.ai/search');
  assert.equal(seen[1].headers['x-api-key'], 'k');
  assert.ok(seen[1].signal, 'every provider call carries an abort timeout');
});

test('unconfigured sources throw not-configured so the credit is refunded (never spend/fabricate)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('Exa', { query: 'x' }), /not-configured: EXA_API_KEY/);
  await assert.rejects(() => invoke('Liquid', { messages: [] }), /not-configured: LIQUID_API_KEY/);
  await assert.rejects(() => invoke('ABR', {}), /not-configured: ABR_API_KEY/);
});

test('Liquid defaults to d1.2-ultra against the chat-completions endpoint', async () => {
  let seen;
  const invoke = createInvoker({ env: { LIQUID_API_KEY: 'lk' }, fetchFn: okFetch({ v: 1 }, (u, o) => { seen = [u, o]; }) });
  await invoke('Liquid', { messages: [{ role: 'user', content: 'fit?' }] });
  assert.equal(seen[0], 'https://api.liquid.ai/v1/chat/completions');
  assert.equal(JSON.parse(seen[1].body).model, 'd1.2-ultra');
});

test('registry with a key but no endpoint is still not-configured', async () => {
  const invoke = createInvoker({ env: { SAILIS_API_KEY: 'sk' }, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('SAILIS', {}), /not-configured: SAILIS_ENDPOINT/);
});

test('HTTP failures surface, and Jev passes through to in-process scoring', async () => {
  const invoke = createInvoker({ env: { EXA_API_KEY: 'k' }, fetchFn: failFetch(500) });
  await assert.rejects(() => invoke('Exa', { query: 'x' }), /HTTP 500/);
  const passthrough = createInvoker({ env: {}, fetchFn: okFetch({}) });
  assert.deepEqual(await passthrough('Jev', { lead: 1 }), { lead: 1 });
});
