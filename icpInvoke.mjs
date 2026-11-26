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

// Companies House (UK): JSON search → {items:[{company_name, company_number, company_status}]}.
export function parseCH(payload) {
  const items = payload?.items || [];
  const first = items[0] || {};
  const num = String(first.company_number || '').trim();
  return {
    count: Number(payload?.hits || items.length || 0),
    company_number: num,
    name: first.company_name || '',
    status: first.company_status || '',
    jurisdiction: 'gb',
    url: '',
    claim: num ? (first.company_name + ' · ' + num + (first.company_status ? ' · ' + first.company_status : '')) : '',
    found: items.length > 0 && !!num,
  };
}

// SIRENE (France, INSEE): JSON → {hits:{hits:[{siren, uniteLegal:{denominationUniteLegale, etatAdministratifUniteLegale:{code}}}]}}.
export function parseSirene(payload) {
  const hits = payload?.hits?.hits || [];
  const first = hits[0] || {};
  const ul = first.uniteLegal || first || {};
  const siren = String(first.siren || ul.siren || '').trim();
  const status = (ul.etatAdministratifUniteLegale && ul.etatAdministratifUniteLegale.code) || ul.etatAdministratifUniteLegale || '';
  return {
    count: Number(payload?.total || payload?.hits?.total || hits.length || 0),
    company_number: siren,
    name: ul.denominationUniteLegale || ul.nomComplet1 || '',
    status,
    jurisdiction: 'fr',
    url: '',
    claim: siren ? ((ul.denominationUniteLegale || '') + ' · ' + siren) : '',
    found: hits.length > 0 && !!siren,
  };
}

// gBizINFO (Japan, METI) returns XML. Element names come from their schema, so this parser is
// tolerant across the known tag variants; found requires a 12-digit corporate number (法人番号).
export function parseGbiz(xml) {
  const s = String(xml || '');
  const blocks = s.split(/<hojin-info>/i).slice(1);
  const block = blocks[0] || s;
  const pick = (...tags) => { for (const t of tags) { const m = block.match(new RegExp('<' + t + '[^>]*>([^<]*)</' + t + '>', 'i')); if (m) return m[1].trim(); } return ''; };
  const num = pick('kojin-bango', 'houjin-bango', 'corporate-number', '法人番号').replace(/\s+/g, '');
  const name = pick('hojin-meiji', '主体名', 'hojin-gaiyo-name', 'name');
  const status = pick('kigyo-jotai', '企業状況', 'status');
  const count = Number((s.match(/<result-count[^>]*>\s*(\d+)/i) || [])[1] || blocks.length || 0);
  return { count, company_number: num, name, status, jurisdiction: 'jp', url: '', claim: num ? (name + ' · ' + num) : '', found: /^\d{12}$/.test(num) };
}

// Fylings (pan-African KYB registry aggregator): ISO-2 country code from a region string.
export function fyCountry(region) {
  const top = String(region || '').toUpperCase().split('-')[0];
  return /^[A-Z]{2}$/.test(top) ? top : '';
}

// Fylings /v1/search → {count, results:[{legal_name, registration_no, country, status, source_url}]}.
export function parseFylings(payload) {
  const results = payload?.results || payload?.data || [];
  const first = results[0] || {};
  const num = String(first.registration_no || '').trim();
  return {
    count: Number(payload?.count || results.length || 0),
    company_number: num,
    name: first.legal_name || first.name || '',
    status: first.status || '',
    jurisdiction: String(first.country || '').toLowerCase(),
    url: first.source_url || '',
    claim: num ? ((first.legal_name || '') + ' · ' + num + (first.status ? ' · ' + first.status : '')) : '',
    found: results.length > 0 && !!num,
  };
}

// CIPC (South Africa): OAuth2 bearer token (pre-minted via env, like SIRENE); JSON company record.
// Response shape varies by endpoint, so this is tolerant across the known field aliases.
export function parseCIPC(payload) {
  const arr = Array.isArray(payload) ? payload : (payload?.data || payload?.companies || payload?.results || payload?.item || (payload?.companyName ? [payload] : []));
  const first = arr[0] || {};
  const num = String(first.companyRegistrationNumber || first.registrationNumber || first.RegistrationNumber || first.companyNumber || '').trim();
  const name = first.companyName || first.name || first.Name || '';
  const status = first.status || first.companyStatus || first.Status || '';
  return { count: arr.length, company_number: num, name, status, jurisdiction: 'za', url: '', claim: num ? (name + ' · ' + num) : '', found: !!num };
}

