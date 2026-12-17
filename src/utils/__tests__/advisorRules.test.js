import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fxRow, guaranteeRow, inflationRow, latestPensions, pensionRow } from '../../../api/_lib/advisorRules.js';

const today = new Date('2026-12-17T09:00:00Z');

test('pension statements need a scheme, a whole balance and a past date', () => {
  assert.deepEqual(pensionRow({ scheme: 'nssf', balanceMinor: '1250000000', asOf: '2026-06-30' }, today).value,
    { scheme: 'nssf', provider: '', balanceMinor: 1250000000, asOf: '2026-06-30', note: null });
  assert.match(pensionRow({ scheme: 'sacco', balanceMinor: 1, asOf: '2026-06-30' }, today).error, /scheme/);
  assert.match(pensionRow({ scheme: 'nssf', balanceMinor: 1.5, asOf: '2026-06-30' }, today).error, /whole/);
  assert.match(pensionRow({ scheme: 'nssf', balanceMinor: 1, asOf: '2027-01-01' }, today).error, /future/);
});

test('guarantees need a borrower, a positive amount and dates in order', () => {
  assert.equal(guaranteeRow({ borrower: ' Brian ', amountMinor: 500000000 }).value.borrower, 'Brian');
  assert.match(guaranteeRow({ amountMinor: 1 }).error, /borrower/);
  assert.match(guaranteeRow({ borrower: 'B', amountMinor: 0 }).error, /positive/);
  assert.match(guaranteeRow({ borrower: 'B', amountMinor: 1, startDate: '2026-05-01', endDate: '2026-01-01' }).error, /before/);
});

test('rates are bounded and FX excludes UGX', () => {
  assert.equal(inflationRow({ asOf: '2026-11-30', ratePct: '3.456' }, today).value.ratePct, 3.46);
  assert.match(inflationRow({ asOf: '2026-11-30', ratePct: 'x' }, today).error, /ratePct/);
  assert.equal(fxRow({ currency: 'usd', asOf: '2026-12-01', ugxPerUnit: 3680 }, today).value.currency, 'USD');
  assert.match(fxRow({ currency: 'UGX', asOf: '2026-12-01', ugxPerUnit: 1 }, today).error, /other than UGX/);
  assert.match(fxRow({ currency: 'USD', asOf: '2026-12-01', ugxPerUnit: 0 }, today).error, /positive/);
});

test('latestPensions keeps the newest statement per scheme and provider', () => {
  const rows = [
    { id: 3, scheme: 'nssf', provider: '', as_of: '2026-06-30' },
    { id: 2, scheme: 'pension', provider: 'Old Mutual', as_of: '2026-03-31' },
    { id: 1, scheme: 'nssf', provider: '', as_of: '2025-12-31' },
  ];
  assert.deepEqual(latestPensions(rows).map((r) => r.id), [3, 2]);
});
