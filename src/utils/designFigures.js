// Figures for the Dec 2026 design of the Nomad App (Home, Balance sheet,
// Goals). Pure and in minor units (UGX * 100) like the rest of utils.
//
// One owner per figure: the App owns ledger balances, investments, loans and
// the freedom date; Nomad Money owns cash flow, core costs, the savings rate
// and the money held outside Nomad. `phone` is the latest set of figures the
// member's Nomad Money phone sent (null until one is linked and has synced);
// its numbers are shown read-only and never stored as the App's own.
import { DEFAULT_INFLATION_PCT, independencePct, projectFreedom } from './freedom.js';
import { externalInvestedMinor, totalInvestedMinor } from './investmentSeries.js';

const n = (v) => Number(v) || 0;
const orNull = (v) => (v == null ? null : Number(v));

/** The phone's totals for accounts outside Nomad, as numbers (0 when it sent none). */
export function outsideNomad(phone) {
  const sheet = phone?.balanceSheet ?? {};
  return {
    known: Boolean(phone?.balanceSheet),
    currentMinor: n(sheet.currentMinor),
    fixedMinor: n(sheet.fixedMinor),
    shortDebtMinor: n(sheet.shortDebtMinor),
    longDebtMinor: n(sheet.longDebtMinor),
  };
}

/** The member's plan rules, from the phone when it sent them, otherwise the defaults. */
export function planRules(phone) {
  return {
    givingTargetPct: phone?.givingTargetPct ?? 10,
    bufferMonths: phone?.bufferMonths ?? 12,
    debtLimitPct: phone?.debtLimitPct ?? 30,
    inflationPct: phone?.inflationPct ?? DEFAULT_INFLATION_PCT,
  };
}

/** The year-ago balances (api/journey?resource=figures) summed the way the model sums today's. */
function pastPosition(yearAgo) {
  if (!yearAgo) return null;
  const sum = (rows) => rows.reduce((t, r) => t + n(r.balanceMinor), 0);
  const accounts = yearAgo.accounts ?? [];
  const nomadHoldings = (yearAgo.holdings ?? []).filter((h) => h.valueMinor != null);
  return {
    asOf: yearAgo.asOf,
    liquidMinor: sum(accounts.filter((a) => !a.isGroup && a.kind === 'liquid')),
    goalsMinor: sum(accounts.filter((a) => !a.isGroup && a.kind === 'goal')),
    groupMinor: sum(accounts.filter((a) => a.isGroup)),
    nomadInvestedMinor: nomadHoldings.reduce((t, h) => t + n(h.valueMinor), 0),
  };
}

/**
 * The balance sheet in the design's shape: current and fixed assets, short
 * and long term debts, each line with where it comes from and, where the
 * figure has history, what it was a year ago (null shows as a dash).
 * Year-ago totals only come out when every line that has money in it has a
 * year-ago figure, so a part-year total is never passed off as the whole.
 */
