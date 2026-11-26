// Contact Finder discovery (EXA + Firecrawl). discoverDirectors merges two injected async sources
// and dedups by name; the provider fetchers hit the real APIs (guarded by env keys, timeout-bounded)
// so an unconfigured source rejects → the composer can treat it as empty. Shapes are heuristic and
// NOT live-verified; the parse is tolerant. Tests inject fakes.
const timeout = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

// Merge multiple [{name,title}] lists, dedup by lowercased name.
export function mergePeople(lists = []) {
  const seen = new Set(), out = [];
  for (const list of lists) for (const p of (list || [])) {
    if (!p || !p.name) continue;
    const key = String(p.name).trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: String(p.name).trim(), title: String(p.title || '').trim() });
  }
  return out;
}

// Compose EXA people-search + Firecrawl team-page scrape into one deduped [{name,title}] list.
export async function discoverDirectors({ exaPeople, firecrawlTeam, company }) {
  const [a, b] = await Promise.all([
    exaPeople ? Promise.resolve(exaPeople(company)).catch(() => []) : [],
    firecrawlTeam ? Promise.resolve(firecrawlTeam(company)).catch(() => []) : [],
  ]);
  return mergePeople([a, b]);
}

// Heuristic: "Jane Doe — Chief Financial Officer at Acme" / "John Roe | Managing Director" → {name,title}.
// Name is the leading segment; title is the next segment (the trailing company is dropped).
function exaToPerson(res) {
  const raw = String((res && (res.title || res.text)) || '');
  const parts = raw.split(/\s+[—|]\s+|\s+at\s+/i);
  const name = (parts[0] || '').trim();
  if (!name) return null;
  return { name, title: (parts[1] || '').trim() };
}

export async function exaPeopleSearch(query, { fetchFn = fetch, env = process.env } = {}) {
  if (!env.EXA_API_KEY) throw new Error('not-configured: EXA_API_KEY');
  const r = await fetchFn('https://api.exa.ai/search', { method: 'POST', signal: timeout(20000), headers: { 'x-api-key': env.EXA_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ query, category: 'people', numResults: 10 }) });
  if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
  const j = await r.json();
  return (j?.results || []).map(exaToPerson).filter(Boolean);
}

export async function firecrawlTeamScrape(company = {}, { fetchFn = fetch, env = process.env } = {}) {
  if (!env.FIRECRAWL_API_KEY) throw new Error('not-configured: FIRECRAWL_API_KEY');
  const host = String(company.domain || '').replace(/^https?:\/\//, '').replace(/^www\./, '');
  if (!host) return [];
  const body = { url: 'https://' + host + '/team', formats: ['markdown'], extract: { schema: { type: 'object', properties: { people: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, title: { type: 'string' } } } } } } } };
  const r = await fetchFn('https://api.firecrawl.dev/v1/scrape', { method: 'POST', signal: timeout(30000), headers: { Authorization: 'Bearer ' + env.FIRECRAWL_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
  const j = await r.json();
  return ((j?.data?.extract?.people) || []).map(p => (p && p.name) ? { name: String(p.name).trim(), title: String(p.title || '').trim() } : null).filter(Boolean);
}
