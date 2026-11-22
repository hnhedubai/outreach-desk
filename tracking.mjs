// Outbound email tracking primitives (server-side, dependency-free).
//
// Design decisions (see AGENTS.md and the tracking docs):
// - Tracking is PER SENT MESSAGE, not per recipient. The relay submits one SMTP message to
//   all recipients, so a single open-pixel/link token attributes activity to the message.
//   Recipient-level granularity would require splitting into one send per address.
// - The token is stored server-side (email_sends) so nothing identifying is encoded in the
//   URL itself; the public endpoints only ever see an opaque token.
// - The wire copy (what the relay transmits) gets the pixel + wrapped links; the stored Sent
//   message keeps its original, clean, human markup.
// - Location is OPTIONAL and OFF unless GEOIP_ENDPOINT is configured, so we never leak
//   recipient IPs to a third party by default. The IP is always stored for our own records.

import {randomBytes} from 'node:crypto';
import {safeHref} from './public/sanitize.js';

// A fresh opaque token for one sent message. Not derived from any PII.
export function newTrackingToken(){return randomBytes(12).toString('hex');}

// Absolute base URL the recipient's client must reach, honouring the proxy headers Render
// sets in server mode (X-Forwarded-Proto / X-Forwarded-Host) and falling back to Host.
export function trackingBaseUrl(req){
  const proto=String(req.headers['x-forwarded-proto']||'').split(',')[0].trim().toLowerCase()||'https';
  const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();
  return (proto==='http'?'http://':'https://')+host;
}

// The 1x1 open-pixel. Rendered invisibly; loading it (image allowed) records an open.
export function trackingPixel(baseUrl,token){
  return '<img alt="" width="1" height="1" style="display:block;border:0;height:1px;width:1px" '
    +'src="'+baseUrl+'/t/o/'+encodeURIComponent(token)+'.gif">';
}

// Wrap every http(s) link in the (already sanitised) html so clicks route through /t/c.
// mailto: and other schemes are left untouched. The destination is url-encoded into `u`.
export function wrapLinks(html,baseUrl,token){
  return String(html||'').replace(/href=("(?:https?:\/\/[^"]*)"|'(?:https?:\/\/[^']*)')/gi,(m,quoted)=>{
    const url=quoted.slice(1,-1);
    const target=baseUrl+'/t/c/'+encodeURIComponent(token)+'?u='+encodeURIComponent(url);
    return 'href="'+target.replace(/"/g,'&quot;')+'"';
  });
}

// Same idea for the plain-text alternative: expose each bare http(s) URL as the tracked link.
export function wrapTextLinks(text,baseUrl,token){
  return String(text||'').replace(/https?:\/\/[^\s<>]+/g,(url)=>{
    const clean=url.replace(/[).,;:]+$/,'');
    const target=baseUrl+'/t/c/'+encodeURIComponent(token)+'?u='+encodeURIComponent(clean);
    return url.replace(clean,target);
  });
}

// Open-redirect guard for the click endpoint: only allow an absolute public http(s) URL.
// safeHref already enforces the scheme allowlist and blocks localhost/private/loopback hosts,
// so a crafted ?u= can never aim the redirect at the app's own network.
export function safeRedirectTarget(raw){
  return safeHref(String(raw||''))||'';
}

// Best-effort client IP behind Render's proxy. Only the first X-Forwarded-For hop is used;
// it is attacker-controlled, so it is stored for records, never trusted for authorisation.
export function clientIp(req){
  const fwd=String(req.headers['x-forwarded-for']||'').split(',')[0].trim();
  return (fwd||req.socket&&req.socket.remoteAddress||'').slice(0,45);
}

// Optional GeoIP. Disabled unless GEOIP_ENDPOINT contains {ip}. Never throws into the request.
export async function lookupLocation(ip){
  const template=process.env.GEOIP_ENDPOINT||'';
  if(!template.includes('{ip}')||!ip||ip==='127.0.0.1'||ip==='::1')return null;
  try{
    const response=await fetch(template.replace('{ip}',encodeURIComponent(ip)),{redirect:'error',signal:AbortSignal.timeout(2500)});
    if(!response.ok)return null;
    const j=await response.json();
    if(!j||j.status&&j.status!=='success')return null;
    return {country:String(j.country||j.country_name||'').slice(0,80),
      region:String(j.region||j.region_name||j.state||'').slice(0,80),
      city:String(j.city||j.locality||'').slice(0,80)};
  }catch{return null;}
}
