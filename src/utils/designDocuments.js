// Figures for the Protection and "How your net worth changed" screens of the
// Dec 2026 design. Pure and in minor units (UGX * 100) like the rest of utils.
import { DEFAULT_INFLATION_PCT } from './freedom.js';

const n = (v) => Number(v) || 0;

const PER_YEAR = { monthly: 12, quarterly: 4, yearly: 1, once: 0 };
const LIFE = /\b(life|term|funeral|whole of life)\b/i;
const HEALTH = /\b(health|medical|hospital)\b/i;

/** What kind of cover a policy is, read from its name: 'life', 'health' or 'other'. */
export function coverKind(policy) {
  const name = policy?.name ?? '';
  if (HEALTH.test(name)) return 'health';
  if (LIFE.test(name)) return 'life';
  return 'other';
}

/**
 * Protection: the policies his Nomad Money phone keeps (read-only here), the
 * nominee Nomad holds as next of kin, and the gaps between them. Without a
 * phone the policies are unknown, so no policy gap is claimed.
 */
export function protection({ phone = null, user = null, advisor = null, today = new Date() }) {
  const known = Array.isArray(phone?.policies);
  const policies = (phone?.policies ?? []).map((p) => {
    const renews = p.renews ?? null;
    const days = renews ? Math.round((Date.parse(renews) - today.getTime()) / 86_400_000) : null;
    return {
      name: p.name,
      insurer: p.insurer ?? null,
      kind: coverKind(p),
      coverMinor: n(p.coverMinor),
      premiumMinor: n(p.premiumMinor),
      freq: p.freq ?? 'yearly',
      yearlyPremiumMinor: n(p.premiumMinor) * (PER_YEAR[p.freq] ?? 1),
      renews,
      renewsSoon: days != null && days >= 0 && days <= 60,
      lapsed: days != null && days < 0,
    };
  });
  const has = (kind) => policies.some((p) => p.kind === kind && !p.lapsed);
  const nominee = user?.nextOfKinName ? { name: user.nextOfKinName } : null;
  const gaps = [];
  if (known && !has('life')) gaps.push('No life cover on record');
  if (known && !has('health')) gaps.push('No health cover on record');
  if (!nominee) gaps.push('Nominee not set');
  const guarantees = (advisor?.guarantees ?? []).map((g) => ({ id: g.id, borrower: g.borrower, lender: g.lender || null, amountMinor: n(g.amountMinor), endDate: g.endDate ?? null }));
  return {
    known,
    policies,
    guarantees,
    guaranteedMinor: guarantees.reduce((t, g) => t + g.amountMinor, 0),
    hasLife: has('life'),
    hasHealth: has('health'),
    nominee,
    gaps,
    yearlyPremiumMinor: policies.reduce((t, p) => t + p.yearlyPremiumMinor, 0),
  };
}

const sum = (rows, key) => rows.reduce((t, r) => t + n(r[key]), 0);

/**
 * How net worth with Nomad changed between two dates
 * (api/journey?resource=statement): opening and closing balances, the money
 * that came in and went out, interest, and what investments gained. Only
 * Nomad's own records have history, so the statement covers Nomad accounts
 * and Nomad-managed investments. Whatever the records don't explain is shown
 * as its own line, never folded into gains.
 */
export function statementOfChanges({ from, to, opening, closing, flows = {}, firstValues = {}, inflationPct = DEFAULT_INFLATION_PCT }) {
  const openHold = new Map((opening?.holdings ?? []).filter((h) => h.valueMinor != null).map((h) => [h.id, n(h.valueMinor)]));
  const closeHold = (closing?.holdings ?? []).filter((h) => h.valueMinor != null);

  let investedInPeriod = 0;
  let gains = 0;
  for (const h of closeHold) {
    const close = n(h.valueMinor);
    if (openHold.has(h.id)) gains += close - openHold.get(h.id);
    else if (firstValues[h.id] != null) {
      // Started in the period: its first value counts as money put in, the rest as gain.
      investedInPeriod += n(firstValues[h.id]);
      gains += close - n(firstValues[h.id]);
    }
  }

  const openingMinor = sum(opening?.accounts ?? [], 'balanceMinor') + [...openHold.values()].reduce((t, v) => t + v, 0);
  const closingMinor = sum(closing?.accounts ?? [], 'balanceMinor') + closeHold.reduce((t, h) => t + n(h.valueMinor), 0);
  const addedMinor = n(flows.topup) + n(flows.auto_save) + n(flows.withdrawal) + investedInPeriod;
  const interestMinor = n(flows.interest);
  const adjustmentsMinor = n(flows.adjustment);
  const changeMinor = closingMinor - openingMinor;
  const unexplainedMinor = changeMinor - addedMinor - interestMinor - gains - adjustmentsMinor;

  const investBase = [...openHold.values()].reduce((t, v) => t + v, 0) + investedInPeriod;
  const real = (g) => (g == null ? null : (1 + g) / (1 + inflationPct / 100) - 1);
  const growth = openingMinor > 0 ? changeMinor / openingMinor : null;
  const investReturn = investBase > 0 ? gains / investBase : null;
  const fromSaving = changeMinor > 0 && addedMinor > 0 && addedMinor <= changeMinor ? addedMinor / changeMinor : null;

  return {
    from,
    to,
    openingMinor,
    closingMinor,
    changeMinor,
    lines: [
      { key: 'added', label: 'Money you added', note: 'Deposits minus withdrawals', valueMinor: addedMinor },
      { key: 'interest', label: 'Interest on savings', note: 'Paid into your Nomad accounts', valueMinor: interestMinor },
      { key: 'gains', label: 'Investment gains', note: investReturn == null ? 'Investments with Nomad' : null, valueMinor: gains, returnPct: investReturn, realReturnPct: real(investReturn) },
      ...(adjustmentsMinor !== 0 ? [{ key: 'adjustments', label: 'Corrections', note: 'Adjustments Nomad posted', valueMinor: adjustmentsMinor }] : []),
      ...(unexplainedMinor !== 0 ? [{ key: 'unexplained', label: 'Unexplained', note: 'Records incomplete · review with your advisor', valueMinor: unexplainedMinor, warn: true }] : []),
    ],
    growth,
    realGrowth: real(growth),
    fromSaving,
    inflationPct,
  };
}

/** The period a statement covers: 1 Jan of `year` to the end of today, or the whole year if it is past. Dates are YYYY-MM-DD, `to` exclusive. */
export function statementPeriod(year, today = new Date()) {
  const thisYear = today.getUTCFullYear();
  const from = `${year}-01-01`;
  if (year < thisYear) return { from, to: `${year + 1}-01-01`, full: true };
  const t = new Date(Date.UTC(thisYear, today.getUTCMonth(), today.getUTCDate() + 1));
  return { from, to: t.toISOString().slice(0, 10), full: false };
}
