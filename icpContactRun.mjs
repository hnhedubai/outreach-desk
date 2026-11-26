// Contact Finder wiring — binds the real providers into the icpContact orchestration.
// findEmail/verify/discoverDirectors are injectable, so tests can drive the whole flow with fakes;
// contactFinderDeps() produces the production binding (EXA + Firecrawl discovery, LimaData email,
// Reoon verify). Costs (LimaData 4, Reoon 1) are attached so the caller's recordCost hits the ledger.
import {findContacts} from './icpContact.mjs';
import {discoverDirectors, exaPeopleSearch, firecrawlTeamScrape} from './icpPeople.mjs';
import {findLimaEmail, verifyReoonEmail} from './research-providers.mjs';

const LIMA_COST = 4, REOON_COST = 1;

export function contactFinderDeps({ env = process.env, fetchFn = fetch } = {}) {
  return {
    discoverDirectors: (company) => discoverDirectors({
      company,
      exaPeople: (c) => exaPeopleSearch((c.name || c.domain) + ' board directors executives', { env, fetchFn }).catch(() => []),
      firecrawlTeam: (c) => firecrawlTeamScrape(c, { env, fetchFn }).catch(() => []),
    }),
    findEmail: async (name, domain) => ({ ...(await findLimaEmail(name, domain)), credits: LIMA_COST }),
    verify: async (email) => { const r = await verifyReoonEmail(email); return { status: r.status, safeToSend: r.safeToSend, credits: REOON_COST }; },
  };
}

export async function runContactFinder({ company, maxContacts = 3, recordCost, attach, deps = contactFinderDeps() } = {}) {
  return findContacts({ company, maxContacts, recordCost, attach, ...deps });
}
