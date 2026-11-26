// Contact Finder Agent core locks: Director-only gate, selection, and the discover→email→verify→attach flow.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchDirector, selectDirectors, findContacts} from '../icpContact.mjs';

test('matchDirector keeps Director/board titles and excludes C-suite and IC', () => {
  assert.equal(matchDirector('Managing Director'), true);
  assert.equal(matchDirector('Non-Executive Director'), true);
  assert.equal(matchDirector('Board Director'), true);
  assert.equal(matchDirector('Director of Engineering'), true);
  assert.equal(matchDirector('Chief Executive Officer'), false); // C-suite excluded per "directors only"
  assert.equal(matchDirector('Software Engineer'), false);
});

test('selectDirectors filters, dedups by name, and caps', () => {
  const people = [
    { name: 'A B', title: 'Director' }, { name: 'C D', title: 'Analyst' },
    { name: 'a b', title: 'Board Director' }, { name: 'E F', title: 'Managing Director' },
  ];
  assert.deepEqual(selectDirectors(people, { maxContacts: 2 }), [{ name: 'A B', title: 'Director' }, { name: 'E F', title: 'Managing Director' }]);
});

test('findContacts emails only directors, verifies, attaches, and records cost', async () => {
  const attached = [], costs = [];
  const res = await findContacts({
    company: { domain: 'acme.com', name: 'Acme' },
    discoverDirectors: async () => [{ name: 'Jane Director', title: 'Director' }, { name: 'Bob Builder', title: 'Engineer' }, { name: 'Sue Smith', title: 'Managing Director' }],
    findEmail: async (name) => ({ outcome: 'match', email: name.split(' ')[0].toLowerCase() + '@acme.com', credits: 4 }),
    verify: async () => ({ status: 'valid', credits: 1 }),
    attach: (c) => attached.push(c),
    recordCost: (c) => costs.push(c),
  });
  assert.equal(res.attempted, 2, 'only the two directors, not the engineer');
  assert.equal(res.contacts.length, 2);
  assert.deepEqual(res.contacts.map(c => c.name).sort(), ['Jane Director', 'Sue Smith'].sort());
  assert.equal(attached[0].emailSource, 'LimaData');
  assert.equal(attached[0].nameSource, 'Firecrawl');
  assert.equal(attached[0].status, 'valid');
  assert.equal(costs.filter(c => c.tool === 'LimaData').length, 2);
  assert.equal(costs.filter(c => c.tool === 'Reoon').length, 2);
});

test('findContacts returns no-domain when the company lacks a domain', async () => {
  const res = await findContacts({ company: {}, discoverDirectors: async () => [], findEmail: async () => ({}) });
  assert.equal(res.error, 'no-domain');
});