export function balanceSheet({ model, holdings = [], phone = null, yearAgo = null }) {
  const { position } = model;
  const out = outsideNomad(phone);
  const past = pastPosition(yearAgo);
  const nomadMinor = totalInvestedMinor(holdings);
  const elsewhereMinor = externalInvestedMinor(holdings);
  const hasPension = holdings.some((h) => /nssf|pension|provident/i.test(h.providerName ?? ''));

  const line = (key, label, source, valueMinor, priorMinor = null, note = null) => ({ key, label, source, valueMinor, priorMinor, note });
  const current = [
    line('liquid', 'Liquid fund', 'auto', position.liquidMinor, past?.liquidMinor ?? null, 'Your runway with Nomad'),
    out.known && line('cashOutside', 'Cash outside Nomad', 'phone', out.currentMinor, null, 'Bank and mobile money, from Nomad Money'),
    position.owedToYouMinor > 0 && line('owedToYou', 'Owed to you', 'nomad', position.owedToYouMinor, null, 'Private loans'),
  ].filter(Boolean);
  const fixed = [
    position.goalsMinor > 0 && line('goals', 'Savings goals', 'auto', position.goalsMinor, past?.goalsMinor ?? null),
    position.groupMinor > 0 && line('group', 'Group goals', 'auto', position.groupMinor, past?.groupMinor ?? null, 'Your own contributions'),
    nomadMinor > 0 && line('nomadInvested', 'Investments with Nomad', 'auto', nomadMinor, past?.nomadInvestedMinor ?? null),
    elsewhereMinor > 0 && line('elsewhere', 'Investments held elsewhere', 'nomad', elsewhereMinor, null, 'On record with Nomad'),
    out.known && out.fixedMinor !== 0 && line('fixedOutside', 'Other assets outside Nomad', 'phone', out.fixedMinor, null, 'From Nomad Money'),
  ].filter(Boolean);
  const shortDebt = [
    out.known && line('shortOutside', 'Overdrafts and cards', 'phone', out.shortDebtMinor, null, 'From Nomad Money'),
  ].filter(Boolean);
  const longDebt = [
    position.youOweMinor > 0 && line('loans', 'Private loans you owe', 'nomad', position.youOweMinor),
    out.known && out.longDebtMinor !== 0 && line('longOutside', 'Long-term debt outside Nomad', 'phone', out.longDebtMinor, null, 'From Nomad Money'),
  ].filter(Boolean);

  const total = (lines) => lines.reduce((t, l) => t + l.valueMinor, 0);
  const priorTotal = (lines) => (lines.every((l) => l.valueMinor === 0 || l.priorMinor != null) ? lines.reduce((t, l) => t + (l.priorMinor ?? 0), 0) : null);
  const assetsMinor = total(current) + total(fixed);
  const debtMinor = total(shortDebt) + total(longDebt);
  const availableMinor = Math.max(0, position.liquidMinor) + Math.max(0, out.currentMinor);
  const priorAssets = past ? priorTotal([...current, ...fixed]) : null;
  const priorDebt = past ? priorTotal([...shortDebt, ...longDebt]) : null;
  const priorNet = priorAssets != null && priorDebt != null ? priorAssets - priorDebt : null;
  const netWorthMinor = assetsMinor - debtMinor;

  return {
    asOf: past?.asOf ?? null,
    current, fixed, shortDebt, longDebt,
    totals: {
      currentMinor: total(current), fixedMinor: total(fixed), assetsMinor, priorAssetsMinor: priorAssets,
      shortDebtMinor: total(shortDebt), longDebtMinor: total(longDebt), debtMinor, priorDebtMinor: priorDebt,
      netWorthMinor, priorNetWorthMinor: priorNet,
    },
    availableMinor,
    lockedMinor: Math.max(0, assetsMinor - availableMinor),
    debtToAssets: assetsMinor > 0 ? debtMinor / assetsMinor : null,
    availableShare: assetsMinor > 0 ? availableMinor / assetsMinor : null,
    netWorthChange: priorNet ? (netWorthMinor - priorNet) / Math.abs(priorNet) : null,
    pensionMissing: !hasPension,
    phoneKnown: out.known,
  };
}

/** Months the member could live on money they can reach (liquid fund plus cash outside Nomad). */
export function runwayAll(model, phone) {
  const costs = model.expensesMonthlyMinor;
  if (!(costs > 0)) return null;
  return (Math.max(0, model.position.liquidMinor) + Math.max(0, outsideNomad(phone).currentMinor)) / costs;
}

/** Home's ink hero: independence, and the freedom date after inflation. Same code the Nomad Money link uses. */
export function freedomFigures(model, phone, today = new Date()) {
  const { inflationPct } = planRules(phone);
  const freedom = projectFreedom({
    investedMinor: model.position.investedMinor,
    holdingsIncomeMinor: model.holdingsIncomeMinor,
    declaredPassiveMinor: model.declaredPassiveMinor,
    expensesMonthlyMinor: model.expensesMonthlyMinor,
    contributionMonthlyMinor: Math.max(0, n(phone?.keptMinor)),
    inflationPct,
    today,
  });
  return { independencePct: independencePct(model.independence), freedom, inflationPct, usesPhone: phone?.keptMinor != null };
}

/** The Nomad Money card on Home: the phone's figures, read-only. Null until a phone has synced. */
export function phoneCard(phone) {
  if (!phone) return null;
  const out = outsideNomad(phone);
  return {
    period: phone.period ?? null,
    receivedAt: phone.receivedAt ?? null,
    coreCostsMinor: orNull(phone.coreCostsMinor),
    savingsRatePct: phone.savingsRatePct ?? null,
    cashOutsideMinor: out.known ? out.currentMinor : null,
    shortDebtMinor: out.known ? out.shortDebtMinor : null,
  };
}

/**
 * The plan's three rules on the Goals screen, each with where he stands:
 * giving (share of income last month, from the phone), buffer (runway in
 * months against the target) and debt (debts against assets). `met` is null
 * when there isn't a figure to judge by.
 */
export function planChecks({ model, phone, sheet }) {
  const rules = planRules(phone);
  const runway = runwayAll(model, phone);
  const giving = phone?.givingPct ?? null;
  const debt = sheet?.debtToAssets ?? null;
  return [
    { key: 'giving', label: 'Giving', target: `${rules.givingTargetPct}% first`, actual: giving == null ? null : `${giving}% last month`, met: giving == null ? null : giving >= rules.givingTargetPct },
    { key: 'buffer', label: 'Buffer', target: `${rules.bufferMonths} months`, actual: runway == null ? null : `${Math.floor(runway * 10) / 10} months`, met: runway == null ? null : runway >= rules.bufferMonths },
    { key: 'debt', label: 'Debt', target: `Under ${rules.debtLimitPct}%`, actual: debt == null ? null : `${Math.round(debt * 100)}% of assets`, met: debt == null ? null : debt * 100 < rules.debtLimitPct },
  ];
}
