import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {newTrackingToken,trackingBaseUrl,trackingPixel,wrapLinks,wrapTextLinks,safeRedirectTarget,clientIp,lookupLocation} from '../tracking.mjs';
import {openStore} from '../db.mjs';
import {createApp} from '../server.mjs';
import {setPassword} from '../auth.mjs';

test('newTrackingToken is opaque, hex, and unique',()=>{
  const a=newTrackingToken(),b=newTrackingToken();
  assert.match(a,/^[0-9a-f]{24}$/);
  assert.notEqual(a,b);
});

test('trackingBaseUrl honours the proxy headers Render sets',()=>{
  const url=trackingBaseUrl({headers:{'x-forwarded-proto':'https','x-forwarded-host':'app.vitalise.io'}});
  assert.equal(url,'https://app.vitalise.io');
  assert.equal(trackingBaseUrl({headers:{host:'127.0.0.1:8282'}}),'https://127.0.0.1:8282');
});

test('trackingPixel points at the open endpoint for the token',()=>{
  const px=trackingPixel('https://app.vitalise.io','abc123');
  assert.match(px,/<img[^>]+src="https:\/\/app\.vitalise\.io\/t\/o\/abc123\.gif"/);
});

test('wrapLinks wraps http(s) hrefs and leaves mailto untouched',()=>{
  const html='<a href="https://x.test/a?b=1">link</a> <a href="mailto:p@x.test">mail</a> <a href=\'http://y.test\'>q</a>';
  const out=wrapLinks(html,'https://app.vitalise.io','tok');
  assert.ok(out.includes('href="https://app.vitalise.io/t/c/tok?u=https%3A%2F%2Fx.test%2Fa%3Fb%3D1"'),'https link wrapped with encoded target');
  assert.ok(out.includes('href="mailto:p@x.test"'),'mailto left alone');
  assert.ok(out.includes('t/c/tok?u=http%3A%2F%2Fy.test'),'single-quoted http link wrapped');
});

test('wrapTextLinks rewrites bare urls but keeps trailing punctuation out of the target',()=>{
  const out=wrapTextLinks('See https://x.test/page. Thanks','https://app.vitalise.io','tok');
  assert.ok(out.includes('t/c/tok?u=https%3A%2F%2Fx.test%2Fpage'),'trailing period excluded from encoded url');
});

test('safeRedirectTarget allows public http(s) and blocks unsafe/private targets',()=>{
  assert.equal(safeRedirectTarget('https://example.com/x'),'https://example.com/x');
  assert.equal(safeRedirectTarget('javascript:alert(1)'),'');
  assert.equal(safeRedirectTarget('data:text/html,x'),'');
  assert.equal(safeRedirectTarget('http://localhost/'),'');
  assert.equal(safeRedirectTarget('http://127.0.0.1/'),'');
  assert.equal(safeRedirectTarget('http://10.0.0.5/'),'');
  assert.equal(safeRedirectTarget(''),'');
});

test('clientIp takes the first X-Forwarded-For hop',()=>{
  assert.equal(clientIp({headers:{'x-forwarded-for':'203.0.113.7, 10.0.0.1'},socket:{remoteAddress:'10.0.0.1'}}),'203.0.113.7');
  assert.equal(clientIp({headers:{},socket:{remoteAddress:'127.0.0.1'}}),'127.0.0.1');
});

test('lookupLocation is disabled (null) without GEOIP_ENDPOINT',async()=>{
  delete process.env.GEOIP_ENDPOINT;
  assert.equal(await lookupLocation('203.0.113.7'),null);
});

// ---- store (SQLite backend) round-trip ----
let store;
before(async()=>{store=await openStore({providedDb:new DatabaseSync(':memory:'),dataDir:'.'});});