// CAC (Nigeria): OAuth/bearer token; JSON company record. Field names differ across the official
// VAS API and integrators (Mono uses rc_number/approved_name; CAC VAS uses rcNumber), so tolerant.
export function parseCAC(payload) {
  const arr = Array.isArray(payload) ? payload : (payload?.data || payload?.companies || payload?.results || payload?.item || ((payload?.rcNumber || payload?.rc_number || payload?.companyName || payload?.approved_name) ? [payload] : []));
  const first = arr[0] || {};
  const num = String(first.rcNumber || first.rc_number || first.companyNumber || first.registrationNumber || first.cacNumber || '').trim();
  const name = first.companyName || first.approved_name || first.name || '';
  const status = first.status || first.companyStatus || '';
  return { count: arr.length, company_number: num, name, status, jurisdiction: 'ng', url: '', claim: num ? (name + ' · ' + num) : '', found: !!num };
}

// OAuth2 client-credentials token exchange, shared by SIRENE/CIPC/CAC. Tokens are cached per
// (source:clientId) until ~60s before expiry so repeated calls don't re-auth. `authStyle` is 'basic'
// (credentials in an Authorization header — INSEE/SIRENE) or 'body' (credentials in the form body).
const oauthCache = new Map();
async function oauthClientToken({ cacheKey, tokenUrl, clientId, clientSecret, authStyle = 'basic', scope = '', fetchFn, timeoutMs }) {
  const hit = oauthCache.get(cacheKey);
  if (hit && hit.exp > Date.now() + 30_000) return hit.token;
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (scope) body.set('scope', scope);
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (authStyle === 'body') { body.set('client_id', clientId); body.set('client_secret', clientSecret); }
  else headers.Authorization = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
  const r = await fetchFn(tokenUrl, { method: 'POST', headers, body: body.toString(), signal: AbortSignal.timeout(timeoutMs) });
  if (!r || !r.ok) throw new Error('oauth-token HTTP ' + (r && r.status));
  const j = await r.json().catch(() => null);
  if (!j || !j.access_token) throw new Error('oauth-token missing access_token');
  oauthCache.set(cacheKey, { token: j.access_token, exp: Date.now() + Math.max(60, (Number(j.expires_in) || 3600) - 60) * 1000 });
  return j.access_token;
}

// Kenya BRS (Business Registration Service): JSON company record. Endpoint/field names vary by the
// BRS developer portal, so this is tolerant across the known aliases.
export function parseBRS(payload) {
  const arr = Array.isArray(payload) ? payload : (payload?.data || payload?.companies || payload?.results || payload?.item || ((payload?.companyNumber || payload?.registrationNumber || payload?.companyName || payload?.name) ? [payload] : []));
  const first = arr[0] || {};
  const num = String(first.companyNumber || first.registrationNumber || first.regNumber || first.crNumber || first.number || '').trim();
  const name = first.companyName || first.name || '';
  const status = first.status || first.companyStatus || first.entityStatus || '';
  return { count: arr.length, company_number: num, name, status, jurisdiction: 'ke', url: '', claim: num ? (name + ' · ' + num) : '', found: !!num };
}

// Ghana ORC/RGD (Office of the Registrar of Companies): JSON company record. Endpoint/field names
// vary by the RGD developer portal, so this is tolerant across the known aliases.
export function parseRGD(payload) {
  const arr = Array.isArray(payload) ? payload : (payload?.data || payload?.companies || payload?.results || payload?.item || ((payload?.registrationNumber || payload?.companyNumber || payload?.rcNumber || payload?.companyName || payload?.name) ? [payload] : []));
  const first = arr[0] || {};
  const num = String(first.registrationNumber || first.companyNumber || first.rcNumber || first.businessNumber || first.number || '').trim();
  const name = first.companyName || first.name || first.tradeName || '';
  const status = first.status || first.companyStatus || first.entityStatus || '';
  return { count: arr.length, company_number: num, name, status, jurisdiction: 'gh', url: '', claim: num ? (name + ' · ' + num) : '', found: !!num };
}

