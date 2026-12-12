import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recomputeRollup} from '../model.mjs';

test('recomputeRollup: counts Jev scored/unscored/stale, tiers, and contact email coverage', () => {
  const project = {
    name:'P',
    leads:[
      {id:'a',jevFit:{score:3.2,tier:'Strong',scoredAt:'2026-12-01T00:00:00Z'},contacts:[
        {email:'x@a.com',emailVerified:'safe'},{email:'y@a.com',emailVerified:'catch_all'},{name:'no-email'}
      ]},
      {id:'b',jevFit:{score:2.1,tier:'Partial',stale:true,scoredAt:'2026-12-02T00:00:00Z'},contacts:[
        {email:'z@b.com',emailVerified:'invalid'}
      ]},
      {id:'c',contacts:[]},
      {id:'d',contacts:[{email:'w@d.com'}]}
    ]
  };
  const r = recomputeRollup(project);
  assert.equal(r.leads,4);
  assert.equal(r.jev.scored,1);      // only 'a' has a fresh finite score
  assert.equal(r.jev.stale,1);       // 'b' is flagged stale
  assert.equal(r.jev.unscored,2);    // 'c','d'
  assert.equal(r.jev.tiers.A,1);
  assert.deepEqual(r.jev.tiers.B,0);
  assert.equal(r.jev.avgScore,3.2);
  assert.equal(r.contacts.total,5);
  assert.equal(r.contacts.withEmail,4);
  assert.equal(r.contacts.noEmail,1);
  assert.equal(r.contacts.safe,1);
  assert.equal(r.contacts.catch_all,1);
  assert.equal(r.contacts.invalid,1);
  assert.equal(r.contacts.leadsCovered,3);   // a,b,d
  assert.equal(r.contacts.leadsOneContact,2); // b,d
  assert.equal(r.contacts.leadsNoContact,1);  // c
  assert.equal(project.rollup,r);
});
