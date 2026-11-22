// Email scheduling: QStash delayed message + Neon-backed scheduled_sends table.
//
// Flow:
// 1. User clicks "Schedule" in Compose → frontend POSTs /api/mail/schedule {draft, sendAt}.
// 2. Backend stores the draft in scheduled_sends (status=pending) and enqueues a QStash
//    delayed message whose deliverAt is sendAt, targeting /api/mail/scheduled-send.
// 3. At sendAt, QStash POSTs to /api/mail/scheduled-send with {id}.
// 4. Backend loads the scheduled row, sends via relay, updates status to sent/failed.
//
// Cancel/reschedule: delete the scheduled row and the QStash message (by qstash_id).

import {randomBytes} from 'node:crypto';

const QSTASH_URL=()=>process.env.QSTASH_URL||'https://qstash.upstash.io';
const QSTASH_TOKEN=()=>process.env.QSTASH_TOKEN||'';

export function newScheduleId(){return randomBytes(12).toString('hex');}

export async function enqueueQStashDelay(id,sendAt,baseUrl){
  const token=QSTASH_TOKEN();
  if(!token)throw Object.assign(new Error('QSTASH_TOKEN is not set; cannot enqueue scheduled send.'),{status:503});
  const url=QSTASH_URL()+'/v2/publish/'+encodeURIComponent(baseUrl+'/api/mail/scheduled-send');
  const response=await fetch(url,{
    method:'POST',
    headers:{
      'authorization':'Bearer '+token,
      'content-type':'application/json',
      'Delay-Takeoff-At':new Date(sendAt).toISOString(),
    },
    body:JSON.stringify({id}),
    signal:AbortSignal.timeout(15_000),
  });
  if(!response.ok){
    const text=await response.text().catch(()=>'');
    throw Object.assign(new Error('QStash enqueue failed: '+response.status+' '+text.slice(0,200)),{status:502});
  }
  const j=await response.json().catch(()=>({}));
  return j.messageId||null;
}

export async function cancelQStashDelay(qstashId){
  if(!qstashId)return;
  const token=QSTASH_TOKEN();
  if(!token)return;
  try{
    await fetch(QSTASH_URL()+'/v2/messages/'+encodeURIComponent(qstashId),{
      method:'DELETE',
      headers:{'authorization':'Bearer '+token},
      signal:AbortSignal.timeout(10_000),
    });
  }catch{/* best effort */}
}