test('email_sends + email_events round-trip and aggregate',async()=>{
  await store.recordEmailSend({token:'t1',workspace:'w1',messageId:'m1',threadId:'th1',subject:'Hi'});
  const resolved=await store.resolveEmailSend('t1');
  assert.deepEqual(resolved,{workspace:'w1',messageId:'m1'});
  assert.equal(await store.resolveEmailSend('nope'),null);
  await store.recordEmailEvent({token:'t1',workspace:'w1',messageId:'m1',type:'open',ip:'1.2.3.4',country:'US',region:'CA',city:'SF'});
  await store.recordEmailEvent({token:'t1',workspace:'w1',messageId:'m1',type:'click',url:'https://x.test/a',ip:'1.2.3.4'});
  await store.recordEmailEvent({token:'t1',workspace:'w1',messageId:'m1',type:'open',ip:'5.6.7.8'});
  const events=await store.listEmailEvents('m1');
  assert.equal(events.length,3);
  assert.equal(events.filter(x=>x.type==='open').length,2,'two opens recorded');
  assert.equal(events.filter(x=>x.type==='click').length,1,'one click recorded');
  assert.equal(events.at(-1).type,'open','events come back in insertion order');
});

// ---- public endpoints over the real server ----
let app,port,dataDir;
function request({method='GET',path,headers={}}={}){
  return new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port,method,path,headers:{Host:`127.0.0.1:${port}`,...headers}},res=>{
      const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);req.end();
  });
}
before(async()=>{
  dataDir=await mkdtemp(join(tmpdir(),'outreach-tracking-'));
  await setPassword(dataDir,'correct horse battery staple');
  app=await createApp({dataDir,port:0});await app.listen();port=app.server.address().port;
});
after(async()=>{if(app?.server.listening)await app.close();await rm(dataDir,{recursive:true,force:true});});

test('GET /t/o/<token>.gif returns a gif even for an unknown token (no enumeration oracle)',async()=>{
  const r=await request({path:'/t/o/deadbeefcafe0123456789ab.gif'});
  assert.equal(r.status,200);
  assert.equal(r.headers['content-type'],'image/gif');
});

test('GET /t/c with an unknown token is 404',async()=>{
  const r=await request({path:'/t/c/deadbeefcafe0123456789ab?u=https%3A%2F%2Fx.test'});
  assert.equal(r.status,404);
});

test('GET /t/c rejects an unsafe redirect target',async()=>{
  const r=await request({path:'/t/c/deadbeefcafe0123456789ab?u='+encodeURIComponent('http://127.0.0.1/admin')});
  assert.equal(r.status,404,'private/loopback redirect targets are refused');
});

test('GET /api/mail/tracking requires a session',async()=>{
  const r=await request({path:'/api/mail/tracking?messageId=m1'});
  assert.equal(r.status,401);
});

// Regression: a genuine tracked token must actually record. This caught a slice() off-by-one
// that silently truncated every token, so the endpoints returned 200/404 without ever logging.
test('a real tracked token records an open when the pixel is fetched',async()=>{
  const token=newTrackingToken();
  const st=await openStore({dataDir});
  await st.recordEmailSend({token,workspace:'w-test',messageId:'m-open',threadId:'t-test',subject:'probe'});
  const r=await request({path:'/t/o/'+token+'.gif'});
  assert.equal(r.status,200);
  const events=await st.listEmailEvents('m-open');
  assert.equal(events.length,1,'pixel load recorded exactly one open for the real token');
  assert.equal(events[0].type,'open');
  await st.close();
});

test('a real tracked token records a click and 302-redirects to a safe target',async()=>{
  const token=newTrackingToken();
  const st=await openStore({dataDir});
  await st.recordEmailSend({token,workspace:'w-test',messageId:'m-click',threadId:'t-test',subject:'probe'});
  const r=await request({path:'/t/c/'+token+'?u='+encodeURIComponent('https://example.com/x')});
  assert.equal(r.status,302);
  assert.equal(r.headers.location,'https://example.com/x');
  const events=await st.listEmailEvents('m-click');
  assert.equal(events.length,1,'click recorded for the real token');
  assert.equal(events[0].type,'click');
  await st.close();
});
