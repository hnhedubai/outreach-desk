// Contact Finder wiring — binds the real providers into the icpContact orchestration.
// Providers are selectable via config.contactProviders: ['limadata'], ['fullenrich'], or both.
// findEmail runs the enabled providers in order and returns the first match (summing credits);
// verify is always Reoon. Costs (LimaData 1/found, FullEnrich 1, Reoon 1) ride on the result so the
// caller's recordCost hits the ledger. LimaData charges only on a FOUND email (no_result = 0), so
// the wrapper must NOT stamp a credit on a miss or it inflates the daily budget guard.
import {findContacts} from './icpContact.mjs';
import {discoverDirectors, exaPeopleSearch, firecrawlTeamScrape, splitName, fullEnrichEmail} from './icpPeople.mjs';
import {shouldVerify, applyResult, todayISO} from './icpVerify.mjs';
import {findLimaEmail, verifyReoonEmail} from './research-providers.mjs';

const EMAIL_PROVIDERS = {
  limadata: async (name, domain) => { const r = await findLimaEmail(name, domain); return { ...r, provider: 'LimaData', credits: r.outcome === 'match' ? 1 : 0 }; },
  fullenrich: async (name, domain, { env, fetchFn, mobile }) => { const { first, last } = splitName(name); return fullEnrichEmail({ firstName: first, lastName: last, domain }, { env, fetchFn, includeMobile: !!mobile }); },
};

export function contactFinderDeps({ env = process.env, fetchFn = fetch, providers = ['limadata'], mobile = false, verification } = {}) {
  const enabled = (Array.isArray(providers) ? providers : ['limadata']).filter((p) => EMAIL_PROVIDERS[p]);
  return {
    discoverDirectors: (company) => discoverDirectors({
      company,
      exaPeople: (c) => exaPeopleSearch((c.name || c.domain) + ' board directors executives', { env, fetchFn }).catch(() => []),
      firecrawlTeam: (c) => firecrawlTeamScrape(c, { env, fetchFn }).catch(() => []),
    }),
    findEmail: async (name, domain) => {
      let credits = 0, last = { outcome: 'no_result', email: '' };
      for (const p of enabled) {
        try { const r = await EMAIL_PROVIDERS[p](name, domain, { env, fetchFn, mobile }); credits += r.credits || 0; if (r.outcome === 'match' && r.email) return { ...r, credits }; last = { ...r }; }
        catch { /* provider unavailable → try the next */ }
      }
      return { ...last, credits };
    },
    // Reoon verify, gated by the persisted per-email policy (settled → reuse; invalid/role/inbox_full →
    // alternate-day retry, max 2/day, 3 attempts). Reoon is exempt from the contact budget.
    verify: async (email) => {
      if (verification) {
        const row = await verification.get(email);
        if (!shouldVerify(row, todayISO())) return { status: (row && row.status) || 'unverified', reused: true, credits: 0 };
        const r = await verifyReoonEmail(email);
        await verification.upsert(email, applyResult(row, r.status, todayISO()));
        return { status: r.status, safeToSend: r.safeToSend, credits: 1 };
      }
      const r = await verifyReoonEmail(email); return { status: r.status, safeToSend: r.safeToSend, credits: 1 };
    },
  };
}

export async function runContactFinder({ company, maxContacts = 3, providers = ['limadata'], mobile = false, existingContacts, alreadyAttempted, recordAttempt, verification, recordCost, attach, deps } = {}) {
  return findContacts({ company, maxContacts, existingContacts, alreadyAttempted, recordAttempt, recordCost, attach, ...(deps || contactFinderDeps({ providers, mobile, verification })) });
}
