// Contact Finder discovery locks: merge/dedup, EXA+Firecrawl composer resilience, provider fetchers.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mergePeople, discoverDirectors, exaPeopleSearch, firecrawlTeamScrape, splitName, extractFullEnrichEmail, fullEnrichEmail} from '../icpPeople.mjs';

test('mergePeople dedups by name across lists', () => {
  const m = mergePeople([[{ name: 'Jane Doe', title: 'CFO' }, { name: 'John Roe', title: 'Director' }], [{ name: 'jane doe', title: 'Chief Financial Officer' }]]);
  assert.equal(m.length, 2);
  assert.equal(m[0].name, 'Jane Doe'); // first wins
});

test('discoverDirectors merges both sources and survives one failing', async () => {
  const people = await discoverDirectors({
    company: { domain: 'acme.com' },
    exaPeople: async () => [{ name: 'Jane Doe', title: 'CFO' }],
    firecrawlTeam: async () => { throw new Error('scrape failed'); },
  });
  assert.deepEqual(people, [{ name: 'Jane Doe', title: 'CFO' }]);
});

test('exaPeopleSearch parses result titles and guards on the key', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => ({ results: [{ title: 'Jane Doe — Chief Financial Officer at Acme' }, { title: 'John Roe | Managing Director' }] }) }; };
  const people = await exaPeopleSearch('Acme CFO', { fetchFn, env: { EXA_API_KEY: 'k' } });
  assert.equal(seen.url, 'https://api.exa.ai/search');
  assert.equal(JSON.parse(seen.opts.body).category, 'people');
  assert.deepEqual(people[0], { name: 'Jane Doe', title: 'Chief Financial Officer' });
  assert.equal(people[1].name, 'John Roe');
  assert.equal(people[1].title, 'Managing Director');
  await assert.rejects(() => exaPeopleSearch('x', { fetchFn, env: {} }), /not-configured: EXA_API_KEY/);
});

test('firecrawlTeamScrape returns extracted people and guards on key/domain', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => ({ data: { extract: { people: [{ name: 'Sue Smith', title: 'Director' }] } } }) }; };
  const people = await firecrawlTeamScrape({ domain: 'www.acme.com' }, { fetchFn, env: { FIRECRAWL_API_KEY: 'fk' } });
  assert.equal(seen.url, 'https://api.firecrawl.dev/v1/scrape');
  assert.ok(JSON.parse(seen.opts.body).url === 'https://acme.com/team');
  assert.deepEqual(people, [{ name: 'Sue Smith', title: 'Director' }]);
  assert.deepEqual(await firecrawlTeamScrape({ domain: '' }, { fetchFn, env: { FIRECRAWL_API_KEY: 'fk' } }), []);
  await assert.rejects(() => firecrawlTeamScrape({ domain: 'a.com' }, { fetchFn, env: {} }), /not-configured: FIRECRAWL_API_KEY/);
});

test('splitName + extractFullEnrichEmail parse the documented shapes', () => {
  assert.deepEqual(splitName('Jane Q. Doe'), { first: 'Jane', last: 'Q. Doe' });
  const fin = { status: 'FINISHED', data: [{ contact_info: { most_probable_work_email: { email: 'jane@acme.com', status: 'DELIVERABLE' } } }] };
  assert.deepEqual(extractFullEnrichEmail(fin), { email: 'jane@acme.com', status: 'DELIVERABLE', phone: '', linkedin: '' });
  assert.deepEqual(extractFullEnrichEmail({ status: 'FINISHED', data: [{ contact_info: { work_emails: [{ email: 'a@b.com', status: 'HIGH_PROBABILITY' }] } }] }), { email: 'a@b.com', status: 'HIGH_PROBABILITY', phone: '', linkedin: '' });
});

test('fullEnrichEmail POSTs, polls to FINISHED, returns the work email (1 credit)', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push(url);
    if (opts.method === 'POST') return { ok: true, status: 200, json: async () => ({ enrichment_id: 'e1' }) };
    return { ok: true, status: 200, json: async () => ({ status: 'FINISHED', data: [{ contact_info: { most_probable_work_email: { email: 'jane@acme.com', status: 'DELIVERABLE' } } }] }) };
  };
  const r = await fullEnrichEmail({ firstName: 'Jane', lastName: 'Doe', domain: 'acme.com' }, { fetchFn, env: { FULLENRICH_API_KEY: 'fe' }, sleep: async () => {} });
  assert.equal(r.outcome, 'match');
  assert.equal(r.email, 'jane@acme.com');
  assert.equal(r.verifyStatus, 'DELIVERABLE');
  assert.equal(r.credits, 1);
  assert.ok(calls[0].endsWith('/contact/enrich/bulk'));
  assert.ok(calls[1].includes('/contact/enrich/bulk/e1'));
});

