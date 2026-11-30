// Contact Finder discovery (EXA + Firecrawl). discoverDirectors merges two injected async sources
// and dedups by name; the provider fetchers hit the real APIs (guarded by env keys, timeout-bounded)
// so an unconfigured source rejects → the composer can treat it as empty. Shapes are heuristic and
// NOT live-verified; the parse is tolerant. Tests inject fakes.
const timeout = (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

// Split a full name into first/last (FullEnrich needs first_name + last_name).
export function splitName(full = '') {
  const p = String(full || '').trim().split(/\s+/);
  return { first: p[0] || '', last: p.slice(1).join(' ') };
}

// Extract the best work email (+ LinkedIn, + optional mobile) from a FullEnrich GET result.
export function extractFullEnrichEmail(j) {
  const rec = (j?.data || [])[0];
  const ci = rec?.contact_info || {};
  const mp = ci.most_probable_work_email || {};
  const email = mp.email || (Array.isArray(ci.work_emails) ? (ci.work_emails[0]?.email || '') : '');
  const phone = ci.most_probable_phone?.number || (Array.isArray(ci.phones) ? (ci.phones[0]?.number || '') : '');
  const linkedin = rec?.profile?.social_profiles?.professional_network?.url || '';
  return { email: String(email || '').trim(), status: String(mp.status || (ci.work_emails?.[0]?.status) || '').trim(), phone: String(phone || '').trim(), linkedin: String(linkedin || '').trim() };
}

// FullEnrich Enrich API: POST bulk (work email 1 cr; +10 if mobile requested) → poll GET until FINISHED.
// Webhook is their recommended path; for on-demand single lookups we poll a few times. Credits come from
// the result's cost.credits when present (falls back to 1).
export async function fullEnrichEmail({ firstName, lastName, domain }, { fetchFn = fetch, env = process.env, includeMobile = false, maxPolls = 3, delayMs = 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!env.FULLENRICH_API_KEY) throw new Error('not-configured: FULLENRICH_API_KEY');
  const base = (env.FULLENRICH_ENDPOINT || 'https://app.fullenrich.com/api/v2').replace(/\/+$/, '');
  const headers = { Authorization: 'Bearer ' + env.FULLENRICH_API_KEY, 'content-type': 'application/json' };
  const enrich_fields = ['contact.work_emails'];
  if (includeMobile) enrich_fields.push('contact.phones');
  const body = { name: `${firstName} ${lastName}`.trim(), data: [{ first_name: firstName, last_name: lastName, domain, enrich_fields }] };
  const post = await fetchFn(base + '/contact/enrich/bulk', { method: 'POST', signal: timeout(30000), headers, body: JSON.stringify(body) });
  if (!post || !post.ok) throw new Error('HTTP ' + (post && post.status));
  const { enrichment_id } = await post.json();
  if (!enrichment_id) throw new Error('fullenrich: no enrichment_id');
  for (let i = 0; i < maxPolls; i++) {
    if (i) await sleep(delayMs);
    const g = await fetchFn(base + '/contact/enrich/bulk/' + encodeURIComponent(enrichment_id), { method: 'GET', signal: timeout(10000), headers });
    if (g && g.ok) {
      const j = await g.json();
      if (j?.status === 'FINISHED') {
        const { email, status, phone, linkedin } = extractFullEnrichEmail(j);
        // Honor an explicit cost.credits (including a real 0); otherwise infer 1 only when an email
        // was actually returned. `|| 1` would wrongly coerce a legitimate 0 into 1.
        const credits = j?.cost?.credits != null ? Number(j.cost.credits) : (email ? (includeMobile ? 11 : 1) : 0);
        return { outcome: email ? 'match' : 'no_result', email, verifyStatus: status, phone, linkedin, provider: 'FullEnrich', credits };
      }
      if (j?.status === 'CANCELED' || j?.status === 'CREDITS_INSUFFICIENT') return { outcome: 'no_result', email: '', provider: 'FullEnrich', credits: 0 };
    }
    // 400 error.enrichment.in_progress → keep polling
  }
  return { outcome: 'no_result', email: '', provider: 'FullEnrich', credits: includeMobile ? 11 : 1 };
}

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
  // Preferred: EXA structured person entity — name + current workHistory role.
  const ent = (Array.isArray(res && res.entities) ? res.entities : []).find(e => e && e.type === 'person');
  const props = (ent && ent.properties) || {};
  const entName = String(props.name || '').trim();
  const wh = Array.isArray(props.workHistory) ? props.workHistory : [];
  const role = String((wh[0] && wh[0].title) || '').trim();
  if (entName) return { name: entName, title: role };
  // Fallback: parse a "Name - Role" / "Role at Company" headline string.
  const raw = String((res && (res.title || res.text)) || '');
  const parts = raw.split(/\s+[—–|-]\s+|\s+at\s+/i);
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
