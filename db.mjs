// Single async interface over the workspace_state table.
// Backend is chosen by env: DATABASE_URL set -> Postgres (Neon); otherwise SQLite.
// The SQLite file is a fallback, not a replica - see openStore and OUTREACH_REQUIRE_NEON.
// pg is imported lazily: the SQLite path loads no packages at all, and pg is only required
// when DATABASE_URL selects Postgres. It is the project's one approved dependency (AGENTS.md §5).
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// An inherited NODE_TLS_REJECT_UNAUTHORIZED=0 - set by CI sandboxes and agent shells for their
// own proxying - silently disables certificate verification for every HTTPS request this process
// makes, including the Neon connection and each provider call that carries lead PII. This app does
// not honour it: verification is always enforced, and the variable is deleted so the lazily
// imported pg client cannot inherit it either. Returns true when an override was discarded.
export function enforceTlsVerification(){
 const wasDisabled=process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0';
 if(wasDisabled)delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
 return wasDisabled;
}

const SQLITE_SCHEMA='PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS workspace_state(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS verification_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT, project TEXT, lead TEXT, contact TEXT, email TEXT, status TEXT, score INTEGER, safe_to_send INTEGER, source TEXT, verified_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS email_sends(token TEXT PRIMARY KEY, workspace TEXT, message_id TEXT, thread_id TEXT, subject TEXT, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS email_events(id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT, workspace TEXT, message_id TEXT, type TEXT, url TEXT, ip TEXT, country TEXT, region TEXT, city TEXT, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS scheduled_sends(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, message_id TEXT, thread_id TEXT, payload TEXT NOT NULL, send_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'pending\', qstash_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS mail_settings(id INTEGER PRIMARY KEY CHECK(id=1), host TEXT, port INTEGER, "user" TEXT, mailbox TEXT, tls INTEGER DEFAULT 1, workspace TEXT, salt TEXT, sealed TEXT, saved_at TEXT); CREATE INDEX IF NOT EXISTS email_events_message_idx ON email_events(message_id); CREATE INDEX IF NOT EXISTS email_events_token_idx ON email_events(token); CREATE INDEX IF NOT EXISTS scheduled_sends_status_idx ON scheduled_sends(status, send_at)';
const PG_SCHEMA='CREATE TABLE IF NOT EXISTS workspace_state(id integer PRIMARY KEY CHECK(id=1), revision integer NOT NULL, document text NOT NULL); CREATE TABLE IF NOT EXISTS verification_audit(id bigserial PRIMARY KEY, workspace text, project text, lead text, contact text, email text, status text, score integer, safe_to_send boolean, source text, verified_at timestamptz NOT NULL DEFAULT now()); CREATE OR REPLACE FUNCTION record_verification(p_workspace text, p_project text, p_lead text, p_contact text, p_email text, p_status text, p_score integer, p_safe boolean, p_source text) RETURNS void AS $$ BEGIN INSERT INTO verification_audit(workspace,project,lead,contact,email,status,score,safe_to_send,source) VALUES (p_workspace,p_project,p_lead,p_contact,p_email,p_status,p_score,p_safe,p_source); END $$ LANGUAGE plpgsql; CREATE TABLE IF NOT EXISTS email_sends(token text PRIMARY KEY, workspace text, message_id text, thread_id text, subject text, created_at timestamptz NOT NULL DEFAULT now()); CREATE TABLE IF NOT EXISTS email_events(id bigserial PRIMARY KEY, token text, workspace text, message_id text, type text, url text, ip text, country text, region text, city text, created_at timestamptz NOT NULL DEFAULT now()); CREATE TABLE IF NOT EXISTS scheduled_sends(id text PRIMARY KEY, workspace text NOT NULL, message_id text, thread_id text, payload text NOT NULL, send_at timestamptz NOT NULL, status text NOT NULL DEFAULT \'pending\', qstash_id text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()); CREATE TABLE IF NOT EXISTS mail_settings(id integer PRIMARY KEY CHECK(id=1), host text, port integer, "user" text, mailbox text, tls boolean DEFAULT true, workspace text, salt text, sealed text, saved_at timestamptz DEFAULT now()); CREATE INDEX IF NOT EXISTS email_events_message_idx ON email_events(message_id); CREATE INDEX IF NOT EXISTS email_events_token_idx ON email_events(token); CREATE INDEX IF NOT EXISTS scheduled_sends_status_idx ON scheduled_sends(status, send_at)';

