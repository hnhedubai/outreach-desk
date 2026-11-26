// Contact Finder Agent (#7) — orchestration core. For a company, find DIRECTOR-level people and
// their work emails, then attach verified contacts to the lead. Everything external is injected
// (discoverDirectors via Firecrawl, findEmail via LimaData, verify via Reoon, attach via the model),
// so this is pure and unit-testable offline. Cost is recorded through the same governor pattern as ICP.
//
// Scope (locked by Mubashir): D-levels / Directors only. matchDirector() is the single gate.

// A title counts as a Director when it contains "director" or "board" (Managing/Executive/
// Non-Executive/Board Director all match). C-suite is intentionally EXCLUDED per "directors only".
export function matchDirector(title = '') {
  return /\b(director|board)\b/i.test(String(title || ''));
}

// Pure: given discovered people, keep only Director-level, dedup by lowercased name, cap count.
export function selectDirectors(people = [], { maxContacts = 3 } = {}) {
  const seen = new Set();
  const out = [];
  for (const p of people) {
    if (!p || !matchDirector(p.title)) continue;
    const key = String(p.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: String(p.name).trim(), title: String(p.title || '').trim() });
    if (out.length >= Math.max(1, Number(maxContacts) || 1)) break;
  }
  return out;
}

export async function findContacts({
  company, discoverDirectors, findEmail, verify, attach, recordCost,
  maxContacts = 3,
} = {}) {
  if (!company || !company.domain) return { contacts: [], error: 'no-domain' };
  const people = await discoverDirectors(company); // Firecrawl → [{name,title}]
  const directors = selectDirectors(people, { maxContacts });
  const contacts = [];
  for (const p of directors) {
    const found = await findEmail(p.name, company.domain); // LimaData → {outcome,email}
    if (found && found.credits) await recordCost?.({ tool: 'LimaData', units: 1, credits: found.credits, committed: true });
    if (!found || found.outcome !== 'match' || !found.email) continue;
    const v = verify ? await verify(found.email) : { status: 'unverified' };
    if (v && v.credits) await recordCost?.({ tool: 'Reoon', units: 1, credits: v.credits, committed: true });
    const contact = { name: p.name, title: p.title, email: found.email, status: (v && v.status) || 'unverified', emailSource: 'LimaData', nameSource: 'Firecrawl' };
    await attach?.(contact);
    contacts.push(contact);
  }
  return { contacts, attempted: directors.length };
}
