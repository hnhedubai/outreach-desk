// Contact Finder → model attach: discovered decision-makers become lead contacts, deduped via mergeContacts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createState, perform} from '../model.mjs';

function seededLead(){
  const state = createState();
  const proj = perform(state, 'project-add', { workspace:'grynh2', name:'Acme Outreach', website:'acme.com', offer:'x', ideal:'y' });
  const lead = perform(state, 'lead-add', { workspace:'grynh2', project:proj.project, name:'Acme Inc', domain:'acme.com' });
  return { state, project: proj.project, lead: lead.lead };
}

test('lead-add persists registry identifiers carried from promotePayload', () => {
  const state = createState();
  const proj = perform(state, 'project-add', { workspace:'grynh2', name:'P', website:'acme.com', offer:'x', ideal:'y' });
  perform(state, 'lead-add', { workspace:'grynh2', project:proj.project, name:'Acme Inc', domain:'acme.com', abn:'51824753556', acn:'600000000', companyNumber:'HRB 1' });
  const l = state.workspaces.find(w=>w.id==='grynh2').projects.find(p=>p.id===proj.project).leads.at(-1);
  assert.equal(l.abn, '51824753556');
  assert.equal(l.acn, '600000000');
  assert.equal(l.companyNumber, 'HRB 1');
});

test('icp-contacts-add attaches discovered decision-makers to the lead', () => {
  const { state, project, lead } = seededLead();
  const out = perform(state, 'icp-contacts-add', { workspace:'grynh2', project, lead, contacts:[
    { name:'Jane Doe', title:'CFO', email:'jane@acme.com', linkedin:'https://www.linkedin.com/in/janedoe', emailSource:'LimaData' },
    { name:'Sam Lee', title:'Managing Director', phone:'+1 555 123 4567', emailSource:'FullEnrich' },
  ] });
  assert.equal(out.added, 2);
  const l = state.workspaces[0].projects.find(p=>p.id===project).leads.find(x=>x.id===lead);
  assert.equal(l.contacts.find(c=>c.name==='Jane Doe').email, 'jane@acme.com');
  assert.equal(l.contacts.find(c=>c.name==='Sam Lee').phone, '+1 555 123 4567');
  assert.ok(state.workspaces[0].audit.some(a=>a.type==='Decision-makers found'));
});

test('icp-contacts-add dedups an existing contact by LinkedIn and rejects an empty list', () => {
  const { state, project, lead } = seededLead();
  perform(state, 'icp-contacts-add', { workspace:'grynh2', project, lead, contacts:[{ name:'Jane Doe', title:'CFO', email:'jane@acme.com', linkedin:'https://www.linkedin.com/in/janedoe' }] });
  const again = perform(state, 'icp-contacts-add', { workspace:'grynh2', project, lead, contacts:[{ name:'Jane Doe', title:'CFO', email:'jane@acme.com', linkedin:'https://www.linkedin.com/in/janedoe' }] });
  assert.equal(again.added, 0); // merged, not duplicated
  const l = state.workspaces[0].projects.find(p=>p.id===project).leads.find(x=>x.id===lead);
  assert.equal(l.contacts.length, 1);
  assert.throws(() => perform(state, 'icp-contacts-add', { workspace:'grynh2', project, lead, contacts:[] }));
});
