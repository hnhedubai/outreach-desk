// Step 4b locks: real invokers behind an injected fetch — configured calls, not-configured guards.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createInvoker, parseAbr, parseOC, parseCH, parseSirene, parseGbiz, parseFylings, parseCIPC, parseCAC, parseBRS, parseRGD, parseBRELA, fyCountry, ocJurisdiction} from '../icpInvoke.mjs';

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

const ABR_XML = '<?xml version="1.0"?><ABNSearchResponse><Query/><numberOfRecords>1</numberOfRecords><ListRecords><BusinessName><ABN>51 824 753 556</ABN><EntityName>APPLE INC</EntityName><ASICNumber></ASICNumber><MainTradingName>APPLE</MainTradingName><MainBusinessLocation><LocationState>NSW</LocationState></MainBusinessLocation><ABNStatus>Active</ABNStatus><Score>100</Score></BusinessName></ListRecords></ABNSearchResponse>';

test('parseAbr extracts and normalizes the first record from ABN Lookup XML', () => {
  const r = parseAbr(ABR_XML);
  assert.equal(r.abn, '51824753556'); // spaces stripped
  assert.equal(r.name, 'APPLE INC');
  assert.equal(r.state, 'NSW');
  assert.equal(r.status, 'Active');
  assert.equal(r.count, 1);
  assert.equal(r.found, true);
  // Empty result → not found.
  assert.equal(parseAbr('<ABNSearchResponse><numberOfRecords>0</numberOfRecords></ABNSearchResponse>').found, false);
});

test('ABR uses the Simple-Protocol GET with the auth GUID and parses XML', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, text: async () => ABR_XML }; };
  const invoke = createInvoker({ env: { ABR_API_KEY: 'guid-123', ABR_ENDPOINT: 'https://abr.business.gov.au/abrxmlsearch/AbrXmlSearch.asmx' }, fetchFn });
  const r = await invoke('ABR', { query: 'Apple Inc' });
  assert.equal(seen.opts.method, 'GET');
  assert.ok(seen.url.includes('ABRSearchByNameAdvancedSimpleProtocol2017'));
  assert.ok(seen.url.includes('authenticationGUID=guid-123'));
  assert.equal(r.abn, '51824753556');
  assert.equal(r.found, true);
});

test('ABR without a key or endpoint is not-configured (refunds)', async () => {
  const noKey = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => noKey('ABR', { query: 'x' }), /not-configured: ABR_API_KEY/);
  const noUrl = createInvoker({ env: { ABR_API_KEY: 'g' }, fetchFn: okFetch({}) });
  await assert.rejects(() => noUrl('ABR', { query: 'x' }), /not-configured: ABR_ENDPOINT/);
});

const OC_JSON = { result: { num_results: 1, companies: [{ company: { name: 'ACME LLC', company_number: '1234-5678', jurisdiction_code: 'us-de', status: 'Active', opencorporates_url: 'https://opencorporates.com/companies/us-de/1234-5678' } }] } };

test('ocJurisdiction maps regions to OpenCorporates codes', () => {
  assert.equal(ocJurisdiction('UK'), 'gb');
  assert.equal(ocJurisdiction('GB'), 'gb');
  assert.equal(ocJurisdiction('US-DELAWARE'), 'us');
  assert.equal(ocJurisdiction('CA'), 'ca');
  assert.equal(ocJurisdiction('EU'), '');
  assert.equal(ocJurisdiction(''), '');
});

test('parseOC extracts the first company and normalizes found', () => {
  const r = parseOC(OC_JSON);
  assert.equal(r.company_number, '1234-5678');
  assert.equal(r.name, 'ACME LLC');
  assert.equal(r.status, 'Active');
  assert.equal(r.jurisdiction, 'us-de');
  assert.equal(r.count, 1);
  assert.equal(r.found, true);
  assert.match(r.claim, /ACME LLC · 1234-5678/);
  assert.equal(parseOC({ result: { num_results: 0, companies: [] } }).found, false);
});

test('OC uses a JSON GET with api_token + jurisdiction and parses the result', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => OC_JSON }; };
  const invoke = createInvoker({ env: { OPENCORPORATES_API_KEY: 'tok' }, fetchFn });
  const r = await invoke('OC', { query: 'Acme', region: 'US' });
  assert.equal(seen.opts.method, 'GET');
  assert.ok(seen.url.includes('/companies/search?'));
  assert.ok(seen.url.includes('api_token=tok'));
  assert.ok(seen.url.includes('jurisdiction_code=us'));
  assert.equal(r.company_number, '1234-5678');
  assert.equal(r.found, true);
});

