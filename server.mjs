import {createServer} from 'node:http';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {readFile,mkdir} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {enforceTlsVerification,openStore} from './db.mjs';
import {createState,perform,cleanDomain,runDaily,reconcileAssignments,recordJevFit,ensureThreads,recomputeRollup} from './model.mjs';
import {currentJevFit,jevAvailable,jevInput,scoreWithJev} from './jev.mjs';
import {firecrawlAvailable,firecrawlSearch} from './firecrawl.mjs';
import {perplexityAvailable,perplexitySearch,limaAvailable,findLimaEmail,reoonAvailable,verifyReoonEmail,reoonBalance} from './research-providers.mjs';
import {verifyDomains} from './domain.mjs';
import {mailSettingsPublic,saveMailSettings,loadMailSettings,assertSafeImapHost} from './mail-settings.mjs';
 import {fetchRecentMail,imapConfigured} from './imap.mjs';
import {createMailServer} from './mail-server.mjs';
import {sendConfigured,sendViaRelay} from './mail-send.mjs';
import {newTrackingToken,trackingBaseUrl,trackingPixel,wrapLinks,wrapTextLinks,safeRedirectTarget,clientIp,lookupLocation} from './tracking.mjs';
import {newScheduleId,enqueueQStashDelay,cancelQStashDelay} from './schedule.mjs';
import {verifyQStashSignature,runWorkerTick,publishTick} from './icpPump.mjs';
import {planEnqueue,promotePayload} from './icpEnqueue.mjs';
import {evaluate} from './icpEvaluate.mjs';
import {runContactFinder} from './icpContactRun.mjs';
import {discover} from './icpDiscover.mjs';
import {createInvoker} from './icpInvoke.mjs';
import {createGovernor} from './icpTools.mjs';
import {defaultIcpConfig,CONTACT_PROVIDERS} from './icp.mjs';
import {createMutex} from './icpLock.mjs';
import {authUsername,clearSessions,createSession,destroySession,ensureAuth,ensureAdminPassword,initSessions,readAuth,sessionFrom,setPassword,verifyPassword} from './auth.mjs';
export function classifyStreamError(error,req){
 if(error&&error.status)return {status:error.status,message:error.message};
 if(req?.destroyed||req?.aborted||['ERR_STREAM_PREMATURE_CLOSE','ECONNRESET','EPIPE','ABORTED'].includes(error?.code))
  return {status:400,message:'The request was interrupted. Please try again.'};
 throw error;
}
export const csv=value=>{
 const text=String(value??'');
 const safe=/^[=+\-@\t\r]/.test(text)?"'"+text:text;
 return '"'+safe.replace(/"/g,'""')+'"';
};
// OUTREACH_MODE=server relaxes the loopback-only guards so the app can sit behind a
// hosting proxy. It is opt-in: with the flag unset every guard below behaves exactly
// as it does for a local single-user install.
const serverMode=()=>process.env.OUTREACH_MODE==='server';
const allowedHosts=()=>new Set(String(process.env.OUTREACH_ALLOWED_HOSTS??'').split(',').map(host=>host.trim().toLowerCase()).filter(Boolean));
// A proxy terminates TLS, so the visible request scheme is http:// but the browser's
// Origin header carries https://. Trust the forwarded proto, never the raw socket.
const requestScheme=req=>serverMode()?(String(req.headers['x-forwarded-proto']??'').split(',')[0].trim()||'https'):'http';
// Build the session Set-Cookie value. The Secure flag is added only when the request
// actually arrived over https (server mode behind a TLS-terminating proxy), so the cookie
// can never be sent in cleartext there. A local http://localhost install must NOT set
// Secure, or the browser drops the cookie and login breaks entirely.
const sessionCookie=(req,token,maxAge)=>`outreach_session=${token}; HttpOnly; SameSite=Strict;${requestScheme(req)==='https'?' Secure;':''} Path=/; Max-Age=${maxAge}`;
export async function createApp({db:providedDb,dataDir:providedDataDir,port:requestedPort}={}){
 const root=dirname(fileURLToPath(import.meta.url));
 const port=Number(requestedPort??process.env.PORT??8282);
 const dataDir=providedDataDir||process.env.OUTREACH_DATA_DIR||join(root,'data');
 if(serverMode()&&allowedHosts().size===0)throw new Error('OUTREACH_MODE=server requires OUTREACH_ALLOWED_HOSTS to list the public hostnames, comma-separated.');
 await mkdir(dataDir,{recursive:true});
 initSessions(dataDir);
 const store=await openStore({providedDb,dataDir});
 // Per-lead in-flight guard so a double-click cannot submit the same enrichment twice to the services.
 const activeContactLeads=new Set();
 // Serialize the budget-read→spend→save critical sections so concurrent requests cannot both see
 // an under-budget balance and then overspend (the daily-cap race). Single-process Render => correct.
 const contactBudgetLock=createMutex();
 const icpBudgetLock=createMutex();
 const auth=await ensureAuth(dataDir);
 await ensureAdminPassword(dataDir,process.env.OUTREACH_ADMIN_PASSWORD);
await store.seed(JSON.stringify(createState()));
const read=async()=>{
 const row=await store.getState();
 if(!row)throw requestError(500,'Saved workspace data is unreadable. Restore it from a backup.');
 try{const state={...JSON.parse(row.document),revision:row.revision};for(const w of state.workspaces||[])ensureThreads(w);return state;}
 catch{throw requestError(500,'Saved workspace data is unreadable. Restore it from a backup.');}
};
// Serialize state for storage; a state larger than V8's max string length is reported, not crashed.
const encodeState=state=>{
 try{return JSON.stringify(state);}
 catch{throw requestError(507,'The workspace is too large to save. Reduce its size and try again.');}
};
const maintain=async()=>{
 const state=await read();
 const reconciled=reconcileAssignments(state);
 const generated=runDaily(state);
 const verified=await verifyPendingDomains(state,30);
 if(!reconciled&&!generated&&!verified)return state;
 const previous=state.revision;state.revision++;
 return await store.save(state.revision,encodeState(state),previous)?state:await read();
};
const load=async()=>maintain();
const send=(res,status,data,type='application/json; charset=utf-8')=>{
 if(res.destroyed||res.writableEnded||res.headersSent)return;
 let payload=data;
 if(type.startsWith('application/json')){
  try{payload=JSON.stringify(data);}
  catch{status=500;payload=JSON.stringify({error:'The response could not be encoded.'});}
 }
 try{
   res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'","Referrer-Policy":"no-referrer"});
  res.end(payload);
 }catch{/* the client disconnected before the response completed */}
};
async function body(req,limit=3_000_000){
 const tooLarge=()=>Object.assign(new Error('The request is too large. Split the import into smaller batches.'),{status:413});
 if(Number(req.headers['content-length'])>limit){req.resume();throw tooLarge();}
 const chunks=[];
 let size=0;
 try{
  for await(const chunk of req.iterator({destroyOnReturn:false})){
   size+=chunk.length;
   if(size>limit){req.resume();throw tooLarge();}
   chunks.push(chunk);
  }
 }catch(error){
  const classified=classifyStreamError(error,req);
  if(error?.status)throw error;
  throw Object.assign(new Error(classified.message),{status:classified.status});
 }
 try{
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();
  return value;
 }catch{throw Object.assign(new Error('Expected a valid JSON object.'),{status:400});}
}
const paths=new Map([['/','index.html'],['/index.html','index.html'],['/robots.txt','robots.txt'],['/app.js','app.js'],['/compat.js','compat.js'],['/css/style.css','css/style.css'],['/spreadsheet.js','spreadsheet.js'],['/ui.js','ui.js'],['/eligibility.js','eligibility.js'],['/project.js','project.js'],['/workspace.js','workspace.js'],['/sanitize.js','sanitize.js'],['/flow.js','flow.js'],['/composeTable.js','composeTable.js'],['/composeTableUI.js','composeTableUI.js'],['/composeTableMessage.js','composeTableMessage.js'],['/favicon.ico','favicon.ico'],['/apple-icon.png','apple-icon.png'],['/icon-192.png','icon-192.png'],['/icon-384.png','icon-384.png'],['/fonts/Inter.ttf','fonts/Inter.ttf'],['/fonts/SpaceGrotesk.ttf','fonts/SpaceGrotesk.ttf']]);
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',txt:'text/plain; charset=utf-8',ttf:'font/ttf',ico:'image/x-icon',png:'image/png'};
const keyAvailable=()=>Boolean(process.env.EXA_API_KEY);
const scoring=new Set();
const requestError=(status,message)=>Object.assign(new Error(message),{status});
// Simple in-memory rate limiter for public tracking endpoints (per token per minute).
const rateMap=new Map();
const RATE_LIMIT=30; // max hits per token per minute
function rateLimited(token){
  const now=Date.now();
  const entry=rateMap.get(token);
  if(!entry||now-entry.start>60_000){rateMap.set(token,{count:1,start:now});return false;}
  entry.count++;
  return entry.count>RATE_LIMIT;
}
function stateResponse(state,result){
 for(const workspace of state.workspaces)for(const project of workspace.projects)for(const lead of project.leads){
  if(lead.jevFit)lead.jevFit.stale=!currentJevFit(project,lead);
 }
    return {state,result,webSearch:keyAvailable(),jevAvailable:jevAvailable(),firecrawlAvailable:firecrawlAvailable(),
     perplexityAvailable:perplexityAvailable(),limaAvailable:limaAvailable(),reoonAvailable:reoonAvailable(),mailSend:sendConfigured(),mailTracking:process.env.MAIL_TRACKING==='1',contactProviders:CONTACT_PROVIDERS};
}
function refreshRollups(state){for(const workspace of state.workspaces)for(const project of workspace.projects)recomputeRollup(project);}
function scoringTarget(state,input){
 const workspace=state.workspaces.find(workspace=>workspace.id===input?.workspace);
 const project=workspace?.projects.find(project=>project.id===input.project);
 const lead=project?.leads.find(lead=>lead.id===input.lead&&!lead.erasedAt);
 if(!lead)throw requestError(404,'Lead unavailable for scoring.');
 return {workspace,project,lead};
}
async function scoreLead(input,revision){
 if(!input||Array.isArray(input)||typeof input.workspace!=='string'||typeof input.project!=='string'||typeof input.lead!=='string'||
    Object.keys(input).some(key=>!['workspace','project','lead','force'].includes(key))){
  throw requestError(400,'Jev accepts exactly one lead per request: workspace, project and lead.');
 }
 const state=await read();
  if(revision!==state.revision)throw requestError(409,'The workspace changed. Refresh and try again.');
 const {workspace,project,lead}=scoringTarget(state,input);
 if(!project.targeting.ideal?.trim())throw requestError(400,'Set the ideal customer in project targeting before scoring.');
 if(!lead.description?.trim()&&!lead.fitReview?.assets?.length)throw requestError(400,'Add a company brief or fit evidence before scoring.');
 const request=jevInput(project,lead);
 if(!input.force&&currentJevFit(project,lead))return stateResponse(state,{score:lead.jevFit.score,cached:true});
 if(scoring.size)throw requestError(409,'Another Jev record is being scored. Commit it before scoring the next record.');
 const key=JSON.stringify([workspace.id,project.id,lead.id]);
 if(scoring.has(key))throw requestError(409,'This lead is already being scored.');
 scoring.add(key);
 try{
  const fit=await scoreWithJev(request);
  const latest=await read(),target=scoringTarget(latest,input);
  if(jevInput(target.project,target.lead).basis!==fit.basis){
   throw requestError(409,'Targeting or lead evidence changed during scoring. Review and try again.');
  }
  recordJevFit(target.workspace,target.project,target.lead,fit);
   const previous=latest.revision++;
   if(!(await store.save(latest.revision,encodeState(latest),previous))){
    throw requestError(409,'The workspace changed during scoring. Refresh and try again.');
   }
  return stateResponse(latest,{score:fit.score});
 }finally{scoring.delete(key);}
}
// Server-side batch scorer: one read, up to `limit` TypeSafe calls (small concurrency + 429 backoff),
// one write. No cron, no background worker — the caller (button) invokes it a few times for a backlog.
let batchBusy=false;
async function scoreBatch(input,revision){
 if(!input||Array.isArray(input)||typeof input.workspace!=='string'||typeof input.project!=='string'||
    Object.keys(input).some(key=>!['workspace','project','limit','force'].includes(key))){
  throw requestError(400,'Jev batch needs workspace, project and an optional limit/force.');
 }
 if(!jevAvailable())throw requestError(503,'Set TYPESAFE_API_KEY to score with Jev.');
 if(batchBusy)throw requestError(409,'A Jev batch is already running.');
 const limit=Math.max(1,Math.min(25,Number(input.limit)||25));
 const state=await read();
 if(revision!==state.revision)throw requestError(409,'The workspace changed. Refresh and try again.');
 const workspace=state.workspaces.find(w=>w.id===input.workspace);
 const project=workspace?.projects.find(p=>p.id===input.project);
 if(!project)throw requestError(404,'Project unavailable.');
 if(!project.targeting.ideal?.trim())throw requestError(400,'Set the ideal customer in project targeting before scoring.');
 const eligible=project.leads.filter(l=>!l.erasedAt&&(l.description?.trim()||l.fitReview?.assets?.length)&&(input.force||!currentJevFit(project,l)));
 const targets=eligible.slice(0,limit);
 batchBusy=true;
 let scored=0,failed=0;
 try{
  const queue=targets.slice();
  const worker=async()=>{
   while(queue.length){
    const lead=queue.shift();
    try{
     const fit=await scoreWithJev(jevInput(project,lead));
     if(jevInput(project,lead).basis!==fit.basis){failed++;continue;}
     recordJevFit(workspace,project,lead,fit);scored++;
    }catch(err){ if(err&&err.status===429){queue.push(lead);await new Promise(r=>setTimeout(r,1500));} else failed++; }
   }
  };
  await Promise.all([worker(),worker(),worker(),worker()]);
  for(const l of project.leads)if(l.jevFit)l.jevFit.stale=!currentJevFit(project,l);
  recomputeRollup(project);
  const previous=state.revision++;
  if(!(await store.save(state.revision,encodeState(state),previous)))throw requestError(409,'The workspace changed during scoring. Refresh and try again.');
 }finally{batchBusy=false;}
 const remaining=project.leads.filter(l=>!l.erasedAt&&(l.description?.trim()||l.fitReview?.assets?.length)&&!currentJevFit(project,l)).length;
 return stateResponse(state,{scored,failed,remaining});
}
function requirePost(req){
 if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))throw Object.assign(new Error('Use a JSON POST.'),{status:405});
 if(req.headers.origin!==requestScheme(req)+'://'+req.headers.host)throw Object.assign(new Error('Cross-origin requests are unavailable.'),{status:403});
}
async function search(input,state){
 const ws=state.workspaces.find(x=>x.id===input.workspace);
 if(!ws)throw Object.assign(new Error('Workspace not found.'),{status:404});
 const provider=input.source==='firecrawl'?firecrawlSearch:input.source==='perplexity'?perplexitySearch:null;
 if(provider&&input.lead!=null){
  const project=ws.projects.find(x=>x.id===input.project);
  const lead=project?.leads.find(x=>x.id===input.lead&&!x.erasedAt);
  if(!lead)throw requestError(404,'Lead unavailable for research.');
  return provider('site:'+lead.domain+' company overview projects development partnerships',lead.domain);
 }
 const query=String(input.query||'').trim().slice(0,3000);
 if(!query)throw Object.assign(new Error('Describe the companies you are looking for.'),{status:400});
 if(provider)return provider(query);
 if(input.source!=='web'){
  const corpus=ws.projects.flatMap(p=>p.leads);
  const words=query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[];
  const ranked=[...new Map(corpus.map(x=>[x.domain,x])).values()].map(l=>({l,n:words.reduce((n,w)=>n+([l.name,l.domain,l.description,l.country,l.category].join(' ').toLowerCase().includes(w)?1:0),0)}))
   .filter(x=>x.n>0).sort((a,b)=>b.n-a.n);
  return ranked.slice(0,30).map(({l})=>({name:l.name,domain:l.domain,country:l.country,category:l.category,description:l.description,source:l.website}));
 }
 if(!keyAvailable())throw Object.assign(new Error('Set EXA_API_KEY in the local server environment to enable web search.'),{status:503});
 let response;
 try{response=await fetch('https://api.exa.ai/search',{method:'POST',headers:{'x-api-key':process.env.EXA_API_KEY,'content-type':'application/json'},
   body:JSON.stringify({query,type:'auto',category:'company',numResults:15,contents:{highlights:true}}),signal:AbortSignal.timeout(30000)});
 }catch(error){
  if(error.name==='TimeoutError')throw Object.assign(new Error('Web search timed out. Please try again.'),{status:504});
  throw Object.assign(new Error('The web search provider is unavailable.'),{status:502});
 }
 if(!response.ok)throw Object.assign(new Error('The web search provider returned HTTP '+response.status+'.'),{status:502});
 const out=await response.json().catch(()=>null),rows=[];
 if(!Array.isArray(out?.results))throw Object.assign(new Error('The web search provider returned an invalid response.'),{status:502});
 for(const result of out.results){
   if(!result||typeof result.url!=='string')continue;
   const domain=cleanDomain(result.url);if(!domain||rows.some(x=>x.domain===domain))continue;
   rows.push({name:result.entities?.[0]?.properties?.name||result.title||domain,domain,description:(Array.isArray(result.highlights)?result.highlights.join(' '):'').slice(0,4000),website:result.url,source:result.url});
 }
 return rows;
}
async function lookupContactEmail(state,input){
 const workspace=state.workspaces.find(x=>x.id===input.workspace);
 const project=workspace?.projects.find(x=>x.id===input.project);
 const lead=project?.leads.find(x=>x.id===input.lead&&!x.erasedAt);
 const contact=lead?.contacts.find(x=>x.id===input.contact);
 if(!contact)throw requestError(404,'Contact unavailable for lookup.');
 if(contact.email)throw requestError(409,'This contact already has a work email.');
  const result=await findLimaEmail(contact.name,lead.domain);
  return {...result,contact:contact.id,expectedName:contact.name,expectedDomain:lead.domain};
}
// Verify a lead's contact emails with Reoon POWER. input.contact → one contact; omit it to
// verify every contact that has an email on the lead. Runs the HTTP here (Neon SQL cannot),
// gates credits up front, persists the raw status under CAS, then records an audit row each.
async function verifyContactEmails(input){
  if(!reoonAvailable())throw requestError(503,'Set REOON_API_KEY to enable Reoon verification.');
  if(typeof input.workspace!=='string'||typeof input.project!=='string'||typeof input.lead!=='string')throw requestError(400,'Specify workspace, project and lead.');
  const state=await load();
  if(input.revision!==undefined&&input.revision!==state.revision)throw requestError(409,'The workspace changed. Refresh and try again.');
  const ws=state.workspaces.find(x=>x.id===input.workspace);
  const project=ws?.projects.find(x=>x.id===input.project);
  const lead=project?.leads.find(x=>x.id===input.lead&&!x.erasedAt);
  if(!lead)throw requestError(404,'Lead unavailable.');
  const targets=(input.contact?lead.contacts.filter(c=>c.id===input.contact):lead.contacts).filter(c=>c.email);
  if(!targets.length)throw requestError(400,'No contact with an email to verify on this lead.');
  if(targets.length>25)throw requestError(400,'Verify at most 25 emails at a time.');
  const balance=await reoonBalance();
  if(balance.total<targets.length)throw requestError(402,`Reoon needs at least ${targets.length} credits; ${balance.total} remain.`);
  // Reoon allows ≤5 concurrent single verifies; keep a small pool so a batch fits the request timeout.
  const results=[];const queue=[...targets];
  await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
    while(queue.length){
      const c=queue.shift();
      try{const r=await verifyReoonEmail(c.email);results.push({contact:c.id,email:c.email,status:r.status,score:r.score,safeToSend:r.safeToSend,outcome:r.outcome});}
      catch(error){results.push({contact:c.id,email:c.email,status:'unknown',score:null,safeToSend:false,outcome:'error',error:error.message});}
    }
  }));
  const persisted=results.filter(r=>r.outcome!=='error').map(r=>({contact:r.contact,status:r.status}));
  if(persisted.length)perform(state,'record-verification',{workspace:input.workspace,project:input.project,lead:input.lead,results:persisted});
  const previous=state.revision;state.revision++;
  if(!(await store.save(state.revision,encodeState(state),previous)))throw requestError(409,'The workspace changed. Refresh and try again.');
  for(const r of results){
    try{await store.recordVerification({workspace:input.workspace,project:input.project,lead:input.lead,contact:r.contact,email:r.email,status:r.status,score:r.score,safeToSend:r.safeToSend,source:'Reoon'});}
    catch(error){console.error('Verification audit:',error.message);}
  }
  return stateResponse(state,{verified:persisted.length,attempted:results.length,results});
}
// Verify domains of leads whose MX status is not yet resolved (newly landed, or a
// prior error). Mutates state in place; returns true if any lead changed. Bounded so
// bulk imports stay fast — stragglers finish on the next maintain()/action.
async function verifyPendingDomains(state,limit=120){
  const pending=[];
  for(const ws of state.workspaces||[])for(const p of ws.projects||[])for(const l of p.leads||[]){
    if(l.domain&&(!l.domainVerified||l.domainVerified==='pending'||l.domainVerified==='error'))pending.push(l);
  }
  if(!pending.length)return false;
  const batch=pending.slice(0,limit);
  const results=await verifyDomains(batch.map(l=>l.domain));
  const at=new Date().toISOString();
  for(const l of batch){const r=results.get(l.domain);if(r){l.domainVerified=r.status;l.domainCheckedAt=at;}}
  return true;
}
const hash=value=>createHash('sha256').update(String(value)).digest('hex');
function exportAudit(ws,project,from,to,format){
 const rows=ws.audit.filter(e=>(!project||e.project===project)&&(!from||e.at.slice(0,10)>=from)&&(!to||e.at.slice(0,10)<=to)).map(e=>({
  time:e.at,project:e.project,action:e.type,channel:e.channel||'',lead:e.leadId?hash(e.leadId):'',contact:e.email?hash(e.email):''
 }));
  return format==='jsonl'?rows.map(x=>JSON.stringify(x)).join('\n'):['time,project,action,channel,lead,contact',...rows.map(r=>Object.values(r).map(csv).join(','))].join('\n');
 }
  // Real-time mail (IDLE watcher, live SSE stream, shared ingest/CAS write) lives in
  // mail-server.mjs, wired with this app's store/read/encodeState/perform so the request
  // handler below only routes to it rather than owning a stateful background resource.
  const mail=createMailServer({dataDir, store, read, encodeState, requestError, perform});
 const server=createServer(async(req,res)=>{
 try{
   const boundPort=server.address()?.port;
   const hostHeader=String(req.headers.host??'').toLowerCase();
   const hostAllowed=serverMode()?allowedHosts().has(hostHeader):['127.0.0.1:'+boundPort,'localhost:'+boundPort].includes(hostHeader);
   if(!hostAllowed){send(res,403,{error:serverMode()?'Unknown app address.':'Use the local app address.'});return;}
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/api/auth/status'&&req.method==='GET'){
   send(res,200,{authenticated:Boolean(sessionFrom(req)),configured:Boolean(auth.configured)});
    return;
  }
    // Public engagement-tracking endpoints. Hit by remote mail clients with no session, so
    // they run before the auth gate. An unknown token never writes; the pixel always returns
    // a gif (no enumeration oracle), and the click redirect is validated against open-redirect
    // and private-host targets. Inherent caveat: link-scanners and image prefetchers inflate
    // open counts — treat tracking as directional, not exact.
    if(u.pathname.startsWith('/t/o/')&&req.method==='GET'){
      let token='';try{token=decodeURIComponent(u.pathname.slice(5)).replace(/\.gif$/i,'').slice(0,64);}catch{}
      if(token&&rateLimited(token)){res.writeHead(429,{'Content-Type':'text/plain','Cache-Control':'no-store'});res.end('Too many requests');return;}
      try{ // tracking must never break the pixel: swallow any DB/geo fault and still serve the gif
        const sendRec=token&&await store.resolveEmailSend(token);
        if(sendRec){const ip=clientIp(req),loc=await lookupLocation(ip);
          await store.recordEmailEvent({token,workspace:sendRec.workspace,messageId:sendRec.messageId,type:'open',ip,country:loc?.country,region:loc?.region,city:loc?.city});}
      }catch{/* ignore */}
      res.writeHead(200,{'Content-Type':'image/gif','Cache-Control':'no-store, no-cache, must-revalidate','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'});
      res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'));
      return;
    }
    if(u.pathname.startsWith('/t/c/')&&req.method==='GET'){
      let token='';try{token=decodeURIComponent(u.pathname.slice(5)).slice(0,64);}catch{}
      if(token&&rateLimited(token)){res.writeHead(429,{'Content-Type':'text/plain','Cache-Control':'no-store'});res.end('Too many requests');return;}
      const target=safeRedirectTarget(u.searchParams.get('u'));
      if(!target){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});res.end('Not found');return;}
      let sendRec=null;
      try{sendRec=token&&await store.resolveEmailSend(token);}catch{/* DB down → cannot verify token */}
      if(!sendRec){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});res.end('Not found');return;}
      try{const ip=clientIp(req),loc=await lookupLocation(ip); // logging failure must not block the redirect
        await store.recordEmailEvent({token,workspace:sendRec.workspace,messageId:sendRec.messageId,type:'click',url:target.slice(0,2000),ip,country:loc?.country,region:loc?.region,city:loc?.city});
      }catch{/* ignore */}
      res.writeHead(302,{Location:target,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'});
      res.end();
      return;
    }
    // Inbound email viewer: a separate document with its OWN permissive CSP (remote images
    // allowed) loaded in a sandboxed, opaque-origin iframe. Kept before the generic static/
    // client-route handlers so it is never swallowed by the index.html fallback.
    if(u.pathname==='/mailview'&&req.method==='GET'){
      try{
        res.writeHead(200,{'Content-Type':mime.html,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
          'X-Robots-Tag':'noindex, nofollow',
          // Defense in depth: `frame-ancestors 'self'` blocks any third-party page from framing
          // this same-origin document, and `sandbox allow-scripts` forces an opaque origin even
          // if it IS framed — so injected email markup can never read app cookies or call /api
          // with the session. (The iframe's sandbox attribute alone is not enough, since a
          // cross-site <iframe> would omit it.)
          'Content-Security-Policy':"default-src 'none'; img-src * data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src *; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts","Referrer-Policy":"no-referrer"});
        res.end(await readFile(join(root,'public','mailview.html')));
      }catch{/* client disconnected before the response completed */}
      return;
    }
    const publicFile=paths.get(u.pathname);
   if(req.method==='GET'&&publicFile){
    send(res,200,await readFile(join(root,'public',publicFile)),mime[publicFile.split('.').at(-1)]);
    return;
   }
   // Client-side routes are real paths now (no '#'), so any other GET returns the app shell
   // and the browser router resolves it on load. Extension-less segments are treated as
   // routes (route ids never contain a dot); a dotted last segment is a missing file → 404.
   // Only /api/* responses are gated by session.
   if(req.method==='GET'&&!u.pathname.startsWith('/api/')){
    const last=u.pathname.split('/').pop()||'';
    if(!last.includes('.')){send(res,200,await readFile(join(root,'public','index.html')),mime.html);return;}
   }
  if(u.pathname==='/api/auth/login'){
   requirePost(req);
   const input=await body(req,50_000);
   if(input.username!==authUsername||!(await verifyPassword(dataDir,input.password)))throw requestError(401,'Incorrect username or password.');
    const token=createSession();
    res.setHeader('Set-Cookie',sessionCookie(req,token,31536000));
    send(res,200,{ok:true});
    return;
  }
  if(u.pathname==='/api/auth/reset-status'&&req.method==='GET'){
   send(res,200,{configured:Boolean(await readAuth(dataDir))});
   return;
  }
  // Public scheduled-send callback: QStash POSTs here at the scheduled deliverAt time.
  // Verifies QStash signature, loads the stored draft, records it as a sent message,
  // transmits via relay, updates status. No session required (QStash has no cookie).
  if(u.pathname==='/api/mail/scheduled-send'&&req.method==='POST'){
    // Verify QStash signature: HMAC-SHA256 over the raw body using the current or next signing key.
    const sig=String(req.headers['upstash-signature']||'');
    const keys=[process.env.QSTASH_CURRENT_SIGNING_KEY,process.env.QSTASH_NEXT_SIGNING_KEY].filter(Boolean);
    if(!sig||!keys.length)throw requestError(401,'Missing or unconfigured QStash signature.');
    // Read the raw body as text (not parsed JSON) for correct HMAC computation.
    const raw=await new Promise((resolve,reject)=>{
      const chunks=[];let size=0;
      req.on('data',c=>{size+=c.length;if(size>200_000){req.resume();reject(requestError(413,'Body too large.'));}else chunks.push(c);});
      req.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error',reject);
    });
    let valid=false;
    for(const key of keys){
      const expected='sha256='+createHmac('sha256',key).update(raw,'utf8').digest('hex');
      if(sig===expected){valid=true;break;}
    }
    if(!valid)throw requestError(401,'Invalid QStash signature.');
    let input;try{input=JSON.parse(raw);}catch{throw requestError(400,'Invalid JSON body.');}
    const id=String(input.id||'').slice(0,64);
    if(!id)throw requestError(400,'Missing id.');
    const rec=await store.getScheduledSend(id);
    if(!rec)throw requestError(404,'Scheduled send not found.');
    if(rec.status!=='pending'){send(res,200,{ok:true,alreadySent:rec.status});return;}
    let payload;try{payload=JSON.parse(rec.payload);}catch{await store.updateScheduledSend(id,{status:'failed'});throw requestError(500,'Corrupt payload.');}
    // Load mailbox credentials from encrypted mail.json (never stored in the payload).
    const settings=await loadMailSettings(dataDir);
    if(!settings||!settings.user)throw requestError(400,'Mailbox not configured; cannot send scheduled email.');
    // Record the message in the workspace state (Sent folder), then transmit via relay.
    // CAS retry: reload and re-perform if the revision changed between read and save.
    let saved=false;
    let status='sent',err='',message=null,result=null;
    for(let attempt=0;attempt<4&&!saved;attempt++){
      const state=await read();
      const ws=state.workspaces.find(w=>w.id===payload.workspace);
      if(!ws){await store.updateScheduledSend(id,{status:'failed'});throw requestError(410,'Workspace was deleted; cannot send scheduled email.');}
      result=perform(state,'thread-send',{workspace:ws.id,subject:payload.subject||'',to:payload.to||[],cc:payload.cc||[],bodyHtml:payload.html||'',bodyText:payload.text||htmlToText(payload.html||'')});
      message=result.messages?result.messages.at(-1):null;
      status='sent';err='';
      try{await sendViaRelay({from:settings.user,to:payload.to||[],cc:payload.cc||[],subject:payload.subject||'',html:payload.html||'',text:payload.text||htmlToText(payload.html||''),smtpUser:settings.user,smtpPass:settings.password||''});}
      catch(error){status='failed';err=error.message||String(error);}
      if(message)perform(state,'thread-send-status',{workspace:ws.id,threadId:result.thread,messageId:message.id,status,error:err});
      const previous=state.revision;state.revision++;
      saved=await store.save(state.revision,encodeState(state),previous);
      if(!saved&&attempt===3)throw requestError(409,'Concurrent write conflict. Please retry.');
    }
    await store.updateScheduledSend(id,{status,messageId:message?message.id:null,threadId:result.thread||null});
    if(status==='failed')throw requestError(502,'Scheduled send failed: '+err);
    send(res,200,{ok:true,sent:true});return;
  }
  // Public ICP worker callback: QStash POSTs {runId} here. Verifies the QStash signature,
  // drains one budgeted slice of the run's pending candidates, records judgements, and
  // self-reschedules the next tick while work + daily budget remain. No session (QStash).
  if(u.pathname==='/api/icp/worker'&&req.method==='POST'){
    const sig=String(req.headers['upstash-signature']||'');
    const keys=[process.env.QSTASH_CURRENT_SIGNING_KEY,process.env.QSTASH_NEXT_SIGNING_KEY].filter(Boolean);
    if(!sig||!keys.length)throw requestError(401,'Missing or unconfigured QStash signature.');
    const raw=await new Promise((resolve,reject)=>{
      const chunks=[];let size=0;
      req.on('data',c=>{size+=c.length;if(size>200_000){req.resume();reject(requestError(413,'Body too large.'));}else chunks.push(c);});
      req.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error',reject);
    });
    if(!verifyQStashSignature(raw,sig,keys))throw requestError(401,'Invalid QStash signature.');
    let input;try{input=JSON.parse(raw);}catch{throw requestError(400,'Invalid JSON body.');}
    const runId=String(input.runId||'').slice(0,64);
    if(!runId)throw requestError(400,'Missing runId.');
    const run=await store.getIcpRun(runId);
    if(!run||run.status==='done'){send(res,200,{ok:true,skipped:'no-work'});return;}
    await icpBudgetLock.run(async()=>{
    const state=await load();
    const ws=state.workspaces.find(w=>w.id===run.workspace);
    const config=ws?.icpConfig||defaultIcpConfig();
    const spentToday=await store.icpCreditsSpentToday();
    const budgetRemaining=Math.max(0,(Number(config.maxCreditsPerDay)||50)-spentToday);
    const project=ws?.projects.find(x=>x.id===run.project);
    const invoke=createInvoker();
    const governor=createGovernor({maxCreditsPerDay:config.maxCreditsPerDay});
    const sourceUses=await store.icpSourceUsesToday();let daySpent=spentToday;
    // Seed the queue once: a fresh run has no candidates until discovery finds them.
    if((await store.countIcpCandidates(runId))===0){
      const disc=await discover({runId,workspace:run.workspace,project:run.project,targeting:project?.targeting||{},config,invoke,governor,spentToday:daySpent,insertCandidate:(c)=>store.insertIcpCandidate(c),recordCost:(e)=>store.recordIcpCost(e)}).catch(()=>({seeded:0}));
      if(disc&&typeof disc.spent==='number')daySpent=disc.spent;
    }
    const out=await runWorkerTick({
      loadRun:async()=>({id:runId,status:run.status,budgetRemaining}),
      loadPending:()=>store.listPendingIcpCandidates(runId),
      processOne:async(c)=>{const res=await evaluate(c,{runId,config,invoke,governor,spentToday:daySpent,sourceUses,
        computeJev:async(cand)=>{if(!jevAvailable()||!project)return null;try{const {request,basis,lead}=jevInput(project,{name:cand.name,domain:cand.domain,country:cand.region,description:cand.entity||''});const r=await scoreWithJev({request,basis,lead});return Math.round((r.score/4)*100);}catch{return null;}},
        buildLiquidMessages:(cand)=>[{role:'user',content:'Company: '+(cand.name||cand.domain||'')+'. Region: '+(cand.region||'')+'. Is this a fit for the ICP? Reply verdict fit or no.'}],
        hasFinding:(id)=>store.getIcpFinding(id),
        recordEvidence:(e)=>store.recordIcpEvidence(e),recordVote:(v)=>store.recordIcpVote(v),recordFinding:(f)=>store.recordIcpFinding(f),recordCost:(e)=>store.recordIcpCost(e)});daySpent=res.spent;return res;},
      recordCost:async()=>{},
      setStatus:(s)=>store.updateIcpRunStatus(runId,s),
      config,
      baseUrl:trackingBaseUrl(req).replace(/\/+$/,''),
    });
    send(res,200,{ok:true,...out});
    });return;
  }
  const session=sessionFrom(req);
  if(!session){send(res,401,{error:'Please log in.'});return;}
  if(u.pathname==='/api/auth/logout'){
    requirePost(req);destroySession(req);
    res.setHeader('Set-Cookie',sessionCookie(req,'',0));
   send(res,200,{ok:true});return;
  }
  if(u.pathname==='/api/auth/change-password'){
   requirePost(req);
   const input=await body(req,50_000);
   if(!(await verifyPassword(dataDir,input.currentPassword)))throw requestError(401,'Current password is incorrect.');
    await setPassword(dataDir,input.newPassword);clearSessions();
    const token=createSession();
    res.setHeader('Set-Cookie',sessionCookie(req,token,31536000));
   send(res,200,{ok:true});return;
  }
  if(u.pathname==='/api/state'&&req.method==='GET'){send(res,200,stateResponse(await load()));return;}
  // Mailbox (IMAP) settings for Thread. The password is stored encrypted in the data dir
  // and never returned to the browser — only a masked view comes back here.
  if(u.pathname==='/api/mail'&&req.method==='GET'){send(res,200,await mailSettingsPublic(dataDir));return;}
  // Engagement summary for one sent message. Session-gated (below the /api auth gate), so
  // tracking events are never exposed unauthenticated.
  // Session-gated: list pending scheduled sends for the current workspace.
  if(u.pathname==='/api/mail/scheduled'&&req.method==='GET'){
    const state=await read();
    const ws=state.workspaces.find(w=>w.id===(u.searchParams.get('workspace')||state.active));
    if(!ws){send(res,404,{error:'Workspace unavailable.'});return;}
    const items=await store.listScheduledSends(ws.id);
    send(res,200,{items});return;
  }
  if(u.pathname==='/api/mail/tracking'&&req.method==='GET'){
    const messageId=String(u.searchParams.get('messageId')||'').slice(0,80);
    if(!messageId){send(res,400,{error:'messageId required.'});return;}
    const events=await store.listEmailEvents(messageId);
    const opens=events.filter(x=>x.type==='open'),clicks=events.filter(x=>x.type==='click');
    const locations=[...new Set([...opens,...clicks].map(x=>[x.country,x.region,x.city].filter(Boolean).join(', ')).filter(Boolean))];
    send(res,200,{events,openCount:opens.length,lastOpen:opens.length?opens.at(-1).at:null,clickCount:clicks.length,locations});
    return;
  }
  if(u.pathname==='/api/mail/save'){
    requirePost(req);
    const input=await body(req,50_000);
    // Bind the mailbox to a concrete workspace so the IDLE watcher ingests there instead
    // of the browser-driven active workspace. Default to the first workspace and reject an
    // unknown id, so live intake can never be stranded on a stale or hand-typed value.
    const state=await read();
    const workspace=String(input.workspace||state.workspaces[0]?.id||'');
    if(!state.workspaces.some(w=>w.id===workspace))throw requestError(400,'Unknown workspace for the mailbox.');
     await saveMailSettings(dataDir,{...input,workspace});
      await mail.stopWatcher();await mail.startWatcher(); // apply the new mailbox without a process restart
     send(res,200,{ok:true,settings:await mailSettingsPublic(dataDir)});return;
  }
  if(u.pathname==='/api/mail/test'){
    requirePost(req);await body(req,10_000);
    const settings=await loadMailSettings(dataDir);
    if(!settings||!imapConfigured(settings))throw requestError(400,'Save a mailbox address and password first.');
    await assertSafeImapHost(settings.host); // re-validate before dialing (mail.json could be hand-edited)
    try{
      const out=await fetchRecentMail({...settings,limit:5});
      send(res,200,{ok:true,fetched:out.length,latest:out[0]?{subject:out[0].subject,date:out[0].date}:null});
    }catch(error){
      // Log the real upstream detail server-side only; never reflect it to the browser
      // (it could turn the connect into an internal-service oracle).
      console.error('IMAP test connection failed:',error.response||error.message||error);
      throw requestError(502,'Could not connect to the mailbox. Check the host, port and credentials, then try again.');
    }
    return;
  }
  if(u.pathname==='/api/mail/fetch'){
    requirePost(req);
    const input=await body(req,10_000);
    const settings=await loadMailSettings(dataDir);
    if(!settings||!imapConfigured(settings))throw requestError(400,'Save a mailbox address and password first.');
    await assertSafeImapHost(settings.host); // re-validate before dialing (mail.json could be hand-edited)
    // Check the client's revision BEFORE the (slow) IMAP fetch so a stale request is
    // rejected without spending a network round-trip. ingestMail re-loads and CAS-saves,
    // so a concurrent write (including the IDLE watcher) is still handled safely.
    const state=await load();
    if(input.revision!==undefined&&input.revision!==state.revision)throw requestError(409,'The workspace changed. Refresh and try again.');
    let messages;
    try{messages=await fetchRecentMail({...settings,limit:Math.min(50,Number(input.limit)||20)});}
    catch(error){
      console.error('IMAP fetch failed:',error.response||error.message||error);
      throw requestError(502,'Could not fetch mail. Check the mailbox settings and try again.');
    }
    const result=await mail.ingestMail(messages,{workspace:input.workspace});
    send(res,200,stateResponse(await read(),result));return;
  }
  if(u.pathname==='/api/mail/send'){
    // Transmit an ALREADY-RECORDED outgoing message (the client records via /api/action, then
    // calls this only when the server advertised mailSend). Safe by default: refuses with 503
    // unless MAIL_RELAY_URL + MAIL_RELAY_SECRET are set, so an unconfigured install never sends.
    requirePost(req);
    const input=await body(req,200_000);
    if(!sendConfigured())throw requestError(503,'Set MAIL_RELAY_URL and MAIL_RELAY_SECRET to enable sending.');
    const settings=await loadMailSettings(dataDir);
    if(!settings||!settings.user)throw requestError(400,'Save a mailbox address first — it is used as the sender.');
    const state=await read();
    const ws=state.workspaces.find(w=>w.id===(input.workspace||state.active));
    if(!ws)throw requestError(404,'Workspace unavailable.');
    const thread=ws.threads.find(t=>t.id===input.threadId);
    if(!thread)throw requestError(404,'Conversation unavailable.');
    const message=input.messageId?thread.messages.find(m=>m.id===input.messageId):thread.messages.at(-1);
    if(!message)throw requestError(404,'Message unavailable.');
    // smtpUser/smtpPass reuse the saved mailbox login so the relay never has to store the password.
    const email={from:settings.user,fromName:ws.members[0]?.name||'',
      to:message.to.map(p=>p.email).filter(Boolean),cc:message.cc.map(p=>p.email).filter(Boolean),
      subject:thread.subject||'(no subject)',html:message.bodyHtml||'',text:message.bodyText||'',
      smtpUser:settings.user,smtpPass:settings.password||''};
    // Opt-in engagement tracking: only the relayed copy gets a pixel + wrapped links; the
    // stored Sent message keeps its original clean, human markup. Off unless MAIL_TRACKING=1.
    if(process.env.MAIL_TRACKING==='1'){
      const token=newTrackingToken(),base=trackingBaseUrl(req);
      await store.recordEmailSend({token,workspace:ws.id,messageId:message.id,threadId:thread.id,subject:email.subject});
      email.html=wrapLinks(email.html,base,token)+trackingPixel(base,token);
      email.text=wrapTextLinks(email.text,base,token);
    }
    let status='sent',err='';
    try{await sendViaRelay(email);}catch(error){status='failed';err=error.message;}
    perform(state,'thread-send-status',{workspace:ws.id,threadId:thread.id,messageId:message.id,status,error:err});
    const previous=state.revision;state.revision++;
    if(!(await store.save(state.revision,encodeState(state),previous)))throw requestError(409,'The workspace changed. Refresh and try again.');
    if(status==='failed')throw requestError(502,'Saved to Sent, but delivery failed: '+(err||'the mail relay rejected the message.'));
    send(res,200,stateResponse(state,{sent:true}));return;
  }
  // Schedule an outbound email: store the draft in scheduled_sends and enqueue a QStash
  // delayed message that POSTs to /api/mail/scheduled-send at sendAt.
  if(u.pathname==='/api/mail/schedule'){
    requirePost(req);
    const input=await body(req,200_000);
    const sendAt=String(input.sendAt||'');
    if(!sendAt||isNaN(Date.parse(sendAt)))throw requestError(400,'A valid sendAt datetime is required.');
    if(Date.parse(sendAt)<Date.now()-60_000)throw requestError(400,'sendAt must be in the future.');
    const draft=input.draft;
    if(!draft||typeof draft!=='object')throw requestError(400,'Missing draft payload.');
    if(!Array.isArray(draft.to)||!draft.to.length)throw requestError(400,'At least one recipient is required.');
    if(!Array.isArray(draft.cc))draft.cc=[];
    if(typeof draft.subject!=='string')draft.subject='';
    if(typeof draft.bodyHtml!=='string')draft.bodyHtml='';
    const state=await read();
    const ws=state.workspaces.find(w=>w.id===(input.workspace||state.active));
    if(!ws)throw requestError(404,'Workspace unavailable.');
    const id=newScheduleId();
    // Do NOT store smtp credentials in the payload — they are loaded from encrypted mail.json at send time.
    const payload=JSON.stringify({workspace:ws.id,subject:draft.subject||'',to:draft.to||[],cc:draft.cc||[],html:draft.bodyHtml||'',text:draft.bodyText||''});
    await store.recordScheduledSend({id,workspace:ws.id,messageId:null,threadId:null,payload,sendAt:new Date(sendAt).toISOString()});
    let qstashId=null;
    try{qstashId=await enqueueQStashDelay(id,sendAt,trackingBaseUrl(req).replace(/\/+$/,''));}
    catch(error){await store.updateScheduledSend(id,{status:'failed'});throw requestError(502,'Failed to enqueue scheduled send: '+error.message);}
    if(qstashId)await store.updateScheduledSend(id,{qstashId});
    send(res,200,{ok:true,id});return;
  }
  // Cancel a scheduled send: delete the row and the QStash delayed message.
  if(u.pathname==='/api/mail/schedule/cancel'){
    requirePost(req);
    const input=await body(req,50_000);
    const id=String(input.id||'').slice(0,64);
    if(!id)throw requestError(400,'Missing id.');
    const rec=await store.getScheduledSend(id);
    if(!rec)throw requestError(404,'Scheduled send not found.');
    if(rec.qstashId)await cancelQStashDelay(rec.qstashId);
    await store.deleteScheduledSend(id);
    send(res,200,{ok:true});return;
  }
  if(u.pathname==='/api/mail/stream'&&req.method==='GET'){
    // Live inbox updates for the Thread view. send() always ends the response, so this
    // route writes the SSE headers/body directly and keeps the socket open. It sits after
    // the session gate (sessionFrom → 401), so it is never exposed unauthenticated.
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform',Connection:'keep-alive','X-Accel-Buffering':'no'});
    res.write('retry: 3000\n\n');
    res.write('data: '+JSON.stringify({hello:true})+'\n\n');
    mail.addSseClient(res);
    // On a failed keep-alive write the socket is already gone; deregister it immediately so
    // a dead client cannot linger in the set (and keep erroring) before its 'close' fires.
    const ping=setInterval(()=>{try{res.write(': ping\n\n');}catch{clearInterval(ping);mail.removeSseClient(res);}},25_000);
    ping.unref?.();
    req.on('close',()=>{clearInterval(ping);mail.removeSseClient(res);});
    return;
  }
  if(u.pathname==='/api/import-preview'){
    requirePost(req);
    const input=await body(req,10_000_000),state=await read();
    const result=perform(state,'import-preview',input);
    send(res,200,{result,revision:state.revision});return;
  }
  if(u.pathname==='/api/action'){
    requirePost(req);
    const input=await body(req,10_000_000);
    if(input.type==='jev-score'){send(res,200,await scoreLead(input.input,input.revision));return;}
    if(input.type==='jev-batch'){send(res,200,await scoreBatch(input.input,input.revision));return;}
    const state=await load();
    if(input.type==='import'&&input.input?.batchId){
      const {workspace,project,batchId}=input.input;
      if(typeof batchId!=='string'||!/^[\da-f-]{36}$/i.test(batchId))throw Object.assign(new Error('Invalid import batch ID.'),{status:400});
      const existing=state.workspaces.find(w=>w.id===workspace)?.projects.find(p=>p.id===project)?.imports.find(r=>r.batchId===batchId);
      if(existing){
       if(existing.batchHash&&existing.batchHash!==hash(JSON.stringify([input.input.label,input.input.rows]))){send(res,409,{error:'The import batch was already used for different rows.'});return;}
       send(res,200,stateResponse(state,existing));return;
      }
      input.input.batchHash=hash(JSON.stringify([input.input.label,input.input.rows]));
    }
    if(input.type==='import-preview'){send(res,400,{error:'Use the import preview endpoint.'});return;}
    if(input.revision!==state.revision){send(res,409,{error:'The workspace changed. Refresh and try again.'});return;}
    const result=perform(state,input.type,input.input);
    reconcileAssignments(state);
    await verifyPendingDomains(state);
    refreshRollups(state);
    const previous=state.revision;state.revision++;
    if(!(await store.save(state.revision,encodeState(state),previous))){send(res,409,{error:'The workspace changed. Refresh and try again.'});return;}
    // ICP agent: a registration action with the agent enabled starts a background run.
    // Dormant unless ws.icpConfig.enabled; never fails the user's action if QStash is absent.
    if(input.type==='project-add'||input.type==='targeting'){
      try{
        const iws=state.workspaces.find(w=>w.id===(input.input?.workspace||state.active));
        const pid=input.type==='project-add'?result?.project:input.input?.project;
        const ip=iws?.projects.find(x=>x.id===pid);
        const plan=planEnqueue({type:input.type,workspace:iws,project:ip});
        if(plan){
          const existing=await store.getActiveIcpRun(plan.workspaceId,plan.projectId,plan.criteriaHash);
          if(!existing){
            const runId=randomUUID();
            await store.createIcpRun({id:runId,workspace:plan.workspaceId,project:plan.projectId,criteriaHash:plan.criteriaHash,status:'queued'});
            await publishTick(runId,trackingBaseUrl(req).replace(/\/+$/,'')).catch(async()=>{try{await store.updateIcpRunStatus(runId,'idle');}catch{}});
          }
        }
      }catch{}
    }
    send(res,200,stateResponse(state,result));return;
  }
  // ICP admin queue: list runs + pending-review findings for a workspace.
  if(u.pathname==='/api/icp/queue'&&req.method==='GET'){
    const state=await load();
    const ws=state.workspaces.find(w=>w.id===String(u.searchParams.get('workspace')||''))||state.workspaces[0];
    if(!ws){send(res,200,{runs:[],findings:[]});return;}
    send(res,200,{runs:await store.listIcpRuns(ws.id),findings:await store.listPendingReviewFindings(ws.id)});return;
  }
  // Promote a pending-review ICP finding into a real lead. Domain-duplicate and lead-cap guards
  // live in lead-add and surface as normal errors; a rejected promote leaves the finding queued.
  if(u.pathname==='/api/icp/promote'&&req.method==='POST'){
    requirePost(req);
    const input=await body(req,50_000);
    const cand=await store.getIcpCandidate(String(input.candidateId||'').slice(0,64));
    if(!cand)throw requestError(404,'Candidate not found.');
    let saved=false;
    for(let attempt=0;attempt<4&&!saved;attempt++){
      const state=await load();
      perform(state,'lead-add',promotePayload(cand));
      reconcileAssignments(state);
      const previous=state.revision;state.revision++;
      saved=await store.save(state.revision,encodeState(state),previous);
      if(!saved&&attempt===3)throw requestError(409,'Concurrent write conflict. Please retry.');
    }
    await store.markIcpFindingPromoted(cand.id);
    send(res,200,{ok:true});return;
  }
  // Dismiss a pending-review finding (e.g. domain already a lead, or not wanted) so it leaves the queue.
  if(u.pathname==='/api/icp/dismiss'&&req.method==='POST'){
    requirePost(req);
    const input=await body(req,50_000);
    const cand=await store.getIcpCandidate(String(input.candidateId||'').slice(0,64));
    if(!cand)throw requestError(404,'Candidate not found.');
    await store.dismissIcpFinding(cand.id);
    send(res,200,{ok:true});return;
  }
  // Contact Finder Agent (#7): discover decision-makers for a lead, email via LimaData/FullEnrich,
  // verify via Reoon, attach as contacts. Uses a SEPARATE daily budget (contactDailyBudget).
  if(u.pathname==='/api/icp/find-contact'&&req.method==='POST'){
    requirePost(req);
    const input=await body(req,50_000);
    const state=await load();
    const ws=state.workspaces.find(w=>w.id===(input.workspace||state.active));
    const p=ws?.projects.find(x=>x.id===input.project);
    const l=p?.leads.find(x=>x.id===input.lead);
    if(!l)throw requestError(404,'Lead unavailable.');
    const leadKey=ws.id+':'+p.id+':'+l.id;
    if(activeContactLeads.has(leadKey))throw requestError(409,'A decision-maker search is already running for this lead.');
    activeContactLeads.add(leadKey);
    try{
      await contactBudgetLock.run(async()=>{
      const cfg=ws.icpConfig||defaultIcpConfig();
      const budget=Math.max(0,Number(cfg.contactDailyBudget)||0);
      if(await store.contactCreditsToday()>=budget)throw requestError(429,'Contact Finder daily budget reached for today.');
      // Firecrawl per-day cap (config.perSourceCaps.Firecrawl): 0 = disabled; count attempts today.
      const fcCap=Number((cfg.perSourceCaps||{}).Firecrawl)||0;
      let fcUsed=fcCap>0?((await store.icpSourceUsesToday()).Firecrawl||0):0;
      const collected=[];
      // Network happens here, BEFORE any state write — no DB transaction/row lock is held across provider calls.
      const found=await runContactFinder({
        company:{domain:l.domain,name:l.name},
        providers:cfg.contactProviders||['limadata'],
        mobile:!!cfg.contactIncludeMobile,
        existingContacts:l.contacts||[],
        alreadyAttempted:(name,domain)=>store.alreadyAttemptedToday(domain,name),
        recordAttempt:(name,domain)=>store.recordContactAttempt(domain,name,'contact'),
        verification:{ get:(email)=>store.getVerification(email), upsert:(email,v)=>store.upsertVerification(email,v) },
        firecrawl:{ allowed:async()=>fcCap>0&&fcUsed<fcCap, record:async()=>{fcUsed++;await store.recordIcpCost({runId:'contact',tool:'Firecrawl',units:1,credits:0,committed:true});} },
        recordCost:(e)=>store.recordIcpCost({runId:'contact',tool:e.tool,units:e.units||1,credits:e.credits,committed:true}),
        attach:(c)=>collected.push(c),
      });
      if(!collected.length){send(res,200,{ok:true,added:0,attempted:found.attempted||0,skipped:found.skipped||0,contacts:[]});return;}
      let saved=false,out=null;
      for(let attempt=0;attempt<4&&!saved;attempt++){
        const s2=await load();
        out=perform(s2,'icp-contacts-add',{workspace:ws.id,project:p.id,lead:l.id,contacts:collected});
        reconcileAssignments(s2);
        const previous=s2.revision;s2.revision++;
        saved=await store.save(s2.revision,encodeState(s2),previous);
        if(!saved&&attempt===3)throw requestError(409,'Concurrent write conflict. Please retry.');
      }
      send(res,200,{ok:true,...out});
      });return;
    }finally{activeContactLeads.delete(leadKey);}
  }
  if(u.pathname==='/api/search'){
    requirePost(req);
    const input=await body(req);
    send(res,200,{rows:await search(input,['firecrawl','perplexity'].includes(input.source)?await read():await load())});return;
  }
  if(u.pathname==='/api/contact-email'){
    requirePost(req);
    const input=await body(req);
    send(res,200,await lookupContactEmail(await read(),input));return;
  }
  if(u.pathname==='/api/verify-emails'){
    requirePost(req);
    const input=await body(req);
    send(res,200,await verifyContactEmails(input));return;
  }
  if(u.pathname==='/api/audit'&&req.method==='GET'){
    const ws=(await load()).workspaces.find(w=>w.id===u.searchParams.get('workspace'));if(!ws){send(res,404,{error:'Workspace unavailable.'});return;}
    const format=u.searchParams.get('format')==='jsonl'?'jsonl':'csv';
    res.setHeader('Content-Disposition','attachment; filename="outreach-audit.'+format+'"');
    send(res,200,exportAudit(ws,u.searchParams.get('project'),u.searchParams.get('from'),u.searchParams.get('to'),format),'text/plain; charset=utf-8');return;
  }
  if(req.method!=='GET'||!publicFile){send(res,404,{error:'Not found.'});return;}
 }catch(error){
  send(res,error.status||500,{error:error.status?error.message:'The local app could not complete that request.'});
  if(!error.status)console.error(error.stack);
 }
 });
