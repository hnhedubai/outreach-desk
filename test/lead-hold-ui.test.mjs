// Waiting-list UI regression: the List filter, the row pill, the overview count,
// and the lead-page toggle button are pure string-builder outputs — locked here
// without a browser. (Behavioural half lives in test/model.test.mjs.)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectPage} from '../public/project.js';
import {leadPage} from '../public/flow.js';

const CH=['Call','Email','Instagram','LinkedIn','SMS','WhatsApp'];
const lead=(extra={})=>structuredClone({id:'l1',name:'Acme Power',domain:'acmepower.com',country:'DR Congo',category:'',description:'',
  lifecycle:'Prospect',ltv:0,segment:'',score:null,manual:false,notFit:false,hold:false,
  channels:{LinkedIn:'https://linkedin.com/company/acme-power'},contacts:[],notes:[],drafts:{},
  source:'',addedAt:'2026-01-01T00:00:00Z',domainVerified:'valid',domainCheckedAt:null,...extra});
const proj=(leads)=>({id:'p1',name:'DRC',maxLeads:1000,leads,
  assignments:[],imports:[],searches:[],enrichments:[],history:[],
  configs:Object.fromEntries(CH.map((c,i)=>[c,{enabled:c==='LinkedIn',cap:[8,1,6,5,6,8][i],cooldown:[10,7,5,14,14,10][i],touches:[2,3,1,3,1,1][i],corporate:c==='Email',priority:['A','B','C']}])),
  mailboxes:[],agents:[],globalCooldown:10,targeting:{signals:[],roles:[]}});
const ws={timezone:'UTC',members:[{id:'m1',name:'M',role:'Owner'}],suppressions:[]};

test('leads page offers the List filter with a Waiting list option',()=>{
  const html=projectPage('leads',ws,proj([lead()]),{});
  assert.match(html,/data-filter="leadHold"/);
  assert.match(html,/Waiting list/);
});

test('held leads render a Waiting list pill and count in the header; unheld do not',()=>{
  const held=projectPage('leads',ws,proj([lead({hold:true})]),{});
  assert.match(held,/Waiting list<\/span>/);
  assert.match(held,/1 on waiting list/);
  const plain=projectPage('leads',ws,proj([lead()]),{});
  assert.doesNotMatch(plain,/Waiting list<\/span>/);
  assert.doesNotMatch(plain,/on waiting list/);
});

test('the List filter narrows to waiting or working records',()=>{
  const two=[lead({id:'l1'}),lead({id:'l2',name:'Hold Co',domain:'holdco.com',hold:true})];
  assert.match(projectPage('leads',ws,proj(two),{leadHold:'wait'}),/Hold Co/);
  assert.doesNotMatch(projectPage('leads',ws,proj(two),{leadHold:'wait'}),/Acme Power/);
  assert.match(projectPage('leads',ws,proj(two),{leadHold:'in'}),/Acme Power/);
  assert.doesNotMatch(projectPage('leads',ws,proj(two),{leadHold:'in'}),/Hold Co/);
});

test('overview tile surfaces the waiting count',()=>{
  const html=projectPage('overview',ws,proj([lead({hold:true})]),{});
  assert.match(html,/1 on waiting · deduped by domain/);
});

test('lead record toggles between Put on waiting list and Release to list',()=>{
  assert.match(leadPage(ws,proj([lead()]),lead(),'channels',{}),/Put on waiting list/);
  assert.match(leadPage(ws,proj([lead({hold:true})]),lead({hold:true}),'channels',{}),/Release to list/);
});