test('OC without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('OC', { query: 'x' }), /not-configured: OPENCORPORATES_API_KEY/);
});

const CH_JSON = { hits: 1, items: [{ company_name: 'ACME LTD', company_number: '01234567', company_status: 'active' }] };
const SIRENE_JSON = { total: 1, hits: { total: 1, hits: [{ siren: '123456782', uniteLegal: { denominationUniteLegale: 'ACME SARL', etatAdministratifUniteLegale: { code: 'A' } } }] } };

test('parseCH / parseSirene extract the first company + normalize to company_number', () => {
  const ch = parseCH(CH_JSON);
  assert.equal(ch.company_number, '01234567'); assert.equal(ch.name, 'ACME LTD'); assert.equal(ch.status, 'active'); assert.equal(ch.found, true);
  const s = parseSirene(SIRENE_JSON);
  assert.equal(s.company_number, '123456782'); assert.equal(s.name, 'ACME SARL'); assert.equal(s.status, 'A'); assert.equal(s.found, true);
  assert.equal(parseCH({ items: [] }).found, false);
  assert.equal(parseSirene({ hits: { hits: [] } }).found, false);
});

test('COMPANIES_HOUSE uses HTTP Basic auth on the search endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => CH_JSON }; };
  const invoke = createInvoker({ env: { COMPANIES_HOUSE_API_KEY: 'chkey' }, fetchFn });
  const r = await invoke('COMPANIES_HOUSE', { query: 'Acme Ltd' });
  assert.ok(seen.url.includes('/search/companies?'));
  assert.ok(seen.url.includes('q=Acme'));
  assert.equal(seen.opts.headers.Authorization, 'Basic ' + Buffer.from('chkey:').toString('base64'));
  assert.equal(r.company_number, '01234567');
});

test('SIRENE uses a Bearer token on the unitesLegal endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => SIRENE_JSON }; };
  const invoke = createInvoker({ env: { SIRENE_API_KEY: 'sirtok' }, fetchFn });
  const r = await invoke('SIRENE', { query: 'Acme SARL' });
  assert.ok(seen.url.includes('/unitesLegal?'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer sirtok');
  assert.equal(r.company_number, '123456782');
});

test('COMPANIES_HOUSE and SIRENE without keys are not-configured (refund)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('COMPANIES_HOUSE', { query: 'x' }), /not-configured: COMPANIES_HOUSE_API_KEY/);
  await assert.rejects(() => invoke('SIRENE', { query: 'x' }), /not-configured: SIRENE/);
});

const GBIZ_XML = '<hojin-list-response><result-count>1</result-count><hojin-info><hojin-gaiyo><kojin-bango>123456789012</kojin-bango><hojin-meiji>ACME KK</hojin-meiji><kigyo-jotai>0</kigyo-jotai></hojin-gaiyo></hojin-info></hojin-list-response>';

test('parseGbiz extracts the 12-digit corporate number from gBizINFO XML', () => {
  const r = parseGbiz(GBIZ_XML);
  assert.equal(r.company_number, '123456789012');
  assert.equal(r.name, 'ACME KK');
  assert.equal(r.status, '0');
  assert.equal(r.count, 1);
  assert.equal(r.found, true);
  assert.equal(parseGbiz('<hojin-list-response><result-count>0</result-count></hojin-list-response>').found, false);
});

test('GBIZINFO uses a GET with access_token and parses XML', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, text: async () => GBIZ_XML }; };
  const invoke = createInvoker({ env: { GBIZINFO_API_KEY: 'tok' }, fetchFn });
  const r = await invoke('GBIZINFO', { query: 'Acme KK' });
  assert.equal(seen.opts.method, 'GET');
  assert.ok(seen.url.includes('/hojin-list?'));
  assert.ok(seen.url.includes('access_token=tok'));
  assert.equal(r.company_number, '123456789012');
});

test('GBIZINFO without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('GBIZINFO', { query: 'x' }), /not-configured: GBIZINFO_API_KEY/);
});

const FYLINGS_JSON = { count: 1, results: [{ legal_name: 'DANGOTE CEMENT PLC', registration_no: '208767', country: 'NG', status: 'active', source: 'CAC', source_url: 'https://www.cac.gov.ng' }] };

test('fyCountry extracts an ISO-2 code from a region', () => {
  assert.equal(fyCountry('NG'), 'NG');
  assert.equal(fyCountry('ZA-WA'), 'ZA');
  assert.equal(fyCountry(''), '');
  assert.equal(fyCountry('NIGERIA'), ''); // not a 2-letter code → no country filter
});

