// ICP Research Agent — engine core (pure, unit-tested). Wired into the app in later steps.

export const APPROVED_DEAL_TEMPLATES = ['offtake', 'equity', 'EPC'];
export const BATCH_SIZES = [5, 10, 20, 25];
export const EVIDENCE_GRADES = ['Documented', 'Corroborated', 'Single-source', 'Inferred', 'Unverified'];
export const GRADE_WEIGHT = { Documented: 1, Corroborated: 0.85, 'Single-source': 0.6, Inferred: 0.25, Unverified: 0 };
export const REGISTRY_ROUTING = {
  AU: ['ABR', 'ASIC'], 'AU-SA-land': ['SAILIS'],
  GB: ['COMPANIES_HOUSE', 'OC'], UK: ['COMPANIES_HOUSE', 'OC'], FR: ['SIRENE', 'OC'], JP: ['GBIZINFO', 'OC'],
  // Pan-African aggregator (Fylings) first, OpenCorporates fallback, for the markets Fylings covers.
  ZA: ['CIPC', 'FYLINGS', 'OC'], NG: ['CAC', 'FYLINGS', 'OC'], KE: ['BRS', 'FYLINGS', 'OC'], GH: ['RGD', 'FYLINGS', 'OC'], TZ: ['BRELA', 'FYLINGS', 'OC'],
  UG: ['FYLINGS', 'OC'], ZM: ['FYLINGS', 'OC'], MU: ['FYLINGS', 'OC'], SN: ['FYLINGS', 'OC'], AO: ['FYLINGS', 'OC'],
  NA: ['FYLINGS', 'OC'], MW: ['FYLINGS', 'OC'], MG: ['FYLINGS', 'OC'], SC: ['FYLINGS', 'OC'], BF: ['FYLINGS', 'OC'],
  TG: ['FYLINGS', 'OC'], NE: ['FYLINGS', 'OC'], GA: ['FYLINGS', 'OC'], TD: ['FYLINGS', 'OC'], CG: ['FYLINGS', 'OC'],
  US: ['OC'], CA: ['OC'], DE: ['OC'], NL: ['OC'], ES: ['OC'], IT: ['OC'], IE: ['OC'], SE: ['OC'],
};
export const LIQUID_MODEL = 'd1.2-ultra';

// Contact Finder email providers — the single source of truth. Adding a new enrichment API = add an
// entry here (id/label) + a matching fetcher in icpContactRun's EMAIL_PROVIDERS; validation and the
// Config UI derive from this list automatically.
export const CONTACT_PROVIDERS = [
  { id: 'limadata', label: 'LimaData', credits: 1 },
  { id: 'fullenrich', label: 'FullEnrich', credits: 1 },
];
export const contactProviderIds = () => CONTACT_PROVIDERS.map((p) => p.id);

export function defaultIcpConfig() {
  return {
    enabled: false, batchSize: 10, maxCreditsPerDay: 50, maxBatchesPerDay: 5, confidenceThreshold: 70,
    contactProviders: ['limadata'], contactIncludeMobile: false, contactDailyBudget: 20,
    perSourceCaps: { ABR: 0, ASIC: 0, SAILIS: 0, OC: 0, COMPANIES_HOUSE: 0, SIRENE: 0, GBIZINFO: 0, FYLINGS: 0, CIPC: 0, CAC: 0, BRS: 0, RGD: 0, BRELA: 0, Exa: 10, Firecrawl: 500, Perplexity: 1, LimaData: 4, Reoon: 5, Jev: 1000, Liquid: 0 },
    registries: REGISTRY_ROUTING, dealTemplates: [...APPROVED_DEAL_TEMPLATES], liquid: { model: LIQUID_MODEL },
  };
}

const int = (v, d = 0) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? n : d; };
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, d = '') => (typeof v === 'string' && v.trim() ? v.trim() : d);