// Tanzania BRELA (Business Registrations and Licensing Agency): JSON company record. Endpoint/field
// names vary by the BRELA eSearch/eService portal, so this is tolerant across the known aliases.
export function parseBRELA(payload) {
  const arr = Array.isArray(payload) ? payload : (payload?.data || payload?.companies || payload?.results || payload?.item || ((payload?.companyNumber || payload?.registrationNumber || payload?.businessRegistrationNumber || payload?.companyName || payload?.name) ? [payload] : []));
  const first = arr[0] || {};
  const num = String(first.companyNumber || first.registrationNumber || first.businessRegistrationNumber || first.brelaNumber || first.crn || first.number || '').trim();
  const name = first.companyName || first.name || first.businessName || '';
  const status = first.status || first.companyStatus || first.entityStatus || '';
  return { count: arr.length, company_number: num, name, status, jurisdiction: 'tz', url: '', claim: num ? (name + ' · ' + num) : '', found: !!num };
}

export function createInvoker({ fetchFn = fetch, env = process.env, timeoutMs = 20000 } = {}) {
  // A hung provider would stall the worker callback and trigger QStash retries; bound every call.
  async function post(url, headers, body) { return json(await fetchFn(url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })); }
  // Resolve a bearer token for an OAuth source: app key+secret → exchange, else a pre-minted <NAME>_API_KEY.
  async function bearer(NAME, defaults = {}) {
    const appKey = env[`${NAME}_APP_KEY`], appSecret = env[`${NAME}_APP_SECRET`], preset = env[`${NAME}_API_KEY`];
    if (appKey && appSecret) {
      const tokenUrl = env[`${NAME}_TOKEN_URL`] || defaults.tokenUrl;
      if (!tokenUrl) throw new Error('not-configured: ' + `${NAME}_TOKEN_URL`);
      return oauthClientToken({ cacheKey: NAME + ':' + appKey, tokenUrl, clientId: appKey, clientSecret: appSecret, authStyle: env[`${NAME}_AUTH_STYLE`] || defaults.authStyle || 'basic', scope: env[`${NAME}_SCOPE`] || defaults.scope || '', fetchFn, timeoutMs });
    }
    if (preset) return preset;
    throw new Error('not-configured: ' + `${NAME}_APP_KEY+${NAME}_APP_SECRET or ${NAME}_API_KEY`);
  }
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
      case 'COMPANIES_HOUSE': {
        // Companies House: HTTP Basic (api_key as username, blank password), JSON search.
        if (!env.COMPANIES_HOUSE_API_KEY) throw new Error('not-configured: COMPANIES_HOUSE_API_KEY');
        const chBase = (env.COMPANIES_HOUSE_ENDPOINT || 'https://api.company-information.service.gov.uk').replace(/\/+$/, '');
        const chAuth = 'Basic ' + Buffer.from(env.COMPANIES_HOUSE_API_KEY + ':').toString('base64');
        const chR = await fetchFn(chBase + '/search/companies?' + new URLSearchParams({ q: input.query || '' }).toString(), { method: 'GET', headers: { Authorization: chAuth }, signal: AbortSignal.timeout(timeoutMs) });
        if (!chR || !chR.ok) throw new Error('HTTP ' + (chR && chR.status));
        return parseCH(await chR.json());
      }
      case 'SIRENE': {
        // SIRENE (INSEE): OAuth2 app key+secret → token (INSEE token endpoint), or a pre-minted bearer.
        const sToken = await bearer('SIRENE', { tokenUrl: 'https://api.insee.fr/token' });
        const sBase = (env.SIRENE_ENDPOINT || 'https://api.insee.fr/entreprises/sirene/V3.11').replace(/\/+$/, '');
        const sQ = 'uniteLegalUniteLegaleDenominationUniteLegale:"' + String(input.query || '').replace(/["\\]/g, '') + '"';
        const sR = await fetchFn(sBase + '/unitesLegal?' + new URLSearchParams({ q: sQ, nombre: '1' }).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + sToken }, signal: AbortSignal.timeout(timeoutMs) });
        if (!sR || !sR.ok) throw new Error('HTTP ' + (sR && sR.status));
        return parseSirene(await sR.json());
      }
      case 'GBIZINFO': {
        // gBizINFO: HTTP GET with access_token in the query; returns XML.
        if (!env.GBIZINFO_API_KEY) throw new Error('not-configured: GBIZINFO_API_KEY');
        const gBase = (env.GBIZINFO_ENDPOINT || 'https://info.gbiz.go.jp/hojin/v2').replace(/\/+$/, '');
        const gR = await fetchFn(gBase + '/hojin-list?' + new URLSearchParams({ name: input.query || '', access_token: env.GBIZINFO_API_KEY }).toString(), { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
        if (!gR || !gR.ok) throw new Error('HTTP ' + (gR && gR.status));
        return parseGbiz(await gR.text());
      }
      case 'FYLINGS': {
        // Fylings: Bearer token, JSON search; scoped to a country when the region provides one.
        if (!env.FYLINGS_API_KEY) throw new Error('not-configured: FYLINGS_API_KEY');
        const fBase = (env.FYLINGS_ENDPOINT || 'https://www.fylings.com/api').replace(/\/+$/, '');
        const fParams = { q: input.query || '' };
        const cc = fyCountry(input.region);
        if (cc) fParams.country = cc;
        const fR = await fetchFn(fBase + '/v1/search?' + new URLSearchParams(fParams).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + env.FYLINGS_API_KEY }, signal: AbortSignal.timeout(timeoutMs) });
        if (!fR || !fR.ok) throw new Error('HTTP ' + (fR && fR.status));
        return parseFylings(await fR.json());
      }
      case 'CIPC': {
        // CIPC (South Africa): OAuth2 app key+secret (requires CIPC_TOKEN_URL — endpoint varies by
        // the CIPC developer portal/integrator), or a pre-minted CIPC_API_KEY bearer. JSON search.
        const cToken = await bearer('CIPC');
        const cBase = (env.CIPC_ENDPOINT || 'https://api.cipc.co.za').replace(/\/+$/, '');
        const cR = await fetchFn(cBase + '/companies/search?' + new URLSearchParams({ q: input.query || '' }).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + cToken }, signal: AbortSignal.timeout(timeoutMs) });
        if (!cR || !cR.ok) throw new Error('HTTP ' + (cR && cR.status));
        return parseCIPC(await cR.json());
      }
      case 'CAC': {
        // CAC (Nigeria): OAuth2 app key+secret (requires CAC_TOKEN_URL — official VAS vs integrators
        // differ), or a pre-minted CAC_API_KEY bearer. JSON company search.
        const nToken = await bearer('CAC');
        const nBase = (env.CAC_ENDPOINT || 'https://api.cac.gov.ng').replace(/\/+$/, '');
        const nR = await fetchFn(nBase + '/companies/search?' + new URLSearchParams({ q: input.query || '' }).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + nToken }, signal: AbortSignal.timeout(timeoutMs) });
        if (!nR || !nR.ok) throw new Error('HTTP ' + (nR && nR.status));
        return parseCAC(await nR.json());
      }
      case 'BRS': {
        // Kenya BRS: bearer token (BRS_API_KEY) or OAuth app-credentials (needs BRS_TOKEN_URL). JSON search.
        const bToken = await bearer('BRS');
        const bBase = (env.BRS_ENDPOINT || 'https://brs.ecitizen.go.ke/api').replace(/\/+$/, '');
        const bR = await fetchFn(bBase + '/companies/search?' + new URLSearchParams({ q: input.query || '' }).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + bToken }, signal: AbortSignal.timeout(timeoutMs) });
        if (!bR || !bR.ok) throw new Error('HTTP ' + (bR && bR.status));
        return parseBRS(await bR.json());
      }
      case 'RGD': {
        // Ghana ORC/RGD: bearer token (RGD_API_KEY) or OAuth app-credentials (needs RGD_TOKEN_URL). JSON search.
        const gToken = await bearer('RGD');
        const gBase = (env.RGD_ENDPOINT || 'https://orc.gov.gh/api').replace(/\/+$/, '');
        const gR = await fetchFn(gBase + '/companies/search?' + new URLSearchParams({ q: input.query || '' }).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + gToken }, signal: AbortSignal.timeout(timeoutMs) });
        if (!gR || !gR.ok) throw new Error('HTTP ' + (gR && gR.status));
        return parseRGD(await gR.json());
      }
      case 'BRELA': {
        // Tanzania BRELA: bearer token (BRELA_API_KEY) or OAuth app-credentials (needs BRELA_TOKEN_URL). JSON search.
        const tToken = await bearer('BRELA');
        const tBase = (env.BRELA_ENDPOINT || 'https://eserv.brela.go.tz/api').replace(/\/+$/, '');
        const tR = await fetchFn(tBase + '/companies/search?' + new URLSearchParams({ q: input.query || '' }).toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + tToken }, signal: AbortSignal.timeout(timeoutMs) });
        if (!tR || !tR.ok) throw new Error('HTTP ' + (tR && tR.status));
        return parseBRELA(await tR.json());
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