test('parseFylings extracts the first company + registration number', () => {
  const r = parseFylings(FYLINGS_JSON);
  assert.equal(r.company_number, '208767');
  assert.equal(r.name, 'DANGOTE CEMENT PLC');
  assert.equal(r.jurisdiction, 'ng');
  assert.equal(r.count, 1);
  assert.equal(r.found, true);
  assert.equal(parseFylings({ count: 0, results: [] }).found, false);
});

test('FYLINGS uses a Bearer GET with country scope and parses JSON', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => FYLINGS_JSON }; };
  const invoke = createInvoker({ env: { FYLINGS_API_KEY: 'fk' }, fetchFn });
  const r = await invoke('FYLINGS', { query: 'Dangote', region: 'NG' });
  assert.ok(seen.url.includes('/v1/search?'));
  assert.ok(seen.url.includes('country=NG'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer fk');
  assert.equal(r.company_number, '208767');
});

test('FYLINGS without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('FYLINGS', { query: 'x' }), /not-configured: FYLINGS_API_KEY/);
});

const CIPC_JSON = { data: [{ companyName: 'KAROO FREIGHT (PTY) LTD', companyRegistrationNumber: '2019/482113/07', status: 'In Business' }] };

test('parseCIPC tolerates list and single-object shapes', () => {
  const r = parseCIPC(CIPC_JSON);
  assert.equal(r.company_number, '2019/482113/07');
  assert.equal(r.name, 'KAROO FREIGHT (PTY) LTD');
  assert.equal(r.status, 'In Business');
  assert.equal(r.jurisdiction, 'za');
  assert.equal(r.found, true);
  // Single-object shape also parses.
  assert.equal(parseCIPC({ companyName: 'X', companyRegistrationNumber: '99/1' }).company_number, '99/1');
  assert.equal(parseCIPC({ data: [] }).found, false);
});

test('CIPC uses a Bearer GET on the search endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => CIPC_JSON }; };
  const invoke = createInvoker({ env: { CIPC_API_KEY: 'ck' }, fetchFn });
  const r = await invoke('CIPC', { query: 'Karoo Freight' });
  assert.ok(seen.url.includes('/companies/search?'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer ck');
  assert.equal(r.company_number, '2019/482113/07');
});

test('CIPC without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('CIPC', { query: 'x' }), /not-configured: CIPC/);
});

const CAC_JSON = { data: [{ rc_number: '200004', approved_name: 'NOMO MICROFINANCE BANK LIMITED', status: 'Active' }] };

test('parseCAC tolerates rc_number/approved_name and rcNumber/companyName shapes', () => {
  const r = parseCAC(CAC_JSON);
  assert.equal(r.company_number, '200004');
  assert.equal(r.name, 'NOMO MICROFINANCE BANK LIMITED');
  assert.equal(r.jurisdiction, 'ng');
  assert.equal(r.found, true);
  assert.equal(parseCAC({ rcNumber: 'RC-1', companyName: 'X' }).company_number, 'RC-1');
  assert.equal(parseCAC({ data: [] }).found, false);
});

test('CAC uses a Bearer GET on the search endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => CAC_JSON }; };
  const invoke = createInvoker({ env: { CAC_API_KEY: 'nk' }, fetchFn });
  const r = await invoke('CAC', { query: 'Nomo' });
  assert.ok(seen.url.includes('/companies/search?'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer nk');
  assert.equal(r.company_number, '200004');
});

test('CAC without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('CAC', { query: 'x' }), /not-configured: CAC/);
});

test('SIRENE exchanges app key+secret for an OAuth token (cached) then calls the API', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    if (url === 'https://api.insee.fr/token') {
      assert.equal(opts.method, 'POST');
      assert.match(opts.body, /grant_type=client_credentials/);
      assert.equal(opts.headers.Authorization, 'Basic ' + Buffer.from('ak:as').toString('base64'));
      return { ok: true, status: 200, json: async () => ({ access_token: 'AT', expires_in: 3600 }) };
    }
    return { ok: true, status: 200, json: async () => SIRENE_JSON };
  };
  const invoke = createInvoker({ env: { SIRENE_APP_KEY: 'ak', SIRENE_APP_SECRET: 'as' }, fetchFn });
  const r = await invoke('SIRENE', { query: 'Acme SARL' });
  assert.equal(r.company_number, '123456782');
  assert.equal(calls[0].url, 'https://api.insee.fr/token');
  assert.ok(calls[1].url.includes('/unitesLegal'));
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer AT');
  await invoke('SIRENE', { query: 'Acme SARL' }); // second call reuses the cached token
  assert.equal(calls.filter(c => c.url === 'https://api.insee.fr/token').length, 1);
});