const ICP_SQLITE_SCHEMA=' CREATE TABLE IF NOT EXISTS icp_runs(id TEXT PRIMARY KEY, workspace TEXT, project TEXT, criteria_hash TEXT, status TEXT, credits_used INTEGER DEFAULT 0, created_at TEXT, updated_at TEXT); CREATE TABLE IF NOT EXISTS icp_tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, candidate_id TEXT, step TEXT, status TEXT, idempotency_key TEXT UNIQUE, attempts INTEGER DEFAULT 0, checkpoint TEXT, updated_at TEXT); CREATE TABLE IF NOT EXISTS icp_candidates(id TEXT PRIMARY KEY, run_id TEXT, workspace TEXT, project TEXT, entity TEXT, domain TEXT, name TEXT, abn TEXT, acn TEXT, region TEXT, dedup_key TEXT UNIQUE, created_at TEXT); CREATE TABLE IF NOT EXISTS icp_evidence(id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id TEXT, signal TEXT, claim TEXT, source TEXT, url TEXT, grade TEXT, content_hash TEXT, collected_at TEXT); CREATE TABLE IF NOT EXISTS icp_votes(id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id TEXT, voter TEXT, score INTEGER, verdict TEXT, model TEXT, created_at TEXT); CREATE TABLE IF NOT EXISTS icp_findings(id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id TEXT, confidence INTEGER, decision TEXT, created_at TEXT); CREATE TABLE IF NOT EXISTS cost_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, tool TEXT, units INTEGER, credits INTEGER, reserved INTEGER DEFAULT 0, committed INTEGER DEFAULT 0, ts TEXT); CREATE TABLE IF NOT EXISTS source_scores(tool TEXT, evidence_type TEXT, score INTEGER, uses INTEGER DEFAULT 0, verified_uses INTEGER DEFAULT 0, updated_at TEXT, PRIMARY KEY(tool,evidence_type)); CREATE TABLE IF NOT EXISTS email_verifications(email TEXT PRIMARY KEY, status TEXT, day TEXT, today_count INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, next_day TEXT, safe_to_send INTEGER DEFAULT 0, updated_at TEXT); CREATE TABLE IF NOT EXISTS contact_attempts(id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL, name TEXT NOT NULL, day TEXT NOT NULL, provider TEXT, ts TEXT NOT NULL, UNIQUE(domain,name,day)); CREATE INDEX IF NOT EXISTS icp_tasks_run_idx ON icp_tasks(run_id); CREATE INDEX IF NOT EXISTS icp_findings_cand_idx ON icp_findings(candidate_id)';
const ICP_PG_SCHEMA=' CREATE TABLE IF NOT EXISTS icp_runs(id text PRIMARY KEY, workspace text, project text, criteria_hash text, status text, credits_used integer DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS icp_tasks(id bigserial PRIMARY KEY, run_id text, candidate_id text, step text, status text, idempotency_key text UNIQUE, attempts integer DEFAULT 0, checkpoint text, updated_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS icp_candidates(id text PRIMARY KEY, run_id text, workspace text, project text, entity text, domain text, name text, abn text, acn text, region text, dedup_key text UNIQUE, created_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS icp_evidence(id bigserial PRIMARY KEY, candidate_id text, signal text, claim text, source text, url text, grade text, content_hash text, collected_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS icp_votes(id bigserial PRIMARY KEY, candidate_id text, voter text, score integer, verdict text, model text, created_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS icp_findings(id bigserial PRIMARY KEY, candidate_id text, confidence integer, decision text, created_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS cost_ledger(id bigserial PRIMARY KEY, run_id text, tool text, units integer, credits integer, reserved integer DEFAULT 0, committed integer DEFAULT 0, ts timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS source_scores(tool text, evidence_type text, score integer, uses integer DEFAULT 0, verified_uses integer DEFAULT 0, updated_at timestamptz DEFAULT now(), PRIMARY KEY(tool,evidence_type)); CREATE TABLE IF NOT EXISTS email_verifications(email text PRIMARY KEY, status text, day text, today_count integer DEFAULT 0, attempts integer DEFAULT 0, next_day text, safe_to_send boolean DEFAULT false, updated_at timestamptz DEFAULT now()); CREATE TABLE IF NOT EXISTS contact_attempts(id bigserial PRIMARY KEY, domain text NOT NULL, name text NOT NULL, day text NOT NULL, provider text, ts timestamptz DEFAULT now(), UNIQUE(domain,name,day)); CREATE INDEX IF NOT EXISTS icp_tasks_run_idx ON icp_tasks(run_id); CREATE INDEX IF NOT EXISTS icp_findings_cand_idx ON icp_findings(candidate_id)';

