// Contact Finder Agent (#7) — orchestration core. For a company, find DECISION-MAKER people
// (Directors + C-suite) and their work emails, then attach verified contacts to the lead.
// Everything external is injected (discoverDirectors via EXA+Firecrawl, findEmail via LimaData,
// verify via Reoon, attach via the model), so this is pure and unit-testable offline. Cost is
// recorded through the same governor pattern as ICP.
//
// Scope (locked by Mubashir, option 2): Directors + C-suite executives. matchDecisionMaker() is the gate.

// A title is a decision-maker if it is a Director/Board role OR C-suite/President/Chair.
const DECISION_MAKER_RE = /\b(director|board\s+(member|director)|managing\s+director|executive\s+director|non-?executive\s+director|chief\s+\w+\s+(officer|executive)|c[efoipmtg]o|c[a-z]{2,3}o|president|chair(man|woman|person)?)\b/i;
export function matchDecisionMaker(title = '') {
  return DECISION_MAKER_RE.test(String(title || ''));
}
export const matchDirector = matchDecisionMaker; // back-compat alias

// Pure: given discovered people, keep only decision-makers, dedup by lowercased name, cap count.
export function selectDirectors(people = [], { maxContacts = 3 } = {}) {
  const seen = new Set();
  const out = [];
  for (const p of people) {
    if (!p || !matchDecisionMaker(p.title)) continue;
    const key = String(p.name || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: String(p.name).trim(), title: String(p.title || '').trim() });
    if (out.length >= Math.max(1, Number(maxContacts) || 1)) break;
  }
  return out;
}

// A contact already has a usable email if it has one whose Reoon status is NOT clearly bad.
// `emailVerified` is stored as a lowercase status STRING (safe / catch_all / unknown / invalid /
// role_account / …) or false/undefined (never checked) — NOT a boolean. Only a known-bad status
// should trigger a re-lookup; an unverified-but-present email must NOT re-spend (would return the
// same address). Settled/role/unknown all count as usable.
const BAD_EMAIL_STATUS = new Set(['invalid', 'disposable', 'spamtrap', 'disabled', 'inbox_full']);
export function hasUsableEmail(c) {
  return !!(c && c.email) && !BAD_EMAIL_STATUS.has(String(c.emailVerified || '').toLowerCase());
}
function samePerson(c, p) {
  return String(c && c.name || '').trim().toLowerCase() === String(p && p.name || '').trim().toLowerCase();
}
const DELIVERED = new Set(['DELIVERABLE', 'HIGH_PROBABILITY']);

export async function findContacts({
  company, discoverDirectors, findEmail, verify, attach, recordCost,
  existingContacts = [], alreadyAttempted, recordAttempt,
  maxContacts = 3,
} = {}) {
  if (!company || !company.domain) return { contacts: [], error: 'no-domain' };
  const people = await discoverDirectors(company); // EXA + Firecrawl → [{name,title}]
  const directors = selectDirectors(people, { maxContacts });
  const contacts = [];
  let skipped = 0;
  for (const p of directors) {
    const existing = existingContacts.find((c) => samePerson(c, p));
    if (existing && hasUsableEmail(existing)) { skipped++; continue; } // already hold a usable email — do not re-query
    if (alreadyAttempted && await alreadyAttempted(p.name, company.domain)) { skipped++; continue; } // already asked the services today — no duplicate submission
    const found = await findEmail(p.name, company.domain); // first provider that returns a work email wins (no second provider queried)
    await recordAttempt?.(p.name, company.domain); // remember the attempt even on no_result, so we don't re-spend same-day
    if (found && found.credits) await recordCost?.({ tool: found.provider || 'LimaData', units: 1, credits: found.credits, committed: true });
    if (!found || found.outcome !== 'match' || !found.email) continue;
    let status = found.verifyStatus || 'unverified';
    // Verify only when the provider didn't already return a deliverable status — avoid double credit spend.
    if (verify && !DELIVERED.has(String(found.verifyStatus || '').toUpperCase())) {
      try { const v = await verify(found.email); status = (v && v.status) || status; if (v && v.credits) await recordCost?.({ tool: 'Reoon', units: 1, credits: v.credits, committed: true }); }
      catch { /* Reoon unavailable → keep the found email (mark unverified) rather than discard a paid result */ }
    }
    const contact = { name: p.name, title: p.title, email: found.email, linkedin: found.linkedin || (existing && existing.linkedin) || '', phone: found.phone || (existing && existing.phone) || '', status, emailSource: found.provider || 'LimaData', nameSource: 'EXA+Firecrawl' };
    await attach?.(contact);
    contacts.push(contact);
  }
  return { contacts, attempted: directors.length, skipped };
}
