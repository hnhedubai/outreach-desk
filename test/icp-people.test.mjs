// Contact Finder discovery locks: merge/dedup, EXA+Firecrawl composer resilience, provider fetchers.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mergePeople, discoverDirectors, exaPeopleSearch, firecrawlTeamScrape} from '../icpPeople.mjs';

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