function openSqlite(providedDb,dataDir){
 const ownsDb=!providedDb;
 const db=providedDb||new DatabaseSync(join(dataDir,'outreach.sqlite'));
   db.exec(SQLITE_SCHEMA + ';' + ICP_SQLITE_SCHEMA);
  const get=db.prepare('SELECT revision,document FROM workspace_state WHERE id=1');
  const ins=db.prepare('INSERT OR IGNORE INTO workspace_state VALUES (1,0,?)');
  const upd=db.prepare('UPDATE workspace_state SET revision=?,document=? WHERE id=1 AND revision=?');
  const insAudit=db.prepare('INSERT INTO verification_audit(workspace,project,lead,contact,email,status,score,safe_to_send,source,verified_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const insSend=db.prepare('INSERT OR IGNORE INTO email_sends(token,workspace,message_id,thread_id,subject,created_at) VALUES (?,?,?,?,?,?)');
  const getSend=db.prepare('SELECT workspace,message_id FROM email_sends WHERE token=?');
  const insEvent=db.prepare('INSERT INTO email_events(token,workspace,message_id,type,url,ip,country,region,city,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const listEvents=db.prepare('SELECT type,url,ip,country,region,city,created_at FROM email_events WHERE message_id=? ORDER BY created_at,id');
  const insSched=db.prepare('INSERT INTO scheduled_sends(id,workspace,message_id,thread_id,payload,send_at,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const getSched=db.prepare('SELECT id,workspace,message_id,thread_id,payload,send_at,status,qstash_id,created_at,updated_at FROM scheduled_sends WHERE id=?');
  const updSched=db.prepare('UPDATE scheduled_sends SET status=COALESCE(?,status),message_id=COALESCE(?,message_id),thread_id=COALESCE(?,thread_id),qstash_id=COALESCE(?,qstash_id),updated_at=? WHERE id=?');
  const listSched=db.prepare('SELECT id,workspace,send_at,status FROM scheduled_sends WHERE workspace=? AND status=\'pending\' ORDER BY send_at');
  const delSched=db.prepare('DELETE FROM scheduled_sends WHERE id=?');
  return {
   backend:'sqlite',
   async getState(){const r=get.get();return r?{revision:r.revision,document:r.document}:null;},
   async seed(document){ins.run(document);},
   async save(revision,document,expectedRevision){return upd.run(revision,document,expectedRevision).changes===1;},
   async recordVerification(v){insAudit.run(v.workspace,v.project,v.lead,v.contact,v.email,v.status,v.score??null,v.safeToSend?1:0,v.source,new Date().toISOString());},
   async recordEmailSend(s){insSend.run(s.token,s.workspace,s.messageId,s.threadId||'',s.subject||'',new Date().toISOString());},
   async resolveEmailSend(token){const r=getSend.get(token);return r?{workspace:r.workspace,messageId:r.message_id}:null;},
   async recordEmailEvent(ev){insEvent.run(ev.token,ev.workspace,ev.messageId,ev.type,ev.url||null,ev.ip||null,ev.country||null,ev.region||null,ev.city||null,new Date().toISOString());},
   async listEmailEvents(messageId){return listEvents.all(messageId).map(r=>({type:r.type,url:r.url,ip:r.ip,country:r.country,region:r.region,city:r.city,at:r.created_at}));},
   async recordScheduledSend(s){insSched.run(s.id,s.workspace,s.messageId||null,s.threadId||null,s.payload,s.sendAt,'pending',new Date().toISOString(),new Date().toISOString());},
   async getScheduledSend(id){const r=getSched.get(id);return r?{id:r.id,workspace:r.workspace,messageId:r.message_id,threadId:r.thread_id,payload:r.payload,sendAt:r.send_at,status:r.status,qstashId:r.qstash_id,createdAt:r.created_at,updatedAt:r.updated_at}:null;},
   async updateScheduledSend(id,f){updSched.run(f.status,f.messageId||null,f.threadId||null,f.qstashId||null,new Date().toISOString(),id);},
   async listScheduledSends(workspace){return listSched.all(workspace).map(r=>({id:r.id,workspace:r.workspace,sendAt:r.send_at,status:r.status}));},
     async deleteScheduledSend(id){delSched.run(id);},
     async getMailSettings(){return db.prepare('SELECT * FROM mail_settings WHERE id=1').get()||null;},
     async upsertMailSettings(r){db.prepare('INSERT OR REPLACE INTO mail_settings(id,host,port,"user",mailbox,tls,workspace,salt,sealed,saved_at) VALUES (1,?,?,?,?,?,?,?,?,?)').run(r.host||'',r.port||993,r.user||'',r.mailbox||'INBOX',r.tls!==false?1:0,r.workspace||'',r.salt||null,r.sealed||null,new Date().toISOString());},
     async deleteMailSettings(){db.prepare('DELETE FROM mail_settings WHERE id=1').run();},
     async createIcpRun(r){db.prepare('INSERT INTO icp_runs(id,workspace,project,criteria_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(r.id,r.workspace,r.project||'',r.criteriaHash,r.status||'queued',new Date().toISOString(),new Date().toISOString());},
    async getActiveIcpRun(workspace,project,criteriaHash){return db.prepare("SELECT id FROM icp_runs WHERE workspace=? AND project=? AND criteria_hash=? AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1").get(workspace,project,criteriaHash)||null;},
    async getIcpRun(id){const x=db.prepare('SELECT id,workspace,project,criteria_hash,status,credits_used FROM icp_runs WHERE id=?').get(id);return x?{id:x.id,workspace:x.workspace,project:x.project,criteriaHash:x.criteria_hash,status:x.status,creditsUsed:x.credits_used}:null;},
    async updateIcpRunStatus(id,status){db.prepare('UPDATE icp_runs SET status=?,updated_at=? WHERE id=?').run(status,new Date().toISOString(),id);},
    async insertIcpCandidate(c){return db.prepare('INSERT OR IGNORE INTO icp_candidates(id,run_id,workspace,project,entity,domain,name,abn,acn,region,dedup_key,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(c.id,c.runId,c.workspace,c.project||'',c.entity||'',c.domain||'',c.name||'',c.abn||'',c.acn||'',c.region||'',c.dedupKey,new Date().toISOString()).changes===1;},
    async countIcpCandidates(runId){const r=db.prepare('SELECT COUNT(*) AS n FROM icp_candidates WHERE run_id=?').get(runId);return r?r.n:0;},
    async listPendingIcpCandidates(runId){return db.prepare('SELECT id,entity,domain,name,abn,acn,region FROM icp_candidates WHERE run_id=? AND id NOT IN (SELECT candidate_id FROM icp_findings)').all(runId);},
    async recordIcpFinding(f){db.prepare('INSERT INTO icp_findings(candidate_id,confidence,decision,created_at) VALUES (?,?,?,?)').run(f.candidateId,f.confidence||0,f.decision||'PENDING_REVIEW',new Date().toISOString());},
    async recordIcpEvidence(e){db.prepare('INSERT INTO icp_evidence(candidate_id,signal,claim,source,url,grade,content_hash,collected_at) VALUES (?,?,?,?,?,?,?,?)').run(e.candidateId,e.signal||'',e.claim||'',e.source||'',e.url||null,e.grade||'',e.contentHash||'',new Date().toISOString());},
    async recordIcpVote(v){db.prepare('INSERT INTO icp_votes(candidate_id,voter,score,verdict,model,created_at) VALUES (?,?,?,?,?,?)').run(v.candidateId,v.voter||'',v.score??null,v.verdict||'',v.model||'',new Date().toISOString());},
    async listIcpRuns(workspace){return db.prepare('SELECT id,project,criteria_hash AS criteriaHash,status,(SELECT COALESCE(SUM(credits),0) FROM cost_ledger cl WHERE cl.run_id=icp_runs.id) AS creditsUsed,created_at AS createdAt,updated_at AS updatedAt FROM icp_runs WHERE workspace=? ORDER BY created_at DESC').all(workspace);},
    async listPendingReviewFindings(workspace){return db.prepare("SELECT f.candidate_id AS id,f.confidence AS confidence,c.name AS name,c.domain AS domain,c.region AS region,c.abn AS abn,c.acn AS acn,c.project AS project FROM icp_findings f JOIN icp_candidates c ON c.id=f.candidate_id WHERE c.workspace=? AND f.decision='PENDING_REVIEW' AND f.id=(SELECT MAX(id) FROM icp_findings WHERE candidate_id=f.candidate_id) ORDER BY f.confidence DESC").all(workspace);},
    async getIcpCandidate(id){return db.prepare('SELECT id,workspace,project,entity,domain,name,abn,acn,region FROM icp_candidates WHERE id=?').get(id)||null;},
    async getIcpFinding(candidateId){return db.prepare('SELECT candidate_id AS candidateId,confidence,decision FROM icp_findings WHERE candidate_id=? ORDER BY id DESC LIMIT 1').get(candidateId)||null;},
    async markIcpFindingPromoted(candidateId){db.prepare("UPDATE icp_findings SET decision='Converted' WHERE candidate_id=?").run(candidateId);},
    async dismissIcpFinding(candidateId){db.prepare("UPDATE icp_findings SET decision='Dismissed' WHERE candidate_id=?").run(candidateId);},
    async recordIcpCost(e){db.prepare('INSERT INTO cost_ledger(run_id,tool,units,credits,committed,ts) VALUES (?,?,?,?,?,?)').run(e.runId||'',e.tool||'',e.units||1,e.credits||0,e.committed?1:0,new Date().toISOString());},
    async icpCreditsSpentToday(){const d=new Date().toISOString().slice(0,10);const r=db.prepare("SELECT COALESCE(SUM(credits),0) AS s FROM cost_ledger WHERE substr(ts,1,10)=? AND run_id<>'contact'").get(d);return r?r.s:0;},
    async contactCreditsToday(){const d=new Date().toISOString().slice(0,10);const r=db.prepare("SELECT COALESCE(SUM(credits),0) AS s FROM cost_ledger WHERE substr(ts,1,10)=? AND run_id='contact' AND tool<>'Reoon'").get(d);return r?r.s:0;},
    async recordContactAttempt(domain,name,provider){db.prepare('INSERT OR IGNORE INTO contact_attempts(domain,name,day,provider,ts) VALUES (?,?,?,?,?)').run(String(domain||'').toLowerCase(),String(name||'').trim().toLowerCase(),new Date().toISOString().slice(0,10),provider||'',new Date().toISOString());},
    async alreadyAttemptedToday(domain,name){const d=new Date().toISOString().slice(0,10);return !!db.prepare('SELECT 1 FROM contact_attempts WHERE domain=? AND name=? AND day=?').get(String(domain||'').toLowerCase(),String(name||'').trim().toLowerCase(),d);},
    async getVerification(email){const e=String(email||'').trim().toLowerCase();if(!e)return null;const r=db.prepare('SELECT * FROM email_verifications WHERE email=?').get(e);return r?{email:r.email,status:r.status,day:r.day,todayCount:r.today_count,attempts:r.attempts,nextDay:r.next_day,safeToSend:!!r.safe_to_send}:null;},
    async upsertVerification(email,v){const e=String(email||'').trim().toLowerCase();if(!e)return;db.prepare('INSERT INTO email_verifications(email,status,day,today_count,attempts,next_day,safe_to_send,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET status=excluded.status,day=excluded.day,today_count=excluded.today_count,attempts=excluded.attempts,next_day=excluded.next_day,safe_to_send=excluded.safe_to_send,updated_at=excluded.updated_at').run(e,v.status||'',v.day||'',v.todayCount||0,v.attempts||0,v.nextDay||null,v.safeToSend?1:0,new Date().toISOString());},
    async icpSourceUsesToday(){const d=new Date().toISOString().slice(0,10);const rows=db.prepare('SELECT tool,COUNT(*) AS n FROM cost_ledger WHERE substr(ts,1,10)=? AND committed=1 GROUP BY tool').all(d);const o={};for(const r of rows)o[r.tool]=r.n;return o;},
    async close(){if(ownsDb)db.close();},
  };
}

// Neon/Postgres resilience. A transient fault is a connection-layer failure (cold wake,
// network blip, server shutdown), not a bug in our query — so it is retried, and a
// sustained outage is surfaced as a retryable 503 rather than an opaque 500.
const TRANSIENT_CODES=new Set(['ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','53300','57P01','57P02','57P03','58000','58006','08000','08001','08003','08006','08007','08P01']);
const TRANSIENT_MESSAGE=/connection timeout|timeout exceeded|could not connect|server closed the connection|retry transaction|terminating connection|no connection to the server|starting up|in recovery mode|cannot connect now/i;
export function isTransientDbError(error){
 if(!error)return false;
 if(TRANSIENT_CODES.has(error.code))return true;
 return TRANSIENT_MESSAGE.test(String(error.message||''));
}
// Genuine errors (bad SQL, constraint violations) stay statusless so the server logs the
// stack; only transient faults become a friendly, retryable 503.
export function classifyDbError(error){
 if(!isTransientDbError(error))return error;
 return Object.assign(new Error('The database is unavailable, likely waking from idle. Please retry in a moment.'),{status:503,retryable:true,cause:error});
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Exponential backoff on transient faults only; a non-transient error rethrows immediately.
export async function withRetry(fn,{retries=2,delay=400}={}){
 let lastError;
 for(let attempt=0;attempt<=retries;attempt++){
  try{return await fn();}
  catch(error){
   lastError=error;
   if(!isTransientDbError(error)||attempt===retries)break;
   await sleep(delay*2**attempt);
  }
 }
 throw lastError;
}

async function openPostgres(url){
 const {Pool}=await import('pg');
 // Neon serverless autosuspends when idle; the first connection can take far longer than
 // pg's 10s default connect timeout — that is what surfaces as a "connection timeout".
 // Widen the connect window to cover a cold wake, bound every query, and cap the pool.
 const pool=new Pool({
  connectionString:url,ssl:{require:true},max:5,
  connectionTimeoutMillis:30_000,
  idleTimeoutMillis:30_000,
  query_timeout:15_000,
  statement_timeout:15_000,
 });
 // Every pool call is retried on transient faults and classified on final failure.
 const run=(sql,params)=>withRetry(()=>pool.query(sql,params)).catch(classifyDbError);
   await run(PG_SCHEMA + ';' + ICP_PG_SCHEMA);
 return {
  backend:'postgres',
  async getState(){const r=await run('SELECT revision,document FROM workspace_state WHERE id=1');return r.rows[0]?{revision:r.rows[0].revision,document:r.rows[0].document}:null;},
  async seed(document){await run('INSERT INTO workspace_state(id,revision,document) VALUES (1,0,$1) ON CONFLICT (id) DO NOTHING',[document]);},
   async save(revision,document,expectedRevision){const r=await run('UPDATE workspace_state SET revision=$1,document=$2 WHERE id=1 AND revision=$3',[revision,document,expectedRevision]);return r.rowCount===1;},
    async recordVerification(v){await run('SELECT record_verification($1,$2,$3,$4,$5,$6,$7,$8,$9)',[v.workspace,v.project,v.lead,v.contact,v.email,v.status,v.score??null,v.safeToSend===true,v.source]);},
   async recordEmailSend(s){await run('INSERT INTO email_sends(token,workspace,message_id,thread_id,subject) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (token) DO NOTHING',[s.token,s.workspace,s.messageId,s.threadId||'',s.subject||'']);},
   async resolveEmailSend(token){const r=await run('SELECT workspace,message_id FROM email_sends WHERE token=$1',[token]);return r.rows[0]?{workspace:r.rows[0].workspace,messageId:r.rows[0].message_id}:null;},
   async recordEmailEvent(ev){await run('INSERT INTO email_events(token,workspace,message_id,type,url,ip,country,region,city) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',[ev.token,ev.workspace,ev.messageId,ev.type,ev.url||null,ev.ip||null,ev.country||null,ev.region||null,ev.city||null]);},
   async listEmailEvents(messageId){const r=await run('SELECT type,url,ip,country,region,city,created_at FROM email_events WHERE message_id=$1 ORDER BY created_at,id',[messageId]);return r.rows.map(x=>({type:x.type,url:x.url,ip:x.ip,country:x.country,region:x.region,city:x.city,at:x.created_at}));},
   async recordScheduledSend(s){await run('INSERT INTO scheduled_sends(id,workspace,message_id,thread_id,payload,send_at,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',[s.id,s.workspace,s.messageId||null,s.threadId||null,s.payload,s.sendAt,'pending',new Date().toISOString(),new Date().toISOString()]);},
   async getScheduledSend(id){const r=await run('SELECT id,workspace,message_id,thread_id,payload,send_at,status,qstash_id,created_at,updated_at FROM scheduled_sends WHERE id=$1',[id]);return r.rows[0]?{id:r.rows[0].id,workspace:r.rows[0].workspace,messageId:r.rows[0].message_id,threadId:r.rows[0].thread_id,payload:r.rows[0].payload,sendAt:r.rows[0].send_at,status:r.rows[0].status,qstashId:r.rows[0].qstash_id,createdAt:r.rows[0].created_at,updatedAt:r.rows[0].updated_at}:null;},
   async updateScheduledSend(id,f){await run('UPDATE scheduled_sends SET status=COALESCE($1,status),message_id=COALESCE($2,message_id),thread_id=COALESCE($3,thread_id),qstash_id=COALESCE($4,qstash_id),updated_at=$5 WHERE id=$6',[f.status||null,f.messageId||null,f.threadId||null,f.qstashId||null,new Date().toISOString(),id]);},
   async listScheduledSends(workspace){const r=await run('SELECT id,workspace,send_at,status FROM scheduled_sends WHERE workspace=$1 AND status=\'pending\' ORDER BY send_at',[workspace]);return r.rows.map(x=>({id:x.id,workspace:x.workspace,sendAt:x.send_at,status:x.status}));},
     async deleteScheduledSend(id){await run('DELETE FROM scheduled_sends WHERE id=$1',[id]);},
     async getMailSettings(){const x=await run('SELECT * FROM mail_settings WHERE id=1');return x.rows[0]||null;},
     async upsertMailSettings(r){await run('INSERT INTO mail_settings(id,host,port,"user",mailbox,tls,workspace,salt,sealed,saved_at) VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT(id) DO UPDATE SET host=$1,port=$2,"user"=$3,mailbox=$4,tls=$5,workspace=$6,salt=$7,sealed=$8,saved_at=now()',[r.host||'',r.port||993,r.user||'',r.mailbox||'INBOX',r.tls!==false,r.workspace||'',r.salt||null,r.sealed||null]);},
     async deleteMailSettings(){await run('DELETE FROM mail_settings WHERE id=1');},
     async createIcpRun(r){await run('INSERT INTO icp_runs(id,workspace,project,criteria_hash,status,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',[r.id,r.workspace,r.project||'',r.criteriaHash,r.status||'queued',new Date().toISOString(),new Date().toISOString()]);},
    async getActiveIcpRun(workspace,project,criteriaHash){const x=await run("SELECT id FROM icp_runs WHERE workspace=$1 AND project=$2 AND criteria_hash=$3 AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1",[workspace,project,criteriaHash]);return x.rows[0]||null;},
    async getIcpRun(id){const x=await run('SELECT id,workspace,project,criteria_hash,status,credits_used FROM icp_runs WHERE id=$1',[id]);const y=x.rows[0];return y?{id:y.id,workspace:y.workspace,project:y.project,criteriaHash:y.criteria_hash,status:y.status,creditsUsed:y.credits_used}:null;},
    async updateIcpRunStatus(id,status){await run('UPDATE icp_runs SET status=$1,updated_at=$2 WHERE id=$3',[status,new Date().toISOString(),id]);},
    async insertIcpCandidate(c){const x=await run('INSERT INTO icp_candidates(id,run_id,workspace,project,entity,domain,name,abn,acn,region,dedup_key,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (dedup_key) DO NOTHING',[c.id,c.runId,c.workspace,c.project||'',c.entity||'',c.domain||'',c.name||'',c.abn||'',c.acn||'',c.region||'',c.dedupKey,new Date().toISOString()]);return x.rowCount===1;},
    async countIcpCandidates(runId){const x=await run('SELECT COUNT(*)::int AS n FROM icp_candidates WHERE run_id=$1',[runId]);return x.rows[0]?x.rows[0].n:0;},
    async listPendingIcpCandidates(runId){const x=await run('SELECT id,entity,domain,name,abn,acn,region FROM icp_candidates WHERE run_id=$1 AND id NOT IN (SELECT candidate_id FROM icp_findings)',[runId]);return x.rows;},
    async recordIcpFinding(f){await run('INSERT INTO icp_findings(candidate_id,confidence,decision,created_at) VALUES ($1,$2,$3,$4)',[f.candidateId,f.confidence||0,f.decision||'PENDING_REVIEW',new Date().toISOString()]);},
    async recordIcpEvidence(e){await run('INSERT INTO icp_evidence(candidate_id,signal,claim,source,url,grade,content_hash,collected_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',[e.candidateId,e.signal||'',e.claim||'',e.source||'',e.url||null,e.grade||'',e.contentHash||'',new Date().toISOString()]);},
    async recordIcpVote(v){await run('INSERT INTO icp_votes(candidate_id,voter,score,verdict,model,created_at) VALUES ($1,$2,$3,$4,$5,$6)',[v.candidateId,v.voter||'',v.score??null,v.verdict||'',v.model||'',new Date().toISOString()]);},
    async listIcpRuns(workspace){const x=await run('SELECT id,project,criteria_hash AS "criteriaHash",status,(SELECT COALESCE(SUM(credits),0) FROM cost_ledger cl WHERE cl.run_id=icp_runs.id) AS "creditsUsed",created_at AS "createdAt",updated_at AS "updatedAt" FROM icp_runs WHERE workspace=$1 ORDER BY created_at DESC',[workspace]);return x.rows;},
    async listPendingReviewFindings(workspace){const x=await run("SELECT f.candidate_id AS id,f.confidence AS confidence,c.name AS name,c.domain AS domain,c.region AS region,c.abn AS abn,c.acn AS acn,c.project AS project FROM icp_findings f JOIN icp_candidates c ON c.id=f.candidate_id WHERE c.workspace=$1 AND f.decision='PENDING_REVIEW' AND f.id=(SELECT MAX(id) FROM icp_findings WHERE candidate_id=f.candidate_id) ORDER BY f.confidence DESC",[workspace]);return x.rows;},
    async getIcpCandidate(id){const x=await run('SELECT id,workspace,project,entity,domain,name,abn,acn,region FROM icp_candidates WHERE id=$1',[id]);return x.rows[0]||null;},
    async getIcpFinding(candidateId){const x=await run('SELECT candidate_id AS "candidateId",confidence,decision FROM icp_findings WHERE candidate_id=$1 ORDER BY id DESC LIMIT 1',[candidateId]);return x.rows[0]||null;},
    async markIcpFindingPromoted(candidateId){await run("UPDATE icp_findings SET decision='Converted' WHERE candidate_id=$1",[candidateId]);},
    async dismissIcpFinding(candidateId){await run("UPDATE icp_findings SET decision='Dismissed' WHERE candidate_id=$1",[candidateId]);},
    async recordIcpCost(e){await run('INSERT INTO cost_ledger(run_id,tool,units,credits,committed,ts) VALUES ($1,$2,$3,$4,$5,$6)',[e.runId||'',e.tool||'',e.units||1,e.credits||0,!!e.committed,new Date().toISOString()]);},
    async icpCreditsSpentToday(){const x=await run("SELECT COALESCE(SUM(credits),0)::int AS s FROM cost_ledger WHERE ts::date = CURRENT_DATE AND run_id<>'contact'");return x.rows[0]?x.rows[0].s:0;},
    async contactCreditsToday(){const x=await run("SELECT COALESCE(SUM(credits),0)::int AS s FROM cost_ledger WHERE ts::date = CURRENT_DATE AND run_id='contact' AND tool<>'Reoon'");return x.rows[0]?x.rows[0].s:0;},
    async recordContactAttempt(domain,name,provider){await run('INSERT INTO contact_attempts(domain,name,day,provider,ts) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (domain,name,day) DO NOTHING',[String(domain||'').toLowerCase(),String(name||'').trim().toLowerCase(),new Date().toISOString().slice(0,10),provider||'',new Date().toISOString()]);},
    async alreadyAttemptedToday(domain,name){const x=await run('SELECT 1 FROM contact_attempts WHERE domain=$1 AND name=$2 AND day=$3',[String(domain||'').toLowerCase(),String(name||'').trim().toLowerCase(),new Date().toISOString().slice(0,10)]);return x.rows.length>0;},
    async getVerification(email){const e=String(email||'').trim().toLowerCase();if(!e)return null;const x=await run('SELECT email,status,day,today_count AS "todayCount",attempts,next_day AS "nextDay",safe_to_send AS "safeToSend" FROM email_verifications WHERE email=$1',[e]);return x.rows[0]||null;},
    async upsertVerification(email,v){const e=String(email||'').trim().toLowerCase();if(!e)return;await run('INSERT INTO email_verifications(email,status,day,today_count,attempts,next_day,safe_to_send,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now()) ON CONFLICT (email) DO UPDATE SET status=$2,day=$3,today_count=$4,attempts=$5,next_day=$6,safe_to_send=$7,updated_at=now()',[e,v.status||'',v.day||'',v.todayCount||0,v.attempts||0,v.nextDay||null,!!v.safeToSend]);},
    async icpSourceUsesToday(){const x=await run("SELECT tool, COUNT(*)::int AS n FROM cost_ledger WHERE ts::date = CURRENT_DATE AND committed GROUP BY tool");const o={};for(const r of x.rows)o[r.tool]=r.n;return o;},
    // Bound shutdown so a connection stuck mid-wake cannot hang process exit.
  async close(){await Promise.race([pool.end(),sleep(10_000)]);},
 };
}

// Returns the active store. providedDb only honoured in SQLite mode (used by tests).
export async function openStore({providedDb,dataDir}={}){
 const url=process.env.DATABASE_URL;
 if(url)return openPostgres(url);
 // SQLite is where a missing DATABASE_URL lands, not where it is meant to be: the local file can
 // hold an older document while Neon holds the live one. Set OUTREACH_REQUIRE_NEON=1 wherever the
 // Neon store is the source of truth, and startup fails loudly instead of serving stale state.
 if(!providedDb&&process.env.OUTREACH_REQUIRE_NEON==='1')throw Error('DATABASE_URL is not set, but OUTREACH_REQUIRE_NEON=1 forbids the local SQLite fallback. Refusing to start: the SQLite document may be stale and would otherwise be served as current. Set DATABASE_URL, or unset OUTREACH_REQUIRE_NEON to use the local store deliberately.');
 if(!dataDir)throw Error('openStore requires dataDir when DATABASE_URL is not set.');
 return openSqlite(providedDb,dataDir);
}
