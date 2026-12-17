import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverKind, protection, statementOfChanges, statementPeriod } from '../designDocuments.js';

const today = new Date('2026-12-17T09:00:00Z');

test('cover kind is read from the policy name', () => {
  assert.equal(coverKind({ name: 'Term life' }), 'life');
  assert.equal(coverKind({ name: 'Family medical plan' }), 'health');
  assert.equal(coverKind({ name: 'Car' }), 'other');
});

test('protection lists gaps only when the phone sent policies', () => {
  const none = protection({ phone: null, user: { nextOfKinName: 'Amina' }, today });
  assert.equal(none.known, false);
  assert.deepEqual(none.gaps, []);

  const p = protection({
    phone: { policies: [{ name: 'Life cover', insurer: 'X', coverMinor: '5000000000', premiumMinor: '1000000', freq: 'monthly', renews: '2027-01-31' }] },
    user: {},
    today,
  });
  assert.deepEqual(p.gaps, ['No health cover on record', 'Nominee not set']);
  assert.equal(p.yearlyPremiumMinor, 12_000_000);
  assert.equal(p.policies[0].renewsSoon, true);
});

test('a lapsed policy does not count as cover', () => {
  const p = protection({ phone: { policies: [{ name: 'Health', freq: 'yearly', renews: '2026-11-01' }] }, user: { nextOfKinName: 'A' }, today });
  assert.equal(p.policies[0].lapsed, true);
  assert.ok(p.gaps.includes('No health cover on record'));
});

test('statement of changes reconciles and keeps what records do not explain apart', () => {
  const s = statementOfChanges({
    from: '2026-01-01',
    to: '2026-12-18',
    opening: { accounts: [{ balanceMinor: '1000' }], holdings: [{ id: 'h1', valueMinor: '2000' }] },
    closing: { accounts: [{ balanceMinor: '1600' }], holdings: [{ id: 'h1', valueMinor: '2300' }, { id: 'h2', valueMinor: '550' }] },
    flows: { topup: '700', withdrawal: '-200', interest: '50' },
    firstValues: { h2: '500' },
    inflationPct: 6,
  });
  assert.equal(s.openingMinor, 3000);
  assert.equal(s.closingMinor, 4450);
  const line = Object.fromEntries(s.lines.map((l) => [l.key, l.valueMinor]));
  assert.equal(line.added, 1000);
  assert.equal(line.interest, 50);
  assert.equal(line.gains, 350);
  assert.equal(line.unexplained, 50);
  assert.equal(s.lines.reduce((t, l) => t + l.valueMinor, 0), s.changeMinor);
  assert.equal(Math.round(s.growth * 1000), 483);
  assert.ok(s.realGrowth < s.growth);
});

test('a statement that fully reconciles has no unexplained line', () => {
  const s = statementOfChanges({ from: 'a', to: 'b', opening: { accounts: [{ balanceMinor: '100' }] }, closing: { accounts: [{ balanceMinor: '150' }] }, flows: { auto_save: '50' } });
  assert.equal(s.lines.some((l) => l.key === 'unexplained'), false);
  assert.equal(s.fromSaving, 1);
});

test('statement period runs to the end of today, or the whole of a past year', () => {
  assert.deepEqual(statementPeriod(2026, today), { from: '2026-01-01', to: '2026-12-18', full: false });
  assert.deepEqual(statementPeriod(2025, today), { from: '2025-01-01', to: '2026-01-01', full: true });
  assert.equal(statementPeriod(2026, new Date('2026-12-31T20:00:00Z')).to, '2027-01-01');
});

test('protection lists the loans the advisor recorded as guaranteed', () => {
  const p = protection({ phone: null, user: { nextOfKinName: 'Ann' }, advisor: { guarantees: [{ id: 1, borrower: 'Brian', lender: 'Stanbic', amountMinor: '500000000', endDate: '2027-06-30' }] } });
  assert.equal(p.guarantees.length, 1);
  assert.equal(p.guaranteedMinor, 500_000_000);
  assert.deepEqual(p.gaps, []);
});