// Cap stalled/slow-client connections so they cannot pile up on a low-resource machine.
server.requestTimeout=120_000;
server.headersTimeout=60_000;
server.keepAliveTimeout=5_000;
const dailyInterval=setInterval(()=>{maintain().catch(error=>console.error('Daily worklist:',error.message));},300_000);
dailyInterval.unref();
return {
 server,
 port,
 listen:()=>new Promise((resolveListen,rejectListen)=>{
  const onError=error=>{server.off('listening',onListening);rejectListen(error);};
  const onListening=()=>{server.off('error',onError);resolveListen(server);};
  server.once('error',onError);
  server.once('listening',onListening);
   server.listen(port,serverMode()?'0.0.0.0':'127.0.0.1',()=>{
    const where=serverMode()?'listening on 0.0.0.0:'+server.address().port+' (server mode)':'http://localhost:'+server.address().port+'/';
    const storeLabel=store.backend==='postgres'?'Neon Postgres (DATABASE_URL)':'local SQLite '+join(dataDir,'outreach.sqlite');
     console.log('Vitalise · '+where+' · store: '+storeLabel);
      mail.startWatcher(); // transient boot failures retry internally (see mail-server.mjs)
    });
 }),
 close:()=>new Promise(resolveClose=>{
    const finish=async()=>{clearInterval(dailyInterval);await mail.stopWatcher();Promise.resolve(store.close()).then(()=>resolveClose(),()=>resolveClose());};
  if(server.listening)server.close(finish);else finish();
 })
};
}

const isMain=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(isMain){
 if(enforceTlsVerification())console.log('Note: NODE_TLS_REJECT_UNAUTHORIZED=0 was inherited from the environment; TLS certificate verification is enforced regardless.');
 const app=await createApp();
 app.server.on('error',error=>{
  if(error.code==='EADDRINUSE')console.error('Vitalise could not start: port '+app.port+' is already in use. Close the other instance or set PORT to another port.');
  else if(error.code==='EACCES')console.error('Vitalise could not bind port '+app.port+': permission denied.');
  else console.error('Server error:',error.message);
  process.exitCode=1;
 });
 process.on('unhandledRejection',reason=>console.error('Unhandled rejection:',reason&&reason.stack||reason));
 // Keep the local app alive if an error escapes a request; log it and let the process continue.
 process.on('uncaughtException',error=>console.error('Uncaught exception:',error&&error.stack||error));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{
  app.server.closeAllConnections?.();
  app.server.close(()=>process.exit(0));
  setTimeout(()=>process.exit(0),5000).unref();
 });
 await app.listen();
}

