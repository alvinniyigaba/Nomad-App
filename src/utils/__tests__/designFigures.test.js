import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceSheet, freedomFigures, phoneCard, planChecks, runwayAll } from '../designFigures.js';

const model = {
  position: { liquidMinor: 500_000_00, goalsMinor: 200_000_00, groupMinor: 100_000_00, investedMinor: 1_000_000_00, owedToYouMinor: 0, youOweMinor: 300_000_00 },
  expensesMonthlyMinor: 100_000_00,
  holdingsIncomeMinor: 10_000_00,
  declaredPassiveMinor: 0,
  independence: 0.1,
};
const holdings = [
  { id: 'h1', providerName: 'Xeno', managedBy: 'nomad', status: 'active', history: [{ date: '2026-11-30', valueMinor: '60000000' }] },
  { id: 'h2', providerName: 'Land', managedBy: 'external', status: 'active', balanceMinor: '40000000' },
];
const phone = {
  keptMinor: '20000000', coreCostsMinor: '9500000', savingsRatePct: 21.5, givingPct: 11, inflationPct: 6,
  balanceSheet: { currentMinor: '30000000', fixedMinor: '0', shortDebtMinor: '5000000', longDebtMinor: '0' },
  period: '2026-11',
};
const yearAgo = { asOf: '2025-12-17', accounts: [{ id: 'a', kind: 'liquid', isGroup: false, balanceMinor: '40000000' }], holdings: [{ id: 'h1', valueMinor: '50000000' }] };

test('balance sheet splits current and fixed, and adds what the phone holds outside Nomad', () => {
  const s = balanceSheet({ model, holdings, phone, yearAgo });
  assert.deepEqual(s.current.map((l) => l.key), ['liquid', 'cashOutside']);
  assert.deepEqual(s.fixed.map((l) => l.key), ['goals', 'group', 'nomadInvested', 'elsewhere']);
  assert.equal(s.totals.assetsMinor, 500_000_00 + 300_000_00 + 200_000_00 + 100_000_00 + 600_000_00 + 400_000_00);
  assert.equal(s.totals.debtMinor, 50_000_00 + 300_000_00);
  assert.equal(s.availableMinor, 800_000_00);
  assert.equal(Math.round(s.debtToAssets * 1000), Math.round((350 / 2100) * 1000));
  assert.equal(s.pensionMissing, true);
});

test('year-ago totals stay blank when a line with money in it has no history', () => {
  const s = balanceSheet({ model, holdings, phone, yearAgo });
  assert.equal(s.current[0].priorMinor, 400_000_00);
  assert.equal(s.fixed.find((l) => l.key === 'nomadInvested').priorMinor, 500_000_00);
  assert.equal(s.totals.priorAssetsMinor, null);
  assert.equal(s.netWorthChange, null);
});

test('without a phone, the sheet is the App’s own figures and the card is empty', () => {
  const s = balanceSheet({ model, holdings, phone: null });
  assert.equal(s.phoneKnown, false);
  assert.equal(s.current.length, 1);
  assert.equal(phoneCard(null), null);
  assert.equal(runwayAll(model, null), 5);
});

test('runway counts cash outside Nomad; freedom uses what the phone says he kept', () => {
  assert.equal(runwayAll(model, phone), 8);
  const f = freedomFigures(model, phone, new Date(Date.UTC(2026, 11, 17)));
  assert.equal(f.independencePct, 10);
  assert.equal(f.usesPhone, true);
  assert.match(f.freedom.date, /^\d{4}-\d{2}$/);
});

test('plan checks judge giving, buffer and debt against his rules', () => {
  const sheet = balanceSheet({ model, holdings, phone });
  const checks = planChecks({ model, phone, sheet });
  assert.deepEqual(checks.map((c) => c.met), [true, false, true]);
  assert.deepEqual(planChecks({ model, phone: null, sheet }).map((c) => c.met), [null, false, true]);
});

test('advisor entries: pension lines, holdings classed as current, and the inflation fallback', () => {
  const advisor = {
    pensions: [{ id: 7, scheme: 'nssf', provider: '', balanceMinor: '250000000', asOf: '2026-06-30' }],
    guarantees: [],
    inflation: { asOf: '2026-11-30', ratePct: 3.5 },
    classes: { h2: 'current' },
  };
  const s = balanceSheet({ model, holdings, phone, yearAgo, advisor });
  assert.deepEqual(s.current.map((l) => l.key), ['liquid', 'cashOutside', 'reachable']);
  assert.equal(s.current.at(-1).valueMinor, 400_000_00);
  assert.deepEqual(s.fixed.map((l) => l.key), ['goals', 'group', 'nomadInvested', 'pension-7']);
  assert.equal(s.fixed.at(-1).label, 'NSSF');
  assert.equal(s.pensionMissing, false);
  assert.equal(s.totals.assetsMinor, 500_000_00 + 300_000_00 + 400_000_00 + 200_000_00 + 100_000_00 + 600_000_00 + 2_500_000_00);
  // The phone's rate wins; without it the advisor's applies.
  assert.equal(freedomFigures(model, phone, new Date('2026-12-17'), advisor).inflationPct, 6);
  assert.equal(freedomFigures(model, null, new Date('2026-12-17'), advisor).inflationPct, 3.5);
});

test('moving a Nomad-managed holding to current drops its year-ago comparison', () => {
  const s = balanceSheet({ model, holdings, phone, yearAgo, advisor: { classes: { h1: 'current' } } });
  assert.equal(s.fixed.find((l) => l.key === 'nomadInvested'), undefined);
  assert.equal(s.current.find((l) => l.key === 'reachable').valueMinor, 600_000_00);
});