test('fullEnrichEmail keeps polling through in-progress, then returns when FINISHED', async () => {
  let n = 0;
  const fetchFn = async (url, opts) => {
    if (opts.method === 'POST') return { ok: true, status: 200, json: async () => ({ enrichment_id: 'e2' }) };
    n++;
    if (n < 3) return { ok: false, status: 400, json: async () => ({ code: 'error.enrichment.in_progress' }) };
    return { ok: true, status: 200, json: async () => ({ status: 'FINISHED', data: [{ contact_info: { work_emails: [{ email: 'x@y.com', status: 'DELIVERABLE' }] } }] }) };
  };
  const r = await fullEnrichEmail({ firstName: 'A', lastName: 'B', domain: 'y.com' }, { fetchFn, env: { FULLENRICH_API_KEY: 'k' }, maxPolls: 5, sleep: async () => {} });
  assert.equal(r.outcome, 'match');
  assert.equal(r.email, 'x@y.com');
});

test('fullEnrichEmail guards on the key', async () => {
  await assert.rejects(() => fullEnrichEmail({ firstName: 'A', lastName: 'B', domain: 'c.com' }, { fetchFn: async () => ({ ok: true, json: async () => ({}) }), env: {} }), /not-configured: FULLENRICH_API_KEY/);
});

test('fullEnrichEmail requests phones when mobile enabled and uses cost.credits', async () => {
  let postBody;
  const fetchFn = async (url, opts) => {
    if (opts.method === 'POST') { postBody = JSON.parse(opts.body); return { ok: true, status: 200, json: async () => ({ enrichment_id: 'e' }) }; }
    return { ok: true, status: 200, json: async () => ({ status: 'FINISHED', cost: { credits: 11 }, data: [{ contact_info: { most_probable_work_email: { email: 'j@x.com', status: 'DELIVERABLE' }, most_probable_phone: { number: '+1 555 000 1111' } }, profile: { social_profiles: { professional_network: { url: 'https://www.linkedin.com/in/j' } } } }] }) };
  };
  const r = await fullEnrichEmail({ firstName: 'J', lastName: 'D', domain: 'x.com' }, { fetchFn, env: { FULLENRICH_API_KEY: 'k' }, includeMobile: true, sleep: async () => {} });
  assert.ok(postBody.data[0].enrich_fields.includes('contact.phones'));
  assert.equal(r.credits, 11);
  assert.equal(r.phone, '+1 555 000 1111');
  assert.equal(r.linkedin, 'https://www.linkedin.com/in/j');
});

test('fullEnrichEmail honors an explicit cost.credits of 0 (no || coercion) and 0 on a no-match FINISHED', async () => {
  const fetchFor = (payload) => async (url, opts) => opts.method === 'POST'
    ? { ok: true, status: 200, json: async () => ({ enrichment_id: 'e' }) }
    : { ok: true, status: 200, json: async () => payload };
  const zero = await fullEnrichEmail({ firstName: 'J', lastName: 'D', domain: 'x.com' }, { fetchFn: fetchFor({ status: 'FINISHED', cost: { credits: 0 }, data: [{ contact_info: { most_probable_work_email: { email: 'j@x.com', status: 'DELIVERABLE' } } }] }), env: { FULLENRICH_API_KEY: 'k' }, sleep: async () => {} });
  assert.equal(zero.credits, 0, 'explicit 0 must not be coerced to 1');
  assert.equal(zero.outcome, 'match');
  const nomatch = await fullEnrichEmail({ firstName: 'J', lastName: 'D', domain: 'x.com' }, { fetchFn: fetchFor({ status: 'FINISHED', data: [{ contact_info: {} }] }), env: { FULLENRICH_API_KEY: 'k' }, sleep: async () => {} });
  assert.equal(nomatch.outcome, 'no_result');
  assert.equal(nomatch.credits, 0, 'no email found on FINISHED → no inferred credit');
});
