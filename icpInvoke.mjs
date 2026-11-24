// ICP tool invokers (Step 4b). Real provider calls behind one injected-`fetch` function so the
// orchestration is unit-testable without live keys. Every invoker is guarded by its env key and
// throws `not-configured: <KEY>` when absent — callTool then treats it as an invoke failure and
// REFUNDS the credit, so an unconfigured source never spends budget or fabricates evidence.
//   Jev is handled in-process (jev.mjs) → passthrough here; the ensemble scores it directly.

const json = async (res) => { if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status)); return res.json(); };

export function createInvoker({ fetchFn = fetch, env = process.env, timeoutMs = 20000 } = {}) {
  // A hung provider would stall the worker callback and trigger QStash retries; bound every call.
  async function post(url, headers, body) { return json(await fetchFn(url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })); }
  return async function invoke(name, input = {}) {
    switch (name) {
      case 'Jev': return input; // scored in-process by the ensemble
      case 'Exa': {
        if (!env.EXA_API_KEY) throw new Error('not-configured: EXA_API_KEY');
        return post('https://api.exa.ai/search', { 'x-api-key': env.EXA_API_KEY }, { query: input.query, numResults: input.numResults || 5, type: input.type || 'auto' });
      }
      case 'Perplexity': {
        if (!env.PERPLEXITY_API_KEY) throw new Error('not-configured: PERPLEXITY_API_KEY');
        return post('https://api.perplexity.ai/chat/completions', { Authorization: 'Bearer ' + env.PERPLEXITY_API_KEY }, { model: env.PERPLEXITY_MODEL || 'sonar', messages: input.messages || [{ role: 'user', content: input.query }] });
      }
      case 'Liquid': {
        if (!env.LIQUID_API_KEY) throw new Error('not-configured: LIQUID_API_KEY');
        return post((env.LIQUID_BASE_URL || 'https://api.liquid.ai').replace(/\/+$/, '') + '/v1/chat/completions', { Authorization: 'Bearer ' + env.LIQUID_API_KEY }, { model: env.LIQUID_MODEL || 'd1.2-ultra', messages: input.messages });
      }
      case 'ABR': case 'ASIC': case 'SAILIS': {
        const keyName = name + '_API_KEY';
        if (!env[keyName]) throw new Error('not-configured: ' + keyName);
        if (!env[name + '_ENDPOINT']) throw new Error('not-configured: ' + name + '_ENDPOINT');
        return post(env[name + '_ENDPOINT'], { Authorization: 'Bearer ' + env[keyName] }, input);
      }
      default: throw new Error('no-invoker: ' + name);
    }
  };
}