// Validate + sanitize an admin-submitted config. Unknown keys ignored; values clamped.
export function validateIcpConfig(input = {}) {
  const base = defaultIcpConfig();
  const cfg = { ...base };
  cfg.enabled = !!input.enabled;
  cfg.batchSize = BATCH_SIZES.includes(int(input.batchSize)) ? int(input.batchSize) : base.batchSize;
  cfg.maxCreditsPerDay = clamp(input.maxCreditsPerDay, 1, 10000, base.maxCreditsPerDay);
  cfg.maxBatchesPerDay = clamp(input.maxBatchesPerDay, 1, 50, base.maxBatchesPerDay);
  cfg.confidenceThreshold = clamp(input.confidenceThreshold, 0, 100, base.confidenceThreshold);
  if (input.perSourceCaps && typeof input.perSourceCaps === 'object') {
    for (const k of Object.keys(base.perSourceCaps)) {
      const v = input.perSourceCaps[k];
      if (v != null) cfg.perSourceCaps[k] = clamp(v, 0, 100000, base.perSourceCaps[k]);
    }
  }
  if (Array.isArray(input.contactProviders)) { const known = new Set(contactProviderIds()); cfg.contactProviders = [...new Set(input.contactProviders.filter(p => known.has(p)))]; if (!cfg.contactProviders.length) cfg.contactProviders = ['limadata']; }
  cfg.contactIncludeMobile = !!input.contactIncludeMobile;
  cfg.contactDailyBudget = clamp(input.contactDailyBudget, 0, 200, base.contactDailyBudget);
  if (Array.isArray(input.dealTemplates)) cfg.dealTemplates = [...new Set(input.dealTemplates.filter(t => APPROVED_DEAL_TEMPLATES.includes(t)))];
  if (!cfg.dealTemplates.length) cfg.dealTemplates = [...APPROVED_DEAL_TEMPLATES];
  cfg.liquid = { model: str(input.liquid && input.liquid.model, base.liquid.model) };
  return cfg;
}

// FNV-1a 32-bit hash — dependency-free, stable, for run idempotency keys.
export function fnv1a(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }

// Order-insensitive hash of the ICP facets so an unchanged brief doesn't re-run.
export function criteriaHash(t = {}) {
  const signals = (t.signals || []).map(s => `${str(s.text)}:${int(s.weight)}`).sort().join('|');
  const roles = (t.roles || []).map(str).sort().join('|');
  const parts = [str(t.assetClass), str(t.dealType), str(t.region), str(t.offer), str(t.ideal), String(t.a ?? ''), String(t.b ?? ''), signals, roles];
  return fnv1a(parts.join('\u0001'));
}

// Account-level dedup key = normalized domain + company name (per locked decision).
export function accountDedupKey(candidate = {}) {
  const domain = str(candidate.domain).toLowerCase().replace(/^www\./, '').replace(/\/.*$/, '');
  const name = str(candidate.name).toLowerCase().replace(/[^a-z0-9]+/g, '');
  return fnv1a(`${domain}\u0001${name}`);
}

// Credits remaining today given a ledger of committed units and the daily cap.
export function budgetRemaining(ledger = [], maxCreditsPerDay = 50, today = new Date().toISOString().slice(0, 10)) {
  const spent = ledger.filter(r => r && String(r.ts || '').slice(0, 10) === today).reduce((a, r) => a + (Number(r.credits) || 0), 0);
  return Math.max(0, maxCreditsPerDay - spent);
}

// Can a paid call be reserved without busting the daily budget?
export function canAfford(reserve, remaining) { return Number(reserve) > 0 && Number(reserve) <= Number(remaining); }

// Transparent, calibratable confidence: agreement (0..1) x evidence-strength (0..1) -> 0..100.
// Threshold is a soft judgement that matures over time (admin-tunable), never hard-coded.
export function confidence({ votes = {}, grades = [], threshold = 70 } = {}) {
  const verdicts = ['jev', 'liquid', 'rule'].map(k => votes[k]).filter(v => v != null);
  const positives = verdicts.filter(v => v === 'fit' || v === true).length;
  const agreement = verdicts.length ? positives / verdicts.length : 0;
  const strength = grades.length ? grades.reduce((a, g) => a + (GRADE_WEIGHT[g] ?? 0), 0) / grades.length : 0;
  const score = Math.round(agreement * strength * 100);
  const allUnverified = grades.length > 0 && grades.every(g => g === 'Unverified' || g === 'Inferred');
  let decision;
  if (allUnverified || grades.length === 0) decision = 'Needs-more-evidence';
  else if (score >= threshold && agreement === 1) decision = 'PENDING_REVIEW';
  else decision = 'Rejected';
  return { score, agreement: +agreement.toFixed(2), strength: +strength.toFixed(2), decision };
}