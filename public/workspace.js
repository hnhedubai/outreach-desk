import {e,go,link,btn,header,card,empty,table,tr,blankRow,form,field,area,check,select,tabs,stat,bar,note,date,day,money,todayRows,icon,initialOf,glyphStyle,verifyBadge} from './ui.js';
import {sanitizeHtml,htmlToText} from './sanitize.js';
const settingsTabs=[['General','settings'],['Team','team'],['Do-not-contact','dnc'],['Usage & limits','usage'],['Audit export','audit']];
// Vitalise AI Agents library — rendered natively in-app (the published page blocks framing).
const AI_AGENTS_GROUPS=[
 {category:'research',title:'Research & data',items:['ICP Research Agent','Buyer Persona Agent','Target Account Research Agent','Market Segmentation Agent','Prospect List Builder Agent','Company Finder Agent','Contact Finder Agent','Lead Qualification Agent','Lead Scoring Agent','Intent Signal Agent','Website Visitor Identification Agent','Job Change Trigger Agent','Hiring Signal Agent','Funding Signal Agent','Technology Stack Research Agent','Competitor Customer Finder Agent','Territory Planning Agent','Account Prioritization Agent','Email Verifier Agent','Contact Enrichment Agent','Company Enrichment Agent','LinkedIn Profile Enrichment Agent','CRM Data Cleanup Agent','Duplicate Detection Agent','List Segmentation Agent']},
 {category:'outreach',title:'Messaging & outreach',items:['Cold Email Copywriter Agent','Subject Line Agent','Personalization Agent','First-Line Writer Agent','Value Proposition Agent','Offer Angle Agent','Call-to-Action Agent','Follow-Up Sequence Agent','Breakup Email Agent','LinkedIn DM Writer Agent','Connection Request Writer Agent','Voice Note Script Agent','Outbound Campaign Planner Agent','Multichannel Sequencing Agent','Send-Time Optimization Agent','A/B Testing Agent','Deliverability Audit Agent','Inbox Warm-Up Agent','Domain Reputation Agent','Spam Check Agent','Reply Categorization Agent','Positive Reply Handler Agent','Objection Handling Agent','Meeting Booking Agent','Calendar Coordination Agent']},
 {category:'sales',title:'Sales execution',items:['No-Show Prevention Agent','Reminder Sequence Agent','Discovery Prep Agent','Lead Handoff Agent','SDR Script Agent','Call Opening Agent','Qualification Question Agent','Needs Analysis Agent','Pain Point Mapping Agent','Decision Maker Mapper Agent','Buying Committee Agent','Account Mapping Agent','Trigger-Based Outreach Agent','Reactivation Agent','Lost Lead Revival Agent','Referral Outreach Agent','Partner Prospecting Agent','Event Lead Follow-Up Agent','Webinar Lead Follow-Up Agent','Content Download Follow-Up Agent','Demo Request Qualification Agent','Inbound Lead Routing Agent','Lead Nurturing Agent','Newsletter Nurture Agent','Case Study Matching Agent']},
 {category:'operations',title:'Operations & optimisation',items:['Social Proof Agent','ROI Messaging Agent','Industry Personalization Agent','Region Localization Agent','Multilingual Outreach Agent','Compliance Check Agent','CRM Note Writer Agent','Pipeline Update Agent','Lead Status Prediction Agent','Churned Prospect Recovery Agent','Re-engagement Sequence Agent','Opportunity Scoring Agent','Warm Intro Sourcing Agent','Social Selling Agent','Comment Prospecting Agent','Community Prospecting Agent','Prospect Research Brief Agent','Daily Prospecting Dashboard Agent','KPI Tracking Agent','Outreach Performance Analyst Agent','Sales Feedback Loop Agent','Appointment Setting Agent','CRM Hygiene Agent','List Building Agent','Lead Generation Manager Agent']},
];
const zones=['Asia/Dubai','Europe/London','Europe/Madrid','Europe/Warsaw','Europe/Berlin','America/New_York','America/Chicago','America/Los_Angeles','Asia/Singapore','Africa/Nairobi','UTC'];
const zoneField=current=>'<label>Time zone'+select('timezone',[...new Set([current,...zones])],current)+'</label>';
const memberAvatar=m=>'<span class="avatar"><span class="glyph" style="'+glyphStyle(initialOf(m.name))+'">'+e(initialOf(m.name))+'</span></span>';
function onboardingHome(ws){
 const projectDone=ws.projects.length>0, leadsDone=ws.projects.some(p=>p.leads.length>0), teamDone=ws.members.length>1;
 const steps=[
  {label:'Create workspace',sub:'Name, URL and settings',done:true},
  {label:'Create your first project',sub:'Who you sell to, and where',done:projectDone,href:go('new')},
  {label:'Import leads',sub:'CSV or paste a list',done:leadsDone,href:projectDone?go('import',ws.projects[0].id):null},
  {label:'Invite your team',sub:'Assign leads to agents',done:teamDone,href:go('team')}
 ];
 const doneCount=steps.filter(s=>s.done).length, current=steps.findIndex(s=>!s.done);
 const checklist='<div class="onboard-checklist"><div class="onboard-checklist-head"><strong>Get started</strong><span class="count muted">'+doneCount+'/4</span></div><ol class="onboard-steps">'+
  steps.map((s,i)=>'<li class="'+(s.done?'done':i===current?'current':'')+'">'+(s.done?'<span class="onboard-ck ok">'+icon('check')+'</span>':'<span class="onboard-ck">'+(i+1)+'</span>')+
   '<div class="onboard-step-text"><strong>'+e(s.label)+'</strong><small class="muted">'+e(s.sub)+'</small></div>'+
   (s.done?'<span class="onboard-step-tag">Done</span>':(i===current&&s.href?'<a class="onboard-step-cta" href="'+e(s.href)+'">Continue →</a>':''))+
  '</li>').join('')+'</ol></div>';
 const chooser='<div class="onboard-chooser">'+
  card('No — find leads for me','<p>Describe the companies you want and review the results before anything runs.</p><div class="row-gap">'+btn('Start searching →','onboard-start','primary',{'data-value':'find'})+'</div>')+
  card('Yes — I have a list','<p>Create the project, then upload an Excel or CSV file or paste domains.</p><div class="row-gap">'+btn('Create project →','onboard-start','',{'data-value':'import'})+'</div>')+'</div>';
 return header('Welcome to '+e(ws.name),'Either path creates a project with its own list, targeting and channels.',link('+ Create first project',go('new'),'btn primary'))+
  '<div class="onboard-grid">'+checklist+'<div class="onboard-main"><h2 class="onboard-q">Do you already have leads?</h2><p class="onboard-intro">Either way you end up with a project: what you offer, who it’s for, and a list we turn into who to contact today — per channel, per person.</p>'+chooser+'</div></div>';
}
const selfEmail=ws=>String(ws.members[0]?.email||'').toLowerCase();
const thTime=stamp=>{const d=new Date(stamp),n=new Date();return d.toDateString()===n.toDateString()?d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):d.toLocaleDateString('en-GB',{day:'2-digit',month:'short'});};
const findLead=(ws,id)=>{for(const p of ws.projects){const l=p.leads.find(x=>x.id===id);if(l)return{l,p};}return null;};
const otherParty=(ws,thread)=>{const se=selfEmail(ws);return thread.participants.find(p=>p.email&&String(p.email).toLowerCase()!==se)||thread.participants.find(p=>p.email)||thread.participants[0]||{name:'Unknown',email:''};};
const threadSnippet=thread=>htmlToText(thread.messages.at(-1)?.bodyHtml||'').slice(0,90);
const peopleEmails=list=>(list||[]).map(p=>typeof p==='string'?p:p.email).filter(Boolean);
// Build a quoted trail for reply/reply-all so the original message is visible and editable.
// Forward is intentionally excluded — the server quotes it (model.mjs thread-forward).
export const quoteTrail=message=>{
 const body=message?.bodyHtml;if(!body)return '';
 const who=String(message.from?.name||message.from?.email||'').trim();
 const stamp=new Date(message.at);const when=isNaN(+stamp)?'':stamp.toLocaleString('en-CA');
 const head=when?('On '+e(when)+(who?', '+e(who):'')):e(who||'The sender');
 return '<p>'+head+' wrote:</p><blockquote>'+sanitizeHtml(body)+'</blockquote>';
};
  const fmt=(cmd,label,value,title)=>'<button type="button" class="btn subtle th-fmt" data-action="fmt" data-cmd="'+cmd+'"'+(value?' data-value="'+value+'"':'')+(title?' title="'+e(title)+'" aria-label="'+e(title)+'"':'')+'>'+label+'</button>';
  // Dropdown command: a leading disabled placeholder keeps it acting as a one-shot button,
  // and the change handler resets it to the placeholder after applying.
  const fmtSel=(cmd,title,options)=>'<select class="th-fmt th-fmt-sel" data-action="fmt-change" data-cmd="'+cmd+'" title="'+e(title)+'" aria-label="'+e(title)+'"><option value="" disabled selected>'+e(title)+'</option>'+options.map(([v,l])=>'<option value="'+e(v)+'">'+e(l)+'</option>').join('')+'</select>';
  const fmtColor=(cmd,label,title,def)=>'<label class="th-fmt th-fmt-color" title="'+e(title)+'" aria-label="'+e(title)+'">'+label+'<input type="color" data-action="fmt-change" data-cmd="'+cmd+'" value="'+e(def||'#000000')+'"></label>';
  // Signature editor uses the same execCommand engine but a separate action so it never
  // touches the compose draft. Buttons carry .th-fmt so mousedown keeps the selection alive.
  const sigFmt=(cmd,label,title)=>'<button type="button" class="btn subtle th-fmt" data-action="sig-fmt" data-cmd="'+cmd+'" title="'+e(title)+'" aria-label="'+e(title)+'">'+label+'</button>';
function threadPage(ws,ui){
 const view=ui.threadView||'inbox';
 return '<div class="thread-wrap">'+(view==='compose'?threadCompose(ws,ui):threadInbox(ws,ui))+'</div>';
}
 // Read a persisted thread-pane width, clamped to [min,max]; falls back to def.
 const thW=(key,def,min,max)=>{const n=parseInt(localStorage.getItem('vitalise.'+key),10);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):def;};
 function threadInbox(ws,ui){
  const folder=ui.threadFolder||'inbox',se=selfEmail(ws);
  const fw=thW('thFoldersW',250,160,440),lw=thW('thListW',360,220,680);
 const all=ws.threads||[];
 const query=String(ui.threadQuery||'').trim().toLowerCase();
 const inFolder=t=>folder==='all'?true:folder==='starred'?t.starred:folder==='important'?t.important:t.folder===folder;
 const matches=t=>!query||[t.subject,...t.participants.map(p=>(p.name||'')+' '+p.email),...t.messages.map(m=>m.bodyText)].join(' ').toLowerCase().includes(query);
 const rows=all.filter(t=>inFolder(t)&&matches(t)).sort((a,b)=>new Date(b.updatedAt)-new Date(a.updatedAt));
 const count=k=>{const list=k==='all'?all:all.filter(t=>k==='starred'?t.starred:k==='important'?t.important:t.folder===k);return k==='inbox'?list.filter(t=>t.unread).length:list.length;};
 const folders=[['inbox','▸ Inbox'],['starred','★ Starred'],['important','⚑ Important'],['sent','⤴ Sent'],['drafts','✎ Drafts'],['all','▤ All Mail'],['archive','▤ Archive'],['spam','⚠ Spam'],['trash','🗑 Trash']];
 const sel=rows.find(t=>t.id===ui.threadId)||rows[0];
 const row=t=>{const other=otherParty(ws,t);const link=t.leadId?findLead(ws,t.leadId):null;
  const tags=[...(t.labels||[]).map(x=>'<span class="badge">'+e(x)+'</span>'),link?'<span class="badge real">'+e(link.l.name)+'</span>':'',t.messages.at(-1)?.kind==='auto'?'<span class="badge warn">auto-reply</span>':''].join('');
  return '<div class="th-row'+(t.unread?' unread':'')+(sel&&sel.id===t.id?' active':'')+'" data-action="thread-select" data-id="'+t.id+'">'+
   '<button type="button" class="th-star'+(t.starred?' on':'')+'" data-action="thread-star" data-thread="'+t.id+'" data-value="'+(t.starred?'false':'true')+'" aria-label="Star">'+(t.starred?'★':'☆')+'</button>'+
   '<div class="th-col"><div class="th-row1"><span class="th-from">'+e(other.name||other.email||'—')+'</span><span class="th-subj">'+e(t.subject)+'</span><span class="th-time">'+e(thTime(t.updatedAt))+'</span></div>'+
   '<div class="th-snip">'+e(threadSnippet(t))+'</div><div class="th-eng">'+tags+'</div></div></div>';};
  return '<div class="th-panes"><div class="th-folders" style="flex-basis:'+fw+'px"><div class="th-compose-row">'+btn('✎ Compose','thread-compose','primary')+'</div>'+
    folders.map(([k,label])=>'<a class="th-folder '+(folder===k?'active':'')+'" href="#" data-action="thread-folder" data-value="'+k+'">'+label+(count(k)?'<span class="n">'+count(k)+'</span>':'')+'</a>').join('')+
    '<div class="th-scheduled-section"><div class="th-scheduled-head">'+btn('⏰ Scheduled','thread-scheduled-toggle','subtle')+'</div><div class="th-scheduled-list" id="th-scheduled-list"></div></div>'+'</div>'+
   '<div class="th-resizer" data-resize="folders" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize folders pane"></div>'+
   '<div class="th-list" style="flex-basis:'+lw+'px"><div class="th-list-head"><input class="th-search" type="search" placeholder="Search conversations" aria-label="Search conversations" value="'+e(ui.threadQuery||'')+'" data-input="threadQuery"><span class="count muted">'+rows.length+'</span></div>'+
   (rows.length?rows.map(row).join(''):'<div class="th-empty">'+(query?'No conversations match your search.':'No messages in this folder.')+'</div>')+'</div>'+
   '<div class="th-resizer" data-resize="list" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize message list"></div>'+
   '<div class="th-reader">'+(sel?threadReader(ws,ui,sel,se):'<div class="th-empty">Nothing to read in this folder.</div>')+'</div></div>';
}
function threadReader(ws,ui,t,se){
 const lead=t.leadId?findLead(ws,t.leadId):null;
 const last=t.messages.at(-1);
 const msg=m=>{const mine=m.direction==='out';const who=mine?'You':(m.from.name||m.from.email||'—');
  const recips=[...m.to,...m.cc].map(p=>p.email).filter(Boolean);
  return '<div class="th-msg'+(mine?' mine':'')+'"><div class="th-msg-head">'+
   '<span class="th-msg-who">'+e(who)+'</span>'+
   '<span class="th-msg-mail">'+e(mine?('to '+(recips.join(', ')||'—')):m.from.email)+'</span>'+
   (m.kind&&m.kind!=='message'?'<span class="badge warn">'+e(m.kind)+'</span>':'')+
    (mine?'<span class="th-msg-track" data-track="'+e(m.id)+'" data-send="'+e(m.sendStatus||'')+'"></span>':'')+
    '<span class="th-msg-time">'+e(thTime(m.at))+'</span>'+
    '<span class="th-msg-actions">'+btn('Reply','thread-reply','subtle',{'data-thread':t.id,'data-message':m.id})+
    btn('Reply all','thread-reply-all','subtle',{'data-thread':t.id,'data-message':m.id})+
    btn('Forward','thread-forward','subtle',{'data-thread':t.id,'data-message':m.id})+'</span></div>'+
    (mine||!m.rawHtml
      ?'<div class="th-msg-body">'+sanitizeHtml(m.bodyHtml||'')+'</div>'
      // Inbound renders the sender's EXACT markup in a sandboxed, opaque-origin iframe fed by
      // app.js via postMessage; remote images load, scripts are isolated from the app.
       :'<iframe class="th-msg-frame" sandbox="allow-scripts" src="/mailview" loading="lazy" data-mailhtml="'+e(m.rawHtml)+'"></iframe>')
     +'</div>';};
 return '<div class="th-reader-head"><h2>'+e(t.subject)+'</h2>'+
  '<div class="th-reader-tools">'+
   btn(t.starred?'★ Starred':'☆ Star','thread-star','subtle',{'data-thread':t.id,'data-value':t.starred?'false':'true'})+
   btn(t.important?'⚑ Important':'☆ Important','thread-important','subtle',{'data-thread':t.id,'data-value':t.important?'false':'true'})+
   btn(t.unread?'Mark read':'Mark unread','thread-read','subtle',{'data-thread':t.id,'data-value':t.unread?'false':'true'})+
   btn('Archive','thread-move','subtle',{'data-thread':t.id,'data-folder':'archive'})+
   btn('Spam','thread-move','subtle',{'data-thread':t.id,'data-folder':'spam'})+
   btn('Trash','thread-move','subtle',{'data-thread':t.id,'data-folder':'trash'})+
   btn('Fetch New Emails','mail-fetch','subtle')+
   '</div></div>'+
  (lead?'<div class="th-crm"><b>CRM match:</b><a class="th-tag" href="'+e(go('lead',lead.p.id,lead.l.id,'channels'))+'">'+e(lead.l.name)+'</a><span class="muted small">linked to this lead</span></div>':'')+
  (t.labels&&t.labels.length?'<div class="th-labels">'+t.labels.map(x=>'<span class="badge">'+e(x)+'</span>').join('')+'</div>':'')+
  '<div class="th-reader-body">'+t.messages.map(msg).join('')+'</div>'+
  '<div class="th-reader-actions">'+btn('Reply','thread-reply','primary',{'data-thread':t.id,'data-message':last.id})+
   btn('Reply all','thread-reply-all','',{'data-thread':t.id,'data-message':last.id})+
   btn('Forward','thread-forward','',{'data-thread':t.id,'data-message':last.id})+
   btn('✎ Log inbound reply','thread-receive','subtle',{'data-thread':t.id})+'</div>';
}
function threadCompose(ws,ui){
 const d=ui.threadDraft||{mode:'compose',to:[],cc:[],subject:'',bodyHtml:''};
 const self=ws.members[0];
 const mode=d.mode||'compose';
 const title={compose:'New message',reply:'Reply',replyAll:'Reply all',forward:'Forward',receive:'Log inbound reply'}[mode]||'New message';
 const fixed=mode==='reply'||mode==='replyAll';
 const toVal=peopleEmails(d.to).join(', '),ccVal=peopleEmails(d.cc).join(', ');
 // Gmail-style space management: From is implied for replies/inbound, so hide its row.
 const showFrom=mode==='compose'||mode==='forward';
 // Cc collapses behind an inline toggle; it stays open if it already holds a value.
 const showCc=!!ui.showCc||!!ccVal;
 return '<div class="th-compose-wrap"><div class="th-compose">'+
  '<div class="th-compose-top"><span class="th-compose-title">'+e(title)+'</span>'+btn('Discard','thread-discard','subtle')+'</div>'+
  (showFrom?'<div class="th-field th-from"><label>From</label><div class="th-val"><span class="th-chip">'+e(self.name||'You')+' &lt;'+e(self.email||'you@workspace')+'&gt;</span></div></div>':'')+
   '<div class="th-field"><label>To</label><div class="th-val"><div class="th-recip"><input class="th-to" data-draft="to" value="'+e(toVal)+'"'+(fixed?' readonly':'')+' placeholder="Recipients, separated by commas" autocomplete="off" spellcheck="false">'+(showCc?'':'<button type="button" class="th-cc-toggle" data-action="thread-cc-toggle" title="Add Cc">Cc</button>')+'</div><div class="th-recip-hint" data-hint="to"></div></div></div>'+
   (showCc?'<div class="th-field"><label>Cc</label><div class="th-val"><div class="th-recip"><input class="th-cc" data-draft="cc" value="'+e(ccVal)+'"'+(fixed?' readonly':'')+' placeholder="optional" autocomplete="off" spellcheck="false"><button type="button" class="th-cc-toggle" data-action="thread-cc-toggle" title="Remove Cc">✕</button></div><div class="th-recip-hint" data-hint="cc"></div></div></div>':'')+
  '<div class="th-field"><label>Subject</label><div class="th-val"><input class="th-subject" data-draft="subject" value="'+e(d.subject||'')+'" autocomplete="off" placeholder="Subject"'+(mode==='receive'||mode==='reply'||mode==='replyAll'?' readonly':'')+'></div></div>'+
   '<div class="th-tools">'+
    fmtSel('formatBlock','Style',[['p','Normal text'],['h1','Heading 1'],['h2','Heading 2'],['h3','Heading 3'],['blockquote','Quote'],['pre','Code block']])+
    fmtSel('fontName','Font',[['Arial','Arial'],['Calibri','Calibri'],['Georgia','Georgia'],['Times New Roman','Times New Roman'],['Courier New','Courier New'],['Verdana','Verdana'],['Trebuchet MS','Trebuchet MS']])+
    fmtSel('fontSize','Size',[['1','Tiny'],['2','Small'],['3','Normal'],['4','Medium'],['5','Large'],['6','X-Large'],['7','XX-Large']])+
    '<span class="th-sep"></span>'+
    fmt('bold','<b>B</b>','','Bold')+fmt('italic','<i>I</i>','','Italic')+fmt('underline','<u>U</u>','','Underline')+fmt('strikeThrough','<s>S</s>','','Strikethrough')+
    '<span class="th-sep"></span>'+
    fmtColor('foreColor','A','Text colour','#000000')+fmtColor('hiliteColor','AB','Highlight colour','#ffff00')+
    '<span class="th-sep"></span>'+
    fmt('insertUnorderedList','•','','Bulleted list')+fmt('insertOrderedList','1.','','Numbered list')+
    fmt('inlineCode','&lt;/&gt;','','Inline code')+
    fmt('createLink','🔗','','Insert link')+'<span class="th-table-wrap"><button type="button" class="btn subtle th-fmt" data-action="table-menu" aria-haspopup="true" title="Insert table">▦ Table</button><span class="th-table-menu" hidden></span></span>'+
    '<span class="th-sep"></span>'+
    fmt('removeFormat','⌫','','Clear formatting')+'</div>'+
  '<div class="th-editor"><div class="th-edit" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true" data-editor>'+sanitizeHtml(d.bodyHtml||'')+'</div></div>'+
   '<div class="th-compose-foot">'+btn('Save draft','thread-save-draft','subtle')+
    '<span class="th-send">'+btn(mode==='receive'?'Log reply':'Send','thread-submit','primary')+btn('Schedule','thread-schedule','subtle')+'</span></div>'+
  '</div></div>';
}
function mailboxCard(mail){
 const m=mail||{};
 const status=m.configured
  ?'<p class="row-gap"><span class="pill ok">✓ Saved · '+e(m.user)+'</span></p>'
  :'<p class="row-gap"><span class="pill off">Not configured</span></p>';
 const warn=m.secretAvailable===false?'<p class="notice small">Saving a password needs the <code>OUTREACH_SECRET</code> variable set in the server environment. Host, port and folder can still be saved once it is set.</p>':'';
 return card('Mailbox (IMAP)',
  '<p class="muted small">Thread reads inbound mail from this mailbox. Credentials are stored on this computer, encrypted at rest, and the password is never sent back to the browser. Leave the password blank to keep the saved one.</p>'+
  status+warn+
  form('mail-settings',
   field('IMAP host','host',m.host||'imap.dreamhost.com',{autocomplete:'off',spellcheck:'false'})+
   '<div class="field-row">'+field('Port','port',String(m.port||993),{type:'number',min:'1',max:'65535'})+field('Folder','mailbox',m.mailbox||'INBOX',{autocomplete:'off',spellcheck:'false'})+'</div>'+
   field('Mailbox address','user',m.user||'',{type:'email',autocomplete:'off',placeholder:'you@yourdomain.com'})+
   field('Password','password','',{type:'password',autocomplete:'new-password',placeholder:m.configured?'••••••••  leave blank to keep current':'Mailbox password'})+
   '<label class="flex">'+check('tls',m.tls!==false)+' Use TLS (recommended)</label>','Save mailbox')+
  '<div class="flex row-gap">'+btn('Test connection','mail-test')+btn('Fetch new mail','mail-fetch','primary')+'</div>');
}
export function workspacePage(page,ws,ui,state,{webSearch,firecrawlAvailable,jevAvailable,perplexityAvailable,limaAvailable,mail,contactProviders}={}){
 const member=ws.members[0];
 if(page==='home'){
  if(!ws.projects.length)return onboardingHome(ws);
  const leads=ws.projects.flatMap(p=>p.leads), todays=ws.projects.flatMap(p=>todayRows(ws,p)), all=ws.projects.flatMap(p=>p.assignments);
  const replied=all.filter(a=>a.marks.includes('Replied')).length, attempts=all.filter(a=>a.marks.includes('Attempted')).length;
  return header(e(ws.name),'Workspace dashboard',link('Analytics →',ws.projects[0]?go('analytics',ws.projects[0].id):go('usage'))+link('New project',go('new'),'btn primary'))+
   '<div class="cards">'+stat('Projects',ws.projects.length,'5 included')+stat('Leads',leads.length,'across all project lists')+stat('Worked today',todays.filter(a=>a.marks.length).length+'/'+todays.length,'assignments, all channels')+
   stat('Reply rate',attempts?Math.round(replied/attempts*100)+'%':'0%','replied ÷ attempted')+stat('Total LTV',money(leads.reduce((n,l)=>n+l.ltv,0)),'across all projects')+
   stat('Suppressed contacts',ws.suppressions.filter(x=>!x.removedAt).length,'workspace-wide')+'</div>'+
   '<div class="grid2">'+card('Projects','<p class="muted small">Each project has a lead list, channels, caps, and members.</p><div class="stack row-gap">'+ws.projects.map(p=>link(p.name+' · '+p.leads.length+' leads',go('overview',p.id))).join('')+link('+ New project',go('new'))+'</div>')+
   card('People '+ws.members.length,ws.members.map(m=>'<div class="activity">'+memberAvatar(m)+'<div><strong>'+e(m.name)+'</strong><div class="small muted">'+e(m.role)+' · '+e(m.status)+'</div></div></div>').join('')+link('Manage →',go('team'),'btn link'))+'</div>';
 }
 if(page==='account')return '<div class="narrow">'+header('Account settings','Edit your local profile and time zone.')+card('Profile',form('account',field('Full name','name',member.name,{required:true})+field('Email','email',member.email,{type:'email'})+field('Phone','phone',member.phone,{type:'tel'})+zoneField(member.timezone)))+'</div>';
 if(page==='apps'){
  const all=[
   ['Gmail','Email','Watch sender inboxes and mark replies or bounces.','External integration'],
   ['Slack alerts','Notifications','Send qualified lead updates and a morning digest.','Coming soon'],
   ['Google Postmaster','Email','See sender-domain reputation and spam rates.','Coming soon'],
   ['HubSpot push','CRM','Push a lead and its status into HubSpot.','Coming soon'],
   ['Google Sheets sync','Export','Keep a spreadsheet in sync with project leads.','Coming soon'],
   ['Scheduled CSV export','Export','Send a recurring CSV of project leads.','Coming soon'],
   ['Exa web search','Search','Use the optional web provider in Find leads and enrichment.',webSearch?'Configured':'Configure EXA_API_KEY'],
   ['Firecrawl v2','Search','Find candidates on the web or look for source snippets on a lead’s website.',firecrawlAvailable?'Configured':'Configure FIRECRAWL_API_KEY'],
   ['Perplexity','Search','Find candidates and research a lead’s website.',perplexityAvailable?'Configured':'Configure PERPLEXITY_API_KEY'],
   ['LimaData','Enrichment','Find a work email for a saved person.',limaAvailable?'Configured':'Configure LIMADATA_API_KEY'],
   ['TypeSafe / Jev','Scoring','Score a lead against saved project targeting.',jevAvailable?'Configured':'Configure TYPESAFE_API_KEY']
  ];
  const filter=ui.apps||'All';
  return header('Apps','Workspace and project integrations.')+'<div class="filters">'+['All','Notifications','Email','CRM','Export','Search','Enrichment','Scoring'].map(k=>btn(k,'apps-filter',filter===k?'active':'',{'data-value':k})).join('')+'</div><div class="grid2">'+all.filter(x=>filter==='All'||x[1]===filter).map(x=>card(x[0],'<p>'+e(x[2])+'</p><span class="pill row-gap">'+e(x[3])+'</span>')).join('')+'</div>';
 }
 if(page==='thread')return threadPage(ws,ui);
 let body='';
   if(page==='settings')body=header('Workspace','Name, slug, time zone and owner of this workspace.')+card('Workspace details',form('workspace-settings',field('Name','name',ws.name,{required:true})+field('Slug','slug',ws.id,{disabled:true})+zoneField(ws.timezone)))+
     '<div class="row-gap">'+card('Workspace owner','<strong>'+e(member.name)+'</strong> <span class="pill">Owner</span>')+'</div>'+
     '<div class="row-gap">'+card('Email signature',
       '<p class="muted small">Added automatically to the end of every new message. Replies and forwards keep only their quoted text.</p>'+
       '<div class="th-tools sig-tools">'+sigFmt('bold','<b>B</b>','Bold')+sigFmt('italic','<i>I</i>','Italic')+sigFmt('createLink','🔗','Insert link')+sigFmt('removeFormat','⌫','Clear formatting')+'</div>'+
       '<div class="sig-edit" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true" data-sig>'+sanitizeHtml(member.signature||'')+'</div>'+
       '<div class="row-gap">'+btn('Save signature','signature-save','primary')+'</div>')+'</div>'+
     '<div class="row-gap">'+mailboxCard(mail)+'</div>';
 if(page==='team'){
  const people=ws.members.map(m=>tr([memberAvatar(m)+' <strong>'+e(m.name)+'</strong><small class="subline">'+e(m.email)+'</small>',
   m.role==='Owner'?'<span class="pill">Owner</span>':select('role',['Admin','Agent'],m.role,{'data-change':'member-role','data-member':m.id}),m.role==='Owner'?e(m.status):select('Status',['Pending','Active'],m.status,{'data-change':'member-status','data-member':m.id})]));
  body=header('Team','Manage workspace roles. Agent access to a project is set on its Agents page.')+
   '<div class="grid2">'+card('People '+people.length,table(['Person','Role','Status'],people))+
   card('Invite someone',form('invite',field('Invite email','email','',{type:'email',required:true})+'<label>Invite role'+select('role',['Agent','Admin'],'Agent')+'</label>'+note('Local mode records an invitation as pending.'),'Record invitation'))+'</div>';
 }
 if(page==='dnc'){
  const matching=ws.suppressions.filter(s=>(ui.removed||!s.removedAt)&&(!ui.dncType||s.kind===ui.dncType)&&(!ui.dncQuery||s.value.includes(ui.dncQuery.toLowerCase())));
  body=header('Do-not-contact list','These entries are excluded from new worklists and future imports.',btn('Export CSV','dnc-export')+btn('Add entries','dialog','primary',{'data-kind':'suppress'}))+
  '<div class="filters"><input type="search" placeholder="Search suppressions" aria-label="Search suppressions" value="'+e(ui.dncQuery)+'" data-input="dncQuery">'+select('Type filter',[['All types',''],'Email','Phone','Domain','Instagram','LinkedIn'],ui.dncType||'',{'data-filter':'dncType'})+
  '<label class="flex">'+check('removed',ui.removed,'',{'data-filter':'removed'})+' Show removed</label><span class="count muted">'+matching.length+' shown · '+ws.suppressions.filter(s=>!s.removedAt).length+' active</span></div>'+
  table(['Value','Reason','Type','Added',''],matching.length?matching.map(s=>tr([e(s.value),e(s.reason),e(s.kind),e(date(s.at,ws.timezone)),s.removedAt?'<span class="pill">Removed</span>':btn('Remove','unsuppress','subtle',{'data-id':s.id})])):[blankRow(5,'Nothing on the do-not-contact list yet.')]);
 }
 if(page==='usage'){
  const fullest=[...ws.projects].sort((a,b)=>b.leads.length-a.leads.length)[0];
  body=header('Usage & limits','Manage local project and lead capacity.')+'<div class="grid2">'+card('Projects','<strong>'+ws.projects.length+' / 5</strong><div class="row-gap">'+bar(ws.projects.length*20)+'</div>')+
  card('Fullest project',fullest?'<strong>'+e(fullest.name)+' · '+fullest.leads.length+' / '+fullest.maxLeads+'</strong><div class="row-gap">'+bar(fullest.leads.length/fullest.maxLeads*100)+'</div>':empty('No projects yet.'))+'</div>'+
  '<div class="row-gap">'+card('Leads per project',ws.projects.map(p=>'<div class="meter-row"><strong>'+e(p.name)+'</strong>'+bar(p.leads.length/p.maxLeads*100)+'<span>'+p.leads.length+'</span></div>').join('')||empty('No projects yet.'))+'</div>';
 }
  if(page==='icp-agent'){
   const c=ws.icpConfig||{};
   const tab=ui.icpTab||'config';
   const configForm=card('Autonomy & budget',form('icp-config',
     '<label class="check">'+check('enabled',c.enabled)+'<span> Enable the ICP Research Agent (runs invisibly on project changes)</span></label>'+
     '<label>Batch size'+select('batchSize',[['5',5],['10',10],['20',20],['25',25]],c.batchSize??10)+'</label>'+
     '<label>Max credits/day<input type="number" name="maxCreditsPerDay" min="1" max="50" value="'+(c.maxCreditsPerDay??50)+'"></label>'+
      '<label>Confidence threshold (matures over time)<input type="number" name="confidenceThreshold" min="0" max="100" value="'+(c.confidenceThreshold??70)+'"></label>'+
      '<div class="nav-label">Contact Finder — email providers</div>'+
      ((Array.isArray(contactProviders)&&contactProviders.length?contactProviders:[{id:'limadata',label:'LimaData',credits:4}]).map(p=>'<label class="check">'+check('cp_'+p.id,(c.contactProviders||[]).includes(p.id))+'<span> '+e(p.label)+' ('+e(String(p.credits))+' credits)</span></label>').join(''))+
      '<label class="check">'+check('cp_mobile',c.contactIncludeMobile)+'<span> Include mobile numbers (FullEnrich, +10 credits)</span></label>'+
      '<label>Contact credits/day<input type="number" name="contactDailyBudget" min="0" max="200" value="'+(c.contactDailyBudget??20)+'"></label>'+
      '<input type="hidden" name="dealTemplates" value="'+e((c.dealTemplates||[]).join(','))+'">'+
     '<input type="hidden" name="liquidModel" value="'+e((c.liquid&&c.liquid.model)||'')+'">','Save ICP config'));
    const docs=card('Documentation',icpDocsHtml(ui));
    const adapters=card('Registry & provider adapters',icpAdaptersHtml());
    const q=ui.icpQueue||{};
    const runs=q.runs||[];
    const findings=q.findings||[];
    const runsTable=table(['Run','Project','Status','Credits','Updated'],runs.length?runs.map(r=>tr([e(String(r.id).slice(0,8)),e(r.project||''),e(r.status||''),e(String(r.creditsUsed??0)),e(date(r.updatedAt,ws.timezone))])):[blankRow(5,'No runs yet. A run starts when a project is created or its targeting changes (agent enabled).')]);
    const findTable=table(['Candidate','Domain','Region','Confidence',''],findings.length?findings.map(f=>tr([e(f.name||f.domain||''),e(f.domain||''),e(f.region||''),e(String(f.confidence??'')),btn('Promote to lead','icp-promote','subtle',{'data-id':f.id})+' '+btn('Dismiss','icp-dismiss','subtle',{'data-id':f.id})])):[blankRow(5,'Nothing awaiting review.')]);
    const queue=(q.error?note('Could not load the queue: '+e(q.error)):'')+note('Runs are logged automatically. Findings that clear the confidence bar land here for a human to promote — nothing is added to a project without your action.')+card('Runs',runsTable)+card('Pending review',findTable);
    return header('ICP Research Agent','Configure the autonomous sourcing engine and read how it behaves.')+
      '<div class="filters">'+btn('Config','icp-tab',tab==='config'?'active':'',{'data-value':'config'})+btn('Queue','icp-tab',tab==='queue'?'active':'',{'data-value':'queue'})+btn('Adapters','icp-tab',tab==='adapters'?'active':'',{'data-value':'adapters'})+btn('Docs','icp-tab',tab==='docs'?'active':'',{'data-value':'docs'})+'</div>'+
      (tab==='docs'?docs:tab==='queue'?queue:tab==='adapters'?adapters:configForm);
  }
  if(page==='audit')body=header('Audit export','Download outreach and suppression events for a date range. Contact identifiers are hashed.')+
   '<div class="narrow">'+card('New export',form('audit','<div class="field-row">'+field('From','from','',{type:'date'})+field('To','to',day(ws.timezone),{type:'date'})+'</div><label>Project'+select('project',[['All projects',''],...ws.projects.map(p=>[p.name,p.id])],'')+'</label><label>Format'+select('format',[['CSV','csv'],['JSONL','jsonl']],'csv')+'</label>','Download export'))+'</div>';
  if(page==='ai-agents'){
   const q=(ui.aiAgentsQuery||'').trim().toLowerCase();
   const filter=ui.aiAgentsFilter||'all';
   const total=AI_AGENTS_GROUPS.reduce((n,g)=>n+g.items.length,0);
   const groups=AI_AGENTS_GROUPS.filter(g=>filter==='all'||g.category===filter)
     .map(g=>({title:g.title,items:g.items.filter(it=>!q||it.toLowerCase().includes(q))})).filter(g=>g.items.length);
   const chip=(v,label)=>btn(label,'ai-agents-filter',filter===v?'active':'',{'data-value':v});
   const RECOMMENDED=new Set(['ICP Research Agent','Contact Finder Agent','Company Enrichment Agent','Contact Enrichment Agent','Lead Scoring Agent','Lead Qualification Agent','Funding Signal Agent','Hiring Signal Agent','Intent Signal Agent','Job Change Trigger Agent','Technology Stack Research Agent','Email Verifier Agent','Target Account Research Agent','Buyer Persona Agent','Prospect List Builder Agent','Company Finder Agent','Account Prioritization Agent','Duplicate Detection Agent','List Segmentation Agent','CRM Data Cleanup Agent']);
   const rec=it=>RECOMMENDED.has(it)?' style="color:#1a7f37;font-weight:600"':'';
   const cards=groups.length?groups.map(g=>card(g.title,'<div class="stack" style="display:flex;flex-wrap:wrap;gap:8px">'+g.items.map(it=>it==='ICP Research Agent'?'<a class="pill"'+rec(it)+' href="'+go('icp-agent')+'" title="Open the ICP Research Agent study">'+e(it)+'</a>':'<span class="pill"'+rec(it)+'>'+e(it)+'</span>').join('')+'</div>')).join(''):empty('No agents match your search.');
   body=header('AI Agents','The Vitalise AI Agents library — '+total+' agents across '+AI_AGENTS_GROUPS.length+' capabilities, searchable and filterable.')+
    '<div class="search" style="margin-bottom:12px"><input type="search" placeholder="Search agents, e.g. enrichment or follow-up." aria-label="Search agents" data-input="aiAgentsQuery" value="'+e(ui.aiAgentsQuery||'')+'"></div>'+
    '<div class="filters">'+chip('all','All')+chip('research','Research & data')+chip('outreach','Messaging & outreach')+chip('sales','Sales execution')+chip('operations','Operations')+'</div>'+
    '<p class="muted small" style="margin:8px 0 0">Highlighted in green: agents recommended to build alongside the ICP Research Agent.</p>'+
    '<div class="stack">'+cards+'</div>';
  }
  return tabs(settingsTabs,page,k=>go(k))+body;
}

// Searchable documentation hub for the ICP Research Agent (single source of truth).
function icpDocsHtml(ui={}){
  const q=(ui.icpDocsQuery||'').trim().toLowerCase();
  const docs=[
    ['Overview','The agent turns a registered project brief into an evidence-backed shortlist of ideal counterparties, running in batches.'],
    ['How it runs','Event-driven off project-add / targeting edits via a QStash self-rescheduling pump — no cron. Dormant until the Config tab enables it (icpConfig.enabled).'],
    ['Discovery','Each fresh run makes one budget-guarded search to seed candidate companies (domain + name), deduped account-wide, then judges them one slice per tick.'],
    ['Evidence discipline','Registration proves existence only; never infer rights or ownership; grade every claim; never fabricate contacts (mark "not publicly listed").'],
    ['Deal-type templates','offtake, equity, EPC — each derives a different "ideal counterparty"; the deal type is chosen at registration.'],
    ['Config & caps','Batch size (5/10/20/25), a hard 50 credits/day ceiling enforced through the cost ledger, per-source caps counted per day, and a calibratable confidence threshold.'],
    ['Registries','AU → ABR/ASIC + SAILIS (SA land). UK → Companies House, France → SIRENE, Japan → gBizINFO, South Africa → CIPC, Nigeria → CAC, Kenya → BRS, Ghana → RGD, Tanzania → BRELA (national-first, aggregators as fallback). Africa (~21 markets) → Fylings, then OC. US / Canada / rest of EU → OpenCorporates. Opt-in: a source runs only when its env key, endpoint and per-source cap are set; otherwise it abstains and refunds.'],
    ['Verification','An ensemble vote of Jev + Liquid + a deterministic rule-checker; confidence = agreement × evidence grade. Voters abstain when unavailable, so a missing source never fabricates a vote.'],
    ['Findings & review','A qualifying candidate lands in PENDING_REVIEW — never auto-verified. In the Queue tab an admin Promotes it to a real lead or Dismisses it.'],
    ['Environment keys','EXA_API_KEY, PERPLEXITY_API_KEY, LIQUID_API_KEY (+ LIQUID_MODEL, default d1.2-ultra), ABR/ASIC/SAILIS _API_KEY + _ENDPOINT, TYPESAFE_API_KEY (Jev), QSTASH_TOKEN + QSTASH_CURRENT/NEXT_SIGNING_KEY. Secrets live in env/Render only — never the DB or this panel.'],
    ['Known limits','Global dedup means each company is judged once ever; two runs ticking at the same moment can briefly overshoot the daily cap; a live QStash smoke test is still pending.'],
    ['Audit & export','Every action writes an append-only audit row; exportable as CSV.'],
    ['Inbound API (v2)','REST/MCP intake with an API-key handshake — planned, not yet enabled.'],
  ];
  const match=docs.filter(d=>!q||(d[0]+' '+d[1]).toLowerCase().includes(q));
  return '<div class="search" style="margin-bottom:12px"><input type="search" placeholder="Search documentation" aria-label="Search documentation" data-input="icpDocsQuery" value="'+e(ui.icpDocsQuery||'')+'"></div>'+
    (match.length?'<div class="stack">'+match.map(d=>'<div class="icp-doc"><strong>'+e(d[0])+'</strong><p class="muted small">'+e(d[1])+'</p></div>').join('')+'</div>':empty('No docs match your search.'));
}

// Setup reference for every registry/provider adapter: env keys, register/endpoint URL, and how to
// get it. Rendered in the ICP admin panel's Adapters tab so the operator can wire keys + caps later.
function icpAdaptersHtml(){
  const rows=[
    ['Exa','EXA_API_KEY','https://api.exa.ai','Key from the Exa dashboard; used for candidate discovery + signal sourcing.','live-verified'],
    ['Jev (TypeSafe)','TYPESAFE_API_KEY · TYPESAFE_MODEL','https://api.typesafe.ai','Already used by the app for lead scoring; model default jev-latest.','configured'],
    ['Liquid','LIQUID_API_KEY · LIQUID_MODEL · LIQUID_BASE_URL','https://api.liquid.ai','Second reasoning voter; model d1.2-ultra. Env key only.','docs-only'],
    ['ABR (AU)','ABR_API_KEY · ABR_ENDPOINT','https://abr.business.gov.au/abrxmlsearch/AbrXmlSearch.asmx','Apply for ABN Lookup Web Services (https://abr.business.gov.au/Documentation/WebServiceRegistration) → email → API token (GUID). XML Simple Protocol.','docs-only'],
    ['ASIC (AU)','ASIC_API_KEY · ASIC_ENDPOINT','https://api.asic.gov.au','Paid ASIC portal key (https://www.asic.gov.au/online-services/asic-portals/asic-portal-keys). Generic placeholder — needs a real endpoint + adapter.','placeholder'],
    ['SAILIS (AU-SA land)','SAILIS_API_KEY · SAILIS_ENDPOINT','https://www.landservices.com.au/products-and-services/product-api/','Land Services SA licensed product API. Generic placeholder.','placeholder'],
    ['Companies House (UK)','COMPANIES_HOUSE_API_KEY','https://api.company-information.service.gov.uk','Free API key from https://developer.company-information.service.gov.uk. Basic auth.','docs-only'],
    ['SIRENE (FR)','SIRENE_API_KEY or SIRENE_APP_KEY + SIRENE_APP_SECRET','https://api.insee.fr/entreprises/sirene/V3.11','INSEE app key + secret (OAuth token at https://api.insee.fr/token).','docs-only'],
    ['gBizINFO (JP)','GBIZINFO_API_KEY','https://info.gbiz.go.jp/hojin/v2','Apply on gBizINFO (API利用申請) → confirmation email → API token. Free; XML.','docs-only'],
    ['OpenCorporates (global)','OPENCORPORATES_API_KEY','https://api.opencorporates.com/v0.4','Token from opencorporates.com; the search endpoint needs search entitlement.','docs-only'],
    ['Fylings (Africa ~21)','FYLINGS_API_KEY','https://www.fylings.com/api','Free Bearer key (~100/mo) from the Fylings dashboard. Pan-African aggregator.','docs-only'],
    ['CIPC (ZA)','CIPC_API_KEY or CIPC_APP_KEY + CIPC_APP_SECRET + CIPC_TOKEN_URL','https://api.cipc.co.za','OAuth2 via https://developer.cipc.co.za.','docs-only'],
    ['CAC (NG)','CAC_API_KEY (+ CAC_ENDPOINT / CAC_TOKEN_URL)','https://api.cac.gov.ng','Official CAC VAS or an integrator (e.g. Mono, FastCAC). Endpoint varies by provider.','docs-only'],
    ['BRS (KE)','BRS_API_KEY (+ BRS_ENDPOINT / BRS_TOKEN_URL)','https://brs.ecitizen.go.ke','No confirmed free public API — portal/reseller access.','uncertain'],
    ['RGD (GH)','RGD_API_KEY (+ RGD_ENDPOINT / RGD_TOKEN_URL)','https://orc.gov.gh','No confirmed free public API — portal/reseller access.','uncertain'],
    ['BRELA (TZ)','BRELA_API_KEY (+ BRELA_ENDPOINT / BRELA_TOKEN_URL)','https://www.brela.go.tz','No confirmed free public API — portal/reseller access.','uncertain'],
  ];
  const code=s=>'<code class="small">'+e(s)+'</code>';
  const body=rows.map(r=>tr(['<strong>'+e(r[0])+'</strong>',code(r[1]),code(r[2]),e(r[3])+' <span class="pill">'+e(r[4])+'</span>']));
  return note('Add each adapter’s env keys to your local .env (for npm run icp:probe) or to Render, then raise its per-source cap above 0 in the Config tab. Run npm run icp:probe to make one live call per configured source. Status: docs-only = built from provider docs, not yet live-verified; placeholder/uncertain = no confirmed public API.')+
    table(['Adapter','Env keys','Endpoint / register','How to get · status'],body);
}