test('CIPC with app key+secret but no token URL requires CIPC_TOKEN_URL', async () => {
  const invoke = createInvoker({ env: { CIPC_APP_KEY: 'k', CIPC_APP_SECRET: 's' }, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('CIPC', { query: 'x' }), /not-configured: CIPC_TOKEN_URL/);
});

test('CIPC exchanges app key+secret via a configured token URL', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    if (url === 'https://cipc.example/token') return { ok: true, status: 200, json: async () => ({ access_token: 'CT', expires_in: 3600 }) };
    return { ok: true, status: 200, json: async () => CIPC_JSON };
  };
  const invoke = createInvoker({ env: { CIPC_APP_KEY: 'ck', CIPC_APP_SECRET: 'cs', CIPC_TOKEN_URL: 'https://cipc.example/token' }, fetchFn });
  const r = await invoke('CIPC', { query: 'Karoo' });
  assert.equal(calls[0].url, 'https://cipc.example/token');
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer CT');
  assert.equal(r.company_number, '2019/482113/07');
});

const BRS_JSON = { data: [{ companyNumber: 'CPR-12345', companyName: 'SAFARICOM PLC', status: 'Active' }] };

test('parseBRS tolerates list and single-object shapes', () => {
  const r = parseBRS(BRS_JSON);
  assert.equal(r.company_number, 'CPR-12345');
  assert.equal(r.name, 'SAFARICOM PLC');
  assert.equal(r.jurisdiction, 'ke');
  assert.equal(r.found, true);
  assert.equal(parseBRS({ registrationNumber: 'RN-9', name: 'X' }).company_number, 'RN-9');
  assert.equal(parseBRS({ data: [] }).found, false);
});

test('BRS uses a Bearer GET on the search endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => BRS_JSON }; };
  const invoke = createInvoker({ env: { BRS_API_KEY: 'bk' }, fetchFn });
  const r = await invoke('BRS', { query: 'Safaricom' });
  assert.ok(seen.url.includes('/companies/search?'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer bk');
  assert.equal(r.company_number, 'CPR-12345');
});

test('BRS without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('BRS', { query: 'x' }), /not-configured: BRS/);
});

const RGD_JSON = { data: [{ registrationNumber: 'CS-12345', companyName: 'MTN GHANA', status: 'Active' }] };

test('parseRGD tolerates list and single-object shapes', () => {
  const r = parseRGD(RGD_JSON);
  assert.equal(r.company_number, 'CS-12345');
  assert.equal(r.name, 'MTN GHANA');
  assert.equal(r.jurisdiction, 'gh');
  assert.equal(r.found, true);
  assert.equal(parseRGD({ companyNumber: 'CN-9', name: 'X' }).company_number, 'CN-9');
  assert.equal(parseRGD({ data: [] }).found, false);
});

test('RGD uses a Bearer GET on the search endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => RGD_JSON }; };
  const invoke = createInvoker({ env: { RGD_API_KEY: 'gk' }, fetchFn });
  const r = await invoke('RGD', { query: 'MTN Ghana' });
  assert.ok(seen.url.includes('/companies/search?'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer gk');
  assert.equal(r.company_number, 'CS-12345');
});

test('RGD without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('RGD', { query: 'x' }), /not-configured: RGD/);
});

const BRELA_JSON = { data: [{ companyNumber: 'BRELA-112233', companyName: 'CRDB BANK', status: 'Active' }] };

test('parseBRELA tolerates list and single-object shapes', () => {
  const r = parseBRELA(BRELA_JSON);
  assert.equal(r.company_number, 'BRELA-112233');
  assert.equal(r.name, 'CRDB BANK');
  assert.equal(r.jurisdiction, 'tz');
  assert.equal(r.found, true);
  assert.equal(parseBRELA({ registrationNumber: 'RN-9', name: 'X' }).company_number, 'RN-9');
  assert.equal(parseBRELA({ data: [] }).found, false);
});

test('BRELA uses a Bearer GET on the search endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => BRELA_JSON }; };
  const invoke = createInvoker({ env: { BRELA_API_KEY: 'tk' }, fetchFn });
  const r = await invoke('BRELA', { query: 'CRDB' });
  assert.ok(seen.url.includes('/companies/search?'));
  assert.equal(seen.opts.headers.Authorization, 'Bearer tk');
  assert.equal(r.company_number, 'BRELA-112233');
});

test('BRELA without a key is not-configured (refunds)', async () => {
  const invoke = createInvoker({ env: {}, fetchFn: okFetch({}) });
  await assert.rejects(() => invoke('BRELA', { query: 'x' }), /not-configured: BRELA/);
});
