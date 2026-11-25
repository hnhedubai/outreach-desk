// ICP tool invokers (Step 4b). Real provider calls behind one injected-`fetch` function so the
// orchestration is unit-testable without live keys. Every invoker is guarded by its env key and
// throws `not-configured: <KEY>` when absent — callTool then treats it as an invoke failure and
// REFUNDS the credit, so an unconfigured source never spends budget or fabricates evidence.
//   Jev is handled in-process (jev.mjs) → passthrough here; the ensemble scores it directly.

const json = async (res) => { if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status)); return res.json(); };

// ABN Lookup returns XML (a DataSet). Element names come from their schema, so this parser is
// tolerant: it grabs the first record block and pulls the fields we care about by tag, tolerating
// the name-search (<BusinessName>) and detail (<ABNDetail>) shapes.
export function parseAbr(xml) {
  const s = String(xml || '');
  const block = (s.match(/<BusinessName>([\s\S]*?)<\/BusinessName>/i) || s.match(/<ABNDetail>([\s\S]*?)<\/ABNDetail>/i) || [])[1] || s;
  const pick = (tag) => { const m = block.match(new RegExp('<' + tag + '[^>]*>([^<]*)</' + tag + '>', 'i')); return m ? m[1].trim() : ''; };
  const count = Number((s.match(/<numberOfRecords[^>]*>\s*(\d+)/i) || [])[1] || 0);
  const abn = pick('ABN').replace(/\s+/g, '');
  return {
    count,
    abn,
    acn: pick('ASICNumber').replace(/\s+/g, ''),
    name: pick('EntityName') || pick('MainTradingName'),
    state: pick('LocationState'),
    status: pick('ABNStatus') || pick('Status'),
    found: count > 0 && /^\d{11}$/.test(abn),
  };
}

// Map a candidate region to an OpenCorporates jurisdiction_code (best-effort; blank = global).
export function ocJurisdiction(region) {
  const r = String(region || '').toUpperCase();
  if (!r) return '';
  const top = r.split('-')[0];
  if (top === 'UK') return 'gb';
  if (top === 'EU') return ''; // EU spans many jurisdictions → search globally
  return top.toLowerCase();
}

// OpenCorporates returns JSON: {result:{num_results, companies:[{company:{...}}]}}.
export function parseOC(payload) {
  const comps = payload?.result?.companies || [];
  const first = comps[0]?.company || comps[0] || {};
  const num = String(first.company_number || '').trim();
  const name = first.name || '';
  const status = first.status || '';
  return {
    count: Number(payload?.result?.num_results || comps.length || 0),
    company_number: num,
    name,
    status,
    jurisdiction: first.jurisdiction_code || '',
    url: first.opencorporates_url || '',
    claim: num ? (name + ' · ' + num + (status ? ' · ' + status : '')) : '',
    found: comps.length > 0 && !!num,
  };
}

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
      case 'ABR': {
        // ABN Lookup "Simple Protocol": HTTP GET with the auth GUID in the query; returns XML.
        if (!env.ABR_API_KEY) throw new Error('not-configured: ABR_API_KEY');
        if (!env.ABR_ENDPOINT) throw new Error('not-configured: ABR_ENDPOINT');
        const base = String(env.ABR_ENDPOINT).replace(/\/+$/, '');
        const method = env.ABR_METHOD || 'ABRSearchByNameAdvancedSimpleProtocol2017';
        const qs = new URLSearchParams({ Name: input.query || '', authenticationGUID: env.ABR_API_KEY, activeABNsOnly: 'Y' });
        const r = await fetchFn(base + '/' + method + '?' + qs.toString(), { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
        return parseAbr(await r.text());
      }
      case 'OC': {
        // OpenCorporates: JSON GET with api_token; optionally filtered by jurisdiction_code.
        if (!env.OPENCORPORATES_API_KEY) throw new Error('not-configured: OPENCORPORATES_API_KEY');
        const base = (env.OPENCORPORATES_ENDPOINT || 'https://api.opencorporates.com/v0.4').replace(/\/+$/, '');
        const qs = new URLSearchParams({ q: input.query || '', api_token: env.OPENCORPORATES_API_KEY, confirmed_only: 'true' });
        const jur = ocJurisdiction(input.region);
        if (jur) qs.set('jurisdiction_code', jur);
        const r = await fetchFn(base + '/companies/search?' + qs.toString(), { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
        if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
        return parseOC(await r.json());
      }
      case 'ASIC': case 'SAILIS': {
        const keyName = name + '_API_KEY';
        if (!env[keyName]) throw new Error('not-configured: ' + keyName);
        if (!env[name + '_ENDPOINT']) throw new Error('not-configured: ' + name + '_ENDPOINT');
        return post(env[name + '_ENDPOINT'], { Authorization: 'Bearer ' + env[keyName] }, input);
      }
      default: throw new Error('no-invoker: ' + name);
    }
  };
}
