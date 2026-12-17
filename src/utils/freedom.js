// Freedom date: the first month when passive income covers day-to-day costs,
// with costs rising with inflation. Pure and in minor units (UGX * 100), so the
// member's screens and the Nomad Money link show the same date.
//
// The projection (Dec 2026 design, after the Family Financial Plan):
//   - invested money grows at the yield it earns now (passive income ÷ invested)
//     and each month adds what the member keeps (from Nomad Money when linked)
//   - declared passive income (rent, say) and costs both rise with inflation
//   - the date is the first month when projected passive income ≥ projected costs
// It is a projection from today's figures, not a promise; screens label it so.

export const DEFAULT_INFLATION_PCT = 6;
const MAX_MONTHS = 50 * 12;

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM', `n` months after `today`'s month. */
export function addMonthsYm(today, n) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/**
 * yieldPct: annual passive yield on invested money (holdings' projected income × 12 ÷ invested).
 * Returns { date: 'YYYY-MM' | null, months, reason } — null with a reason when it can't be projected.
 */
export function projectFreedom({
  investedMinor, holdingsIncomeMinor, declaredPassiveMinor = 0, expensesMonthlyMinor,
  contributionMonthlyMinor = 0, inflationPct = DEFAULT_INFLATION_PCT, today = new Date(),
}) {
  const costs = Number(expensesMonthlyMinor) || 0;
  if (costs <= 0) return { date: null, months: null, reason: 'no_costs' };
  const declared = Number(declaredPassiveMinor) || 0;
  let assets = Math.max(0, Number(investedMinor) || 0);
  const income = Number(holdingsIncomeMinor) || 0;
  if (income + declared >= costs) return { date: addMonthsYm(today, 0), months: 0, reason: null };
  const monthlyYield = assets > 0 ? income / assets : 0;
  const add = Math.max(0, Number(contributionMonthlyMinor) || 0);
  if (monthlyYield <= 0 || (assets === 0 && add === 0)) return { date: null, months: null, reason: monthlyYield <= 0 ? 'no_yield' : 'no_savings' };
  const inflation = (1 + inflationPct / 100) ** (1 / 12);
  let costNow = costs, declaredNow = declared;
  for (let n = 1; n <= MAX_MONTHS; n += 1) {
    assets = assets * (1 + monthlyYield) + add;
    costNow *= inflation; declaredNow *= inflation;
    if (assets * monthlyYield + declaredNow >= costNow) return { date: addMonthsYm(today, n), months: n, reason: null };
  }
  return { date: null, months: null, reason: 'beyond_50_years' };
}

/** Independence as a whole percent (passive ÷ costs), null when no costs are on record. */
export const independencePct = (ratio) => (ratio == null ? null : Math.round(ratio * 100));
