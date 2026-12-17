import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePayload, validateFigures, normalizeFigures, planFigures } from '../../../api/_lib/moneyLinkPlan.js';
import { appFigures } from '../../../api/_lib/moneyLink.js';
import { buildJourneyModel } from '../journeyModel.js';
import { projectFreedom, independencePct } from '../freedom.js';

const UGX = (n) => String(n * 100);

test('figures: a full payload from the phone passes', () => {
  const figures = {
    period: '2026-11', savingsRatePct: 31.4, keptMinor: UGX(2500000), coreCostsMinor: UGX(4100000), investmentIncomeMinor: UGX(600000),
    givingPct: 10, inflationPct: 6,
    balanceSheet: { currentMinor: UGX(9000000), fixedMinor: UGX(40000000), shortDebtMinor: UGX(1200000), longDebtMinor: UGX(15000000) },
    incomeByBusiness: [{ name: 'Iwachu', amountMinor: UGX(3000000) }],
    policies: [{ name: 'Life cover', insurer: 'Jubilee', coverMinor: UGX(200000000), premiumMinor: UGX(150000), freq: 'monthly', renews: '2027-03-01' }],
  };
  assert.deepEqual(validatePayload({ mode: 'preview', asOf: '2026-11', figures }), []);
});

test('figures: bad shapes are named', () => {
  const errs = validateFigures({ period: 'Nov', keptMinor: '12.5', savingsRatePct: 'high', balanceSheet: { currentMinor: 'x' }, policies: [{ name: '', freq: 'weekly', renews: '1/3' }], incomeByBusiness: [{ amountMinor: 'x' }] });
  for (const bit of ['period', 'keptMinor', 'savingsRatePct', 'balanceSheet.currentMinor', 'policies[0]: name', 'policies[0].freq', 'policies[0].renews', 'incomeByBusiness[0]: name', 'incomeByBusiness[0]: amountMinor']) {
    assert.ok(errs.some((e) => e.includes(bit)), `expected a problem about ${bit}: ${errs.join(' | ')}`);
  }
  assert.deepEqual(validateFigures([]), ['figures must be an object']);
});

test('figures: re-sending the same figures writes nothing', () => {
  const f = { keptMinor: 250000000, savingsRatePct: 31.44, unknown: 'dropped' };
  const first = planFigures(f, null);
  assert.equal(first.write, true);
  assert.deepEqual(first.figures, { keptMinor: '250000000', savingsRatePct: 31.4 });
  const stored = { ...first.figures, asOf: '2026-11', receivedAt: '2026-12-01T00:00:00Z' };
  assert.equal(planFigures({ savingsRatePct: 31.4, keptMinor: '250000000' }, stored).write, false);
  assert.equal(planFigures({ savingsRatePct: 32, keptMinor: '250000000' }, stored).write, true);
  assert.equal(planFigures(undefined, stored).write, false);
  assert.deepEqual(normalizeFigures({ policies: [{ name: ' Car ', renews: '' }] }).policies, [{ name: 'Car', insurer: null, coverMinor: null, premiumMinor: null, freq: null, renews: null }]);
});

test('app figures: net worth splits into available and locked, goals show % funded', () => {
  const today = new Date('2026-12-17T00:00:00Z');
  const accounts = [
    { id: 'l', kind: 'liquid', name: 'Liquid', isGroup: false, balanceMinor: UGX(5000000) },
    { id: 'g', kind: 'goal', name: 'Land', isGroup: false, balanceMinor: UGX(10000000), targetMinor: UGX(40000000) },
    { id: 'h', kind: 'goal', name: 'Family house', isGroup: true, balanceMinor: UGX(30000000), targetMinor: UGX(60000000), members: [{ username: 'niyigaba', contributionMinor: UGX(12000000) }] },
  ];
  const holdings = [{ id: 'x', providerName: 'Treasury bond', managedBy: 'external', status: 'active', balanceMinor: UGX(20000000), interestRateBps: 1500 }];
  const journey = { expenses: [{ category: 'household', amountMinor: UGX(2000000), frequency: 'monthly' }], income: [], stageOverride: null };
  const user = { username: 'niyigaba' };
  const model = buildJourneyModel({ accounts, holdings, loanTotals: { owedToYouMinor: '0', youOweMinor: UGX(1000000) }, journey, user, today });
  const freedom = projectFreedom({ investedMinor: model.position.investedMinor, holdingsIncomeMinor: model.holdingsIncomeMinor, expensesMonthlyMinor: model.expensesMonthlyMinor, contributionMonthlyMinor: Number(UGX(1000000)), today });
  const out = appFigures({ model, user, accounts, holdings, freedom, independencePct: independencePct(model.independence), inflationPct: 6 });

  // saved 5M + 10M + 12M (his share of the group goal) + invested 20M − owes 1M
  assert.equal(out.netWorth.totalMinor, UGX(46000000));
  assert.equal(out.netWorth.availableMinor, UGX(5000000));
  assert.equal(out.netWorth.lockedMinor, UGX(41000000));
  assert.equal(out.independencePct, 13); // 20M × 15% ÷ 12 = 250k a month against 2M of costs
  assert.match(out.freedomDate, /^\d{4}-\d{2}$/);
  assert.deepEqual(out.holdings, [{ name: 'Treasury bond', productType: null, currency: null, managedBy: 'external', valueMinor: UGX(20000000) }]);
  assert.deepEqual(out.goals.map((g) => [g.name, g.pctFunded, g.mineMinor]), [['Land', 25, UGX(10000000)], ['Family house', 50, UGX(12000000)]]);
});
