// ICP registry probe — live smoke test for every registry adapter in icpInvoke.mjs.
// Run locally from outreach-desk with:
//   node --env-file-if-exists=.env scripts/icp-probe.mjs --name="Acme Energy" --region=AU
//
// WARNING (same as live-smoke.mjs): Node's --env-file does NOT override variables that already
// exist in the process environment, so a stale user-scope key silently shadows the .env value and
// can turn a working credential into a false FAIL. Clear ambient provider vars before trusting a FAIL.
//
// Each adapter is exercised exactly once, through the same createInvoker() the worker uses, so this
// proves the real auth header, endpoint and parse path — not a parallel re-implementation. It prints
// the parsed identifier/name/status (or the precise error) so an unverified parser can be locked down.
// Nothing is written to the DB and no run is created; this is read-only against the providers.
import {createInvoker} from '../icpInvoke.mjs';
import {enforceTlsVerification} from '../db.mjs';

// Match the server's invariant: never let an inherited NODE_TLS_REJECT_UNAUTHORIZED=0 disable
// certificate verification on calls that carry provider keys. Enforce it before any request.
if(enforceTlsVerification()) console.log('Note: NODE_TLS_REJECT_UNAUTHORIZED=0 was inherited; TLS verification is enforced regardless.');

const arg=(name,def)=>{const m=process.argv.find(a=>a.startsWith('--'+name+'='));return m?m.slice(name.length+3):def;};
const name=arg('name','Apple Inc');
const region=arg('region','AU');

// tool → the env key that gates it (mirrors icpInvoke.mjs). Probed in a fixed order.
const SOURCES=[
  ['ABR','ABR_API_KEY'],
  ['COMPANIES_HOUSE','COMPANIES_HOUSE_API_KEY'],
  ['SIRENE','SIRENE_API_KEY'],
  ['GBIZINFO','GBIZINFO_API_KEY'],
  ['CIPC','CIPC_API_KEY'],
  ['CAC','CAC_API_KEY'],
  ['BRS','BRS_API_KEY'],
  ['RGD','RGD_API_KEY'],
  ['BRELA','BRELA_API_KEY'],
  ['FYLINGS','FYLINGS_API_KEY'],
  ['OC','OPENCORPORATES_API_KEY'],
  ['Exa','EXA_API_KEY'],
];
const pad=s=>String(s).padEnd(16);
const invoke=createInvoker();

console.log(`ICP registry probe — name="${name}" region=${region}`);
console.log('(one live call per configured source; SKIP means the env key is not set)\n');

let ok=0, err=0, skipped=0;
for(const [tool,key] of SOURCES){
  if(!process.env[key]){ skipped++; console.log(`${pad(tool)} SKIP   (no ${key})`); continue; }
  const t0=Date.now();
  try{
    const data=await invoke(tool,{query:name, region});
    const ms=Date.now()-t0;
    if(tool==='Exa'){
      const n=data?.results?.length ?? data?.hits?.length ?? (Array.isArray(data)?data.length:'?');
      console.log(`${pad(tool)} OK     ${ms}ms  results=${n}`);
    } else {
      console.log(`${pad(tool)} OK     ${ms}ms  id=${data.company_number||'—'}  name=${data.name||'—'}  status=${data.status||'—'}  found=${data.found}`);
      if(!data.found) console.log(`${pad('')}        note: parsed but no identifier — check response shape against the docs`);
    }
    ok++;
  }catch(e){
    err++;
    const msg=(e&&e.message)||String(e);
    console.log(`${pad(tool)} FAIL   ${Date.now()-t0}ms  ${msg}`);
    if(/not-configured/.test(msg)) console.log(`${pad('')}        (unexpected: key was present — check the adapter guard)`);
  }
}
console.log(`\nSummary: ${ok} ok, ${err} failed, ${skipped} skipped (no key).`);
process.exitCode = err>0 ? 1 : 0;
