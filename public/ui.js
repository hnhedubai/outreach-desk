import {contactAllowed,handleKey} from './eligibility.js';

export const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// First A-Z/0-9 character of a name (uppercased) for badge initials; falls back to a dot if none.
export const initialOf=name=>{const m=String(name??'').match(/[A-Za-z0-9]/);return m?m[0].toUpperCase():'•';};
// Per-glyph optical scaleX so wide (W/M) and narrow (I/J/1) letters fill the badge box evenly.
const GLYPH_SCALE={W:.9,M:.94,I:1.26,J:1.16,'1':1.22,L:1.12,T:1.12,F:1.14,E:1.12,P:1.08,B:1.06,R:1.06,K:1.06,Y:1.08,X:1.04,Z:1.04,S:1.08,C:1.06,G:1.04,V:1.04,A:1.04,D:1.02,H:1.02,N:1.06,O:1,Q:1,U:1.02,'0':1};
export const glyphStyle=ch=>'transform:scaleX('+String(GLYPH_SCALE[ch]??1.04)+')';
export const channels=['Call','Email','Instagram','LinkedIn','SMS','WhatsApp'];
export const leadChannels=['Email','WhatsApp','Instagram','LinkedIn','SMS','Call'];
export const marks=['Attempted','Replied','Opt-out','Bounce','Invalid handle'];
export const lifecycles=['Prospect','Engaged','Active','Churned','Lost'];
export const menus=[['Today','today'],['Leads','leads'],['Find leads','find'],['Import','import'],['Overview','overview'],['Targeting','targeting'],['Analytics','analytics'],['Channels','channels'],['Agents','agents']];
export const labels=Object.fromEntries(menus.map(([label,page])=>[page,label]));
export const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n||0);
export const date=(stamp,timezone='Asia/Dubai')=>stamp?new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:timezone}).format(new Date(stamp)):'';
export const day=(tz='Asia/Dubai')=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,dateStyle:'short'}).format(new Date());
export const icon=(name)=>{
 const paths={home:'<path d="M2 8 8 3l6 5v6h-4V9H6v5H2z"/>',team:'<circle cx="6" cy="5" r="2"/><path d="M2 14v-2a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3v2m1-11a2 2 0 1 1 0 4m1 2a3 3 0 0 1 2 3v2"/>',dnc:'<circle cx="8" cy="8" r="6"/><path d="m4 4 8 8"/>',settings:'<circle cx="8" cy="8" r="2.3"/><path d="m6 2 4 0 .5 2 2 .8 1.5 1.7-1 1.5 1 1.5-1.5 1.7-2 .8-.5 2H6l-.5-2-2-.8L2 9.5 3 8 2 6.5l1.5-1.7 2-.8z"/>',apps:'<rect x="2" y="2" width="5" height="5" rx=".7"/><rect x="9" y="2" width="5" height="5" rx=".7"/><rect x="2" y="9" width="5" height="5" rx=".7"/><rect x="9" y="9" width="5" height="5" rx=".7"/>',down:'<path d="m4 6 4 4 4-4"/>',mail:'<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="m3 5 5 4 5-4"/>',thread:'<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="m3 5 5 4 5-4"/>',layers:'<path d="m2 6 6-3 6 3-6 3zM2 9l6 3 6-3m-12 3 6 3 6-3"/>',logo:'<path d="m2 12 5-7 3 3 4-4m-3 0h3v3"/>',plus:'<path d="M8 3v10M3 8h10"/>',menu:'<path d="M2 4h12M2 8h12M2 12h12"/>',check:'<path d="m3 8.5 3 3 7-7"/>','ai-agents':'<rect x="3" y="6" width="10" height="7" rx="2"/><path d="M8 3v3M6 9.5h.01M10 9.5h.01M4 13l-1 2M12 13l1 2"/>'};
  return '<svg viewBox="0 0 16 16" class="icon" aria-hidden="true">'+(paths[name]||paths.layers)+'</svg>';
};
export const linkedinIcon=()=>'<svg class="li-icon" viewBox="0 0 16 16" role="img" aria-label="LinkedIn profile"><rect width="16" height="16" rx="2.6" fill="#0A66C2"/><circle cx="4.2" cy="4.3" r="1.15" fill="#fff"/><rect x="3.3" y="6.4" width="1.8" height="6.1" fill="#fff"/><path d="M6.6 6.4h1.8v.85c.35-.65 1.05-1.05 2-1.05 1.6 0 2.5.95 2.5 2.7v3.6h-1.85V9.2c0-.9-.42-1.35-1.15-1.35-.78 0-1.65.5-1.65 1.65v3.3H6.6z" fill="#fff"/></svg>';
export const attr=(obj={})=>Object.entries(obj).filter(([,v])=>v!==undefined&&v!==false).map(([k,v])=>v===true?' '+k:' '+k+'="'+e(v)+'"').join('');
export const btn=(label,action,classes='',data={})=>' <button type="button" class="btn '+e(classes)+'"'+attr({'data-action':action,...data})+'>'+e(label)+'</button>';
export const go=(page,p='',l='',tab='')=>'/'+[p?'p':'',p,page,l,tab].filter(Boolean).map(encodeURIComponent).join('/');
export const link=(label,href,classes='btn')=>'<a class="'+e(classes)+'" href="'+e(href)+'">'+e(label)+'</a>';
export const rowLink=(lead,p)=>go('lead',p.id,lead.id,'channels');
export const ext=(value,label=value)=>{
 try{const u=new URL(value);if(!['https:','http:','mailto:'].includes(u.protocol))return e(label);return '<a class="accent" href="'+e(u.href)+'" target="_blank" rel="noopener noreferrer">'+e(label)+'</a>';}catch{return e(label);}
};
export function outreachLink(ws,p,lead,channel,value,label){
 if(!contactAllowed(ws,p,lead,channel,value))return e(label)+' <span class="pill off">Unavailable for outreach</span>';
 const number=String(value).replace(/[ ().-]/g,'');
 if(channel==='Call'||channel==='SMS'){
  const prefix=channel==='Call'?'tel:':'sms:';
  return '<a class="accent" href="'+e(prefix+number)+'">'+e(label)+'</a>';
 }
 const href=channel==='Email'?'mailto:'+encodeURIComponent(value).replace(/%40/g,'@'):
  channel==='WhatsApp'?'https://wa.me/'+handleKey(channel,value):value;
 return ext(href,label);
}
export const select=(name,values,current,extra={})=>'<select '+attr({name,'aria-label':name,...extra})+'>'+values.map(v=>{
 const [label,value]=Array.isArray(v)?v:[v,v];return '<option value="'+e(value)+'"'+(String(value)===String(current)?' selected':'')+'>'+e(label)+'</option>';
}).join('')+'</select>';
export const check=(name,checked,cls='',extra={})=>'<input type="checkbox" name="'+e(name)+'" class="'+e(cls)+'"'+attr({checked,...extra})+'>';
export const field=(label,name,value='',extra={})=>'<label>'+e(label)+'<input'+attr({name,value,...extra})+'></label>';
export const area=(label,name,value='',extra={})=>'<label>'+e(label)+'<textarea'+attr({name,...extra})+'>'+e(value)+'</textarea></label>';
export const form=(name,content,save='Save changes',extra={})=>'<form class="form"'+attr({'data-form':name,...extra})+'>'+content+'<div class="actions"><button class="btn primary" type="submit">'+e(save)+'</button></div></form>';
export const header=(title,description='',actions='',meta='')=>'<header class="page-head"><div><h1>'+title+'</h1>'+(description?'<p>'+description+'</p>':'')+(meta?'<div class="meta">'+meta+'</div>':'')+'</div><div class="page-actions">'+actions+'</div></header>';
export const card=(title,html,extra='')=>'<section class="card plain '+e(extra)+'"><h3>'+e(title)+'</h3><div class="row-gap">'+html+'</div></section>';
export const empty=text=>'<div class="empty">'+e(text)+'</div>';
export const table=(cols,rows,classes='')=>'<div class="table-shell '+e(classes)+'"><table><thead><tr>'+cols.map(x=>'<th>'+e(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
export const tr=(cells,extra={})=>'<tr'+attr(extra)+'>'+cells.map(x=>'<td>'+x+'</td>').join('')+'</tr>';
export const blankRow=(cols,text)=>'<tr><td colspan="'+cols+'">'+empty(text)+'</td></tr>';
export const bar=(pct,classes='')=>'<div class="bar '+e(classes)+'"><i style="width:'+Math.max(0,Math.min(100,Number(pct)||0))+'%"></i></div>';
export const stat=(label,value,detail)=>'<div class="card stat"><div class="label">'+e(label)+'</div><div class="stat-num">'+e(value)+'</div><div class="small muted">'+e(detail)+'</div></div>';
export const tabs=(items,current,prefix)=>'<nav class="tabs">'+items.map(([name,value])=>'<a class="'+(value===current?'active':'')+'" href="'+e(prefix(value))+'">'+e(name)+'</a>').join('')+'</nav>';
export const segment=(items,current,action,key='value')=>'<div class="segmented">'+items.map(item=>{const [label,value]=Array.isArray(item)?item:[item,item];return btn(label,action,value===current?'active':'',{['data-'+key]:value,'aria-pressed':value===current?'true':'false'});}).join('')+'</div>';
export const handleLabel=h=>String(h||'').replace(/^https?:\/\/(?:www\.)?/,'');
export function handles(lead,ch){
 const key=ch==='Email'?'email':ch==='LinkedIn'?'linkedin':'';
 const h=key?lead.contacts.filter(x=>x[key]).map(x=>({name:x.name,value:x[key]})):[];
 if(lead.channels[ch])h.push({name:lead.name,value:lead.channels[ch]});
 return [...new Map(h.map(x=>[x.value.toLowerCase(),x])).values()];
}
export const worked=a=>a.marks.length>0;
export const jevFitScore=l=>l.jevFit?.stale?null:l.jevFit?.score??null;
export const jevGradeOf=l=>{const j=l.jevFit;if(!j||j.stale||!Number.isFinite(j.score))return null;const number=Math.round(j.score/4*100);const letter=j.tier==='Strong'?'A':j.tier==='Partial'?'B':j.tier==='Watch'?'C':j.tier==='Funded'?'F':'';return{number,letter,tier:j.tier||'',seeking:Number.isFinite(j.seekingInvestment)?Math.round(j.seekingInvestment*100):null,components:j.components||{}};};
export const jevSearch=l=>{const g=jevGradeOf(l);return g?[g.letter,g.number,g.tier,g.seeking].filter(x=>x!==''&&x!=null).join(' ').toLowerCase():'';};
export const jevChip=l=>{const j=l.jevFit;if(!j)return '<span class="jev-chip none">Unscored</span>';if(j.stale)return '<span class="jev-chip stale">Needs rescoring</span>';const g=jevGradeOf(l);if(!g)return '<span class="jev-chip none">Unscored</span>';const c=g.components;const title=['Scale '+(c.scaleGeography??'—'),'Stage '+(c.developmentStage??'—'),'Permits/offtake '+(c.permitsOfftake??'—'),'Bankability '+(c.bankabilityCapitalNeed??'—')].join(' · ');const seg=(label,val)=>'<span class="jev-seg">'+label+' <b>'+val+'</b></span>';return '<span class="jev-chip" title="'+e(title)+'">'+(g.letter?'<span class="jev-grade '+e(g.letter.toLowerCase())+'">'+g.letter+'</span>':'')+'<b class="jev-num">'+g.number+'</b>'+seg('Seek',g.seeking==null?'—':g.seeking+'%')+(g.tier?seg('Tier',g.tier):'')+'</span>';};
export const leadState=(l,p)=>{const m=p.assignments.filter(a=>a.leadId===l.id).flatMap(a=>a.marks);return m.some(x=>x==='Opt-out'||x==='Bounce')?'Opted out or bounced':m.includes('Replied')?'Replied on any channel':m.includes('Attempted')?'Attempted, no reply':'Not contacted';};
export const lifecycleClass=x=>'status'+(['Active','Engaged'].includes(x)?' green':'');
export const enabledChannels=p=>channels.filter(x=>p.configs[x].enabled);
export const todayRows=(ws,p)=>p.assignments.filter(a=>a.day===day(ws.timezone));
export const leadTitle=l=>'<span class="table-name">'+e(l.name)+'</span><small class="subline">'+e(l.domain)+(l.country?' · '+e(l.country):'')+'</small>';
export const channelTag=(c,active=true)=>'<span class="pill '+(c==='LinkedIn'?'in ':'')+(active?'':'off')+'">'+e(({LinkedIn:'IN',Email:'EM',Instagram:'IG',WhatsApp:'WA',Call:'TEL'})[c]||c)+'</span>';
export const verifyBadge=(s)=>{
  const word=s?s.replace(/_/g,'-'):'unverified';
  const svg=(cls,inner)=>'<span class="vstat-wrap" title="'+e(word)+'"><svg class="vstat '+cls+'" viewBox="0 0 12 12" role="img" aria-label="'+e(word)+'">'+inner+'</svg></span>';
  if(s==='safe') return svg('vstat-ok','<path d="M2.5 6.4 4.9 8.8 9.6 3.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>');
  if(s==='catch_all') return svg('vstat-ca','<circle cx="6" cy="6" r="5.5" fill="#ffffff" stroke="#b9bdc4" stroke-width="0.6"/><path d="M1 5.4 Q6 8.2 11 5.4" fill="none" stroke="#e5484d" stroke-width="1.3" stroke-linecap="round"/><path d="M1 6.6 Q6 9.4 11 6.6" fill="none" stroke="#e5484d" stroke-width="0.5" stroke-linecap="round" opacity="0.55"/>');
  if(['invalid','disabled','spamtrap','disposable','inbox_full','role_account'].includes(s)) return svg('vstat-bad','<circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.1 8.9 8.9 3.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>');
  return svg('vstat-none','<circle cx="6" cy="6" r="3.2" fill="none" stroke="currentColor" stroke-width="1.3"/>');
};
export const note=(text)=>'<p class="notice small">'+e(text)+'</p>';


