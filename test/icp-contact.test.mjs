// Contact Finder Agent core locks: Director-only gate, selection, and the discover→email→verify→attach flow.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchDecisionMaker, selectDirectors, findContacts, hasUsableEmail} from '../icpContact.mjs';

test('hasUsableEmail: string statuses — invalid is NOT usable, safe/catch_all/unknown/role are', () => {
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'invalid' }), false, 'invalid must be re-looked-up');
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'disposable' }), false);
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'spamtrap' }), false);
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'safe' }), true);
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'catch_all' }), true);
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'unknown' }), true);
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: 'role_account' }), true);
  assert.equal(hasUsableEmail({ email: 'a@x.com', emailVerified: false }), true, 'unverified-but-present is usable (no re-spend)');
  assert.equal(hasUsableEmail({ email: '', emailVerified: 'safe' }), false, 'no email is never usable');
});

test('findContacts re-looks-up a director whose stored email is invalid', async () => {
  const attached = [];
  const res = await findContacts({
    company: { domain: 'acme.com', name: 'Acme' },
    discoverDirectors: async () => [{ name: 'Jane Doe', title: 'CFO' }],
    existingContacts: [{ name: 'Jane Doe', title: 'CFO', email: 'old@acme.com', emailVerified: 'invalid' }],
    findEmail: async () => ({ outcome: 'match', email: 'jane@acme.com', provider: 'LimaData', credits: 1 }),
    verify: async () => ({ status: 'safe', credits: 1 }),
    recordCost: async () => {}, attach: (c) => attached.push(c),
  });
  assert.equal(res.skipped, 0, 'invalid email must not be skipped');
  assert.equal(attached.length, 1);
  assert.equal(attached[0].email, 'jane@acme.com');
});

test('matchDecisionMaker keeps Directors and C-suite, excludes IC', () => {
  assert.equal(matchDecisionMaker('Managing Director'), true);
  assert.equal(matchDecisionMaker('Non-Executive Director'), true);
  assert.equal(matchDecisionMaker('Board Member'), true);
  assert.equal(matchDecisionMaker('Chief Executive Officer'), true); // C-suite now included (option 2)
  assert.equal(matchDecisionMaker('CFO'), true);
  assert.equal(matchDecisionMaker('President'), true);
  assert.equal(matchDecisionMaker('Head of Sales'), false);
  assert.equal(matchDecisionMaker('Software Engineer'), false);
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
  assert.equal(attached[0].nameSource, 'EXA+Firecrawl');
  assert.equal(attached[0].status, 'valid');
  assert.equal(costs.filter(c => c.tool === 'LimaData').length, 2);
  assert.equal(costs.filter(c => c.tool === 'Reoon').length, 2);
});

test('findContacts returns no-domain when the company lacks a domain', async () => {
  const res = await findContacts({ company: {}, discoverDirectors: async () => [], findEmail: async () => ({}) });
  assert.equal(res.error, 'no-domain');
});

test('findContacts skips a director who already has a usable email (no spend)', async () => {
  let emailCalls = 0;
  const res = await findContacts({
    company: { domain: 'acme.com' },
    existingContacts: [{ name: 'Jane Doe', email: 'jane@acme.com', emailVerified: true }],
    discoverDirectors: async () => [{ name: 'Jane Doe', title: 'CFO' }],
    findEmail: async () => { emailCalls++; return { outcome: 'match', email: 'x', credits: 4 }; },
    verify: async () => ({ status: 'valid', credits: 1 }),
  });
  assert.equal(emailCalls, 0);
  assert.equal(res.skipped, 1);
  assert.equal(res.contacts.length, 0);
});

test('findContacts skips a director already attempted today (no duplicate submission)', async () => {
  let emailCalls = 0;
  const res = await findContacts({
    company: { domain: 'acme.com' },
    alreadyAttempted: async (name) => name === 'Jane Doe',
    discoverDirectors: async () => [{ name: 'Jane Doe', title: 'CFO' }],
    findEmail: async () => { emailCalls++; return { outcome: 'match', email: 'x', credits: 4 }; },
    verify: async () => ({ status: 'valid', credits: 1 }),
  });
  assert.equal(emailCalls, 0);
  assert.equal(res.skipped, 1);
});

test('findContacts records the attempt even on no_result, so it is not re-asked', async () => {
  const attempts = [];
  await findContacts({
    company: { domain: 'acme.com' },
    discoverDirectors: async () => [{ name: 'Nobody', title: 'Director' }],
    findEmail: async () => ({ outcome: 'no_result', email: '', credits: 4 }),
    recordAttempt: (name, domain) => attempts.push([name, domain]),
  });
  assert.deepEqual(attempts, [['Nobody', 'acme.com']]);
});

test('findContacts skips Reoon when the provider already returned a deliverable status', async () => {
  let verifyCalls = 0;
  const res = await findContacts({
    company: { domain: 'acme.com' },
    discoverDirectors: async () => [{ name: 'Jane', title: 'CFO' }],
    findEmail: async () => ({ outcome: 'match', email: 'j@acme.com', provider: 'FullEnrich', verifyStatus: 'DELIVERABLE', credits: 1 }),
    verify: async () => { verifyCalls++; return { status: 'valid', credits: 1 }; },
  });
  assert.equal(verifyCalls, 0);
  assert.equal(res.contacts[0].status, 'DELIVERABLE');
});

test('findContacts keeps a found email when Reoon verify throws (never discards a paid result)', async () => {
  const attached = [];
  await findContacts({
    company: { domain: 'acme.com' },
    discoverDirectors: async () => [{ name: 'Jane', title: 'CFO' }],
    findEmail: async () => ({ outcome: 'match', email: 'j@acme.com', provider: 'LimaData', credits: 4 }),
    verify: async () => { throw new Error('Reoon down'); },
    attach: (c) => attached.push(c),
  });
  assert.equal(attached.length, 1);
  assert.equal(attached[0].email, 'j@acme.com');
  assert.equal(attached[0].status, 'unverified');
});
