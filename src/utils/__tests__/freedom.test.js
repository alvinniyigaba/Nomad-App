import test from 'node:test';
import assert from 'node:assert/strict';
import { projectFreedom, addMonthsYm, independencePct } from '../freedom.js';

const today = new Date(Date.UTC(2026, 11, 17));
const M = (ugx) => ugx * 100;

test('freedom date: already independent is this month', () => {
  const r = projectFreedom({ investedMinor: M(100e6), holdingsIncomeMinor: M(1e6), expensesMonthlyMinor: M(900e3), today });
  assert.deepEqual(r, { date: '2026-12', months: 0, reason: null });
});

test('freedom date: saving more brings it closer, inflation pushes it out', () => {
  const base = { investedMinor: M(30e6), holdingsIncomeMinor: M(250e3), expensesMonthlyMinor: M(3.6e6), today };
  const slow = projectFreedom({ ...base, contributionMonthlyMinor: M(1e6) });
  const fast = projectFreedom({ ...base, contributionMonthlyMinor: M(2e6) });
  const hot = projectFreedom({ ...base, contributionMonthlyMinor: M(1e6), inflationPct: 12 });
  assert.ok(slow.months > fast.months);
  assert.ok(hot.months > slow.months || hot.date === null);
  assert.match(slow.date, /^\d{4}-\d{2}$/);
});

test('freedom date: says why it cannot project', () => {
  assert.equal(projectFreedom({ investedMinor: 0, holdingsIncomeMinor: 0, expensesMonthlyMinor: 0, today }).reason, 'no_costs');
  assert.equal(projectFreedom({ investedMinor: M(1e6), holdingsIncomeMinor: 0, expensesMonthlyMinor: M(1e6), today }).reason, 'no_yield');
});

test('month helpers', () => {
  assert.equal(addMonthsYm(today, 3), '2027-03');
  assert.equal(independencePct(0.234), 23);
  assert.equal(independencePct(null), null);
});
