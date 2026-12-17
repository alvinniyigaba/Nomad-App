// One member's journey model on the server, built from the same pure code the
// member's screens use (src/utils/journeyModel.js and freedom.js), so the
// Nomad Money phone and the Nomad App can't show different figures.
import { query } from './db.js';
import { getAccountMembers } from './access.js';
import { getContributionsByAccount } from './ledger.js';
import { getLoansForUser } from './loanAgreements.js';
import { buildJourneyModel } from '../../src/utils/journeyModel.js';
import { projectFreedom, independencePct, DEFAULT_INFLATION_PCT } from '../../src/utils/freedom.js';

const NOT_MIGRATED = new Set(['42P01', '42703']);
const s = (v) => (v == null ? null : v.toString());

async function rowsOrEmpty(text, params) {
  try {
    return (await query(text, params)).rows;
  } catch (err) {
    if (NOT_MIGRATED.has(err.code)) return [];
    throw err;
  }
}

/** Open accounts the member owns or belongs to, shaped like GET /api/accounts. */
async function accountsFor(userId, asOf = null) {
  const { rows } = await query(
    `SELECT a.id, a.kind, a.name, a.is_group, a.target_minor, a.target_date,
            COALESCE(SUM(l.amount_minor), 0)::bigint AS balance_minor,
            COALESCE(SUM(l.amount_minor) FILTER (WHERE l.user_id = $1), 0)::bigint AS mine_minor
     FROM accounts a
     LEFT JOIN ledger_entries l ON l.account_id = a.id AND ($2::timestamptz IS NULL OR l.created_at < $2::timestamptz)
     WHERE ($2::timestamptz IS NULL OR a.created_at < $2::timestamptz)
       AND (a.closed_at IS NULL OR ($2::timestamptz IS NOT NULL AND a.closed_at >= $2::timestamptz))
       AND ((a.is_group = false AND a.user_id = $1)
        OR (a.is_group = true AND EXISTS (SELECT 1 FROM account_members m WHERE m.account_id = a.id AND m.user_id = $1)))
     GROUP BY a.id
     ORDER BY a.is_group ASC, a.kind DESC, a.created_at ASC`,
    [userId, asOf],
  );
  return Promise.all(
    rows.map(async (a) => {
      const base = { id: a.id, kind: a.kind, name: a.name, isGroup: a.is_group, targetMinor: s(a.target_minor), targetDate: a.target_date, balanceMinor: s(a.balance_minor) };
      if (!a.is_group) return base;
      // In the past, only the member's own share is known cheaply and it is all his position needs.
      if (asOf) return { ...base, mineMinor: s(a.mine_minor) };
      const [members, contributions] = await Promise.all([getAccountMembers(a.id), getContributionsByAccount(a.id)]);
      return { ...base, members: members.map((m) => ({ username: m.username, contributionMinor: s(contributions[m.userId] ?? 0n) })) };
    }),
  );
}

/** Holdings shaped like GET /api/external-holdings (history oldest first). */
async function holdingsFor(userId, asOf = null) {
  const rows = await rowsOrEmpty('SELECT * FROM external_holdings WHERE user_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz) ORDER BY created_at', [userId, asOf]);
  return Promise.all(
    rows.map(async (h) => {
      const history = h.managed_by === 'nomad'
        ? (await rowsOrEmpty('SELECT value_minor, snapshot_date::text AS d FROM investment_snapshots WHERE holding_id = $1 AND ($2::date IS NULL OR snapshot_date < $2::date) ORDER BY snapshot_date ASC', [h.id, asOf]))
          .map((sn) => ({ date: sn.d, valueMinor: s(sn.value_minor) }))
        : [];
      return {
        id: h.id, providerName: h.provider_name, productType: h.product_type, managedBy: h.managed_by, status: h.status,
        sector: h.sector ?? null, currency: h.investment_currency, interestRateBps: h.interest_rate_bps,
        investedMinor: s(h.invested_minor), balanceMinor: s(h.balance_minor), history,
      };
    }),
  );
}

/** The figure in force today per category / label, as GET /api/journey returns them. */
async function journeyFor(userId, asOf = null) {
  const [expenses, income, placements] = await Promise.all([
    rowsOrEmpty(
      `SELECT DISTINCT ON (category) category, amount_minor, frequency FROM member_expenses
       WHERE user_id = $1 AND effective_from <= COALESCE($2::date, CURRENT_DATE) AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
       ORDER BY category, effective_from DESC, created_at DESC`, [userId, asOf]),
    rowsOrEmpty(
      `SELECT DISTINCT ON (label) label, kind, amount_minor, frequency FROM member_income
       WHERE user_id = $1 AND effective_from <= COALESCE($2::date, CURRENT_DATE) AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
       ORDER BY label, effective_from DESC, created_at DESC`, [userId, asOf]),
    rowsOrEmpty('SELECT archetype FROM archetype_placements WHERE user_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz) ORDER BY created_at DESC LIMIT 1', [userId, asOf]),
  ]);
  return {
    expenses: expenses.filter((r) => Number(r.amount_minor) > 0).map((r) => ({ category: r.category, amountMinor: s(r.amount_minor), frequency: r.frequency })),
    income: income.filter((r) => Number(r.amount_minor) > 0).map((r) => ({ label: r.label, kind: r.kind, amountMinor: s(r.amount_minor), frequency: r.frequency })),
    stageOverride: placements[0]?.archetype ?? null,
  };
}

/** The latest figures the member's phone sent. Null until money_figures exists and a phone has sent some. */
export async function latestPhoneFigures(userId, before = null) {
  const rows = await rowsOrEmpty('SELECT figures, as_of, created_at FROM money_figures WHERE user_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz) ORDER BY created_at DESC LIMIT 1', [userId, before]);
  return rows[0] ? { ...rows[0].figures, asOf: rows[0].as_of, receivedAt: rows[0].created_at } : null;
}

/**
 * Everything both apps need about one member, derived now. The freedom date
 * uses the money the phone says he kept last month as the monthly
 * contribution, and his plan's inflation rate when the phone sent one.
 */
export async function memberModel(userId, today = new Date()) {
  const [users, accounts, holdings, loans, journey, phone] = await Promise.all([
    query('SELECT username, date_of_birth FROM users WHERE id = $1', [userId]).then((r) => r.rows),
    accountsFor(userId), holdingsFor(userId), getLoansForUser(userId), journeyFor(userId), latestPhoneFigures(userId),
  ]);
  const user = { username: users[0]?.username, dateOfBirth: users[0]?.date_of_birth ?? null };
  const model = buildJourneyModel({ accounts, holdings, loanTotals: loans.totals, journey, user, today });
  const inflationPct = Number(phone?.inflationPct) || DEFAULT_INFLATION_PCT;
  const freedom = projectFreedom({
    investedMinor: model.position.investedMinor,
    holdingsIncomeMinor: model.holdingsIncomeMinor,
    declaredPassiveMinor: model.declaredPassiveMinor,
    expensesMonthlyMinor: model.expensesMonthlyMinor,
    contributionMonthlyMinor: Math.max(0, Number(phone?.keptMinor) || 0),
    inflationPct,
    today,
  });
  return { model, user, accounts, holdings, loans, phone, freedom, inflationPct, independencePct: independencePct(model.independence) };
}

/**
 * What each line of the balance sheet stood at on `asOf` (YYYY-MM-DD), for
 * the year-ago column. Only figures with history come back: ledger accounts
 * (his own share of a group fund) and investments Nomad manages. Investments
 * held elsewhere and loans keep no history, so they are left out and the
 * screen shows a dash rather than today's figure dressed up as last year's.
 */
export async function balancesAsOf(userId, asOf) {
  const [accounts, holdings] = await Promise.all([accountsFor(userId, asOf), holdingsFor(userId, asOf)]);
  return {
    asOf,
    accounts: accounts.map((a) => ({ id: a.id, kind: a.kind, isGroup: a.isGroup, balanceMinor: a.isGroup ? a.mineMinor : a.balanceMinor })),
    holdings: holdings
      .filter((h) => h.managedBy === 'nomad' && h.status === 'active')
      .map((h) => ({ id: h.id, valueMinor: h.history.at(-1)?.valueMinor ?? null })),
  };
}

/**
 * What moved through Nomad for the member between two dates (`to`
 * exclusive): ledger totals by kind for his own entries, and the first value
 * of each Nomad-managed holding inside the period (for one that started in
 * it). Opening and closing balances come from balancesAsOf.
 */
export async function flowsBetween(userId, from, to) {
  const [ledger, firsts] = await Promise.all([
    query(
      `SELECT kind, COALESCE(SUM(amount_minor), 0)::bigint AS total
       FROM ledger_entries
       WHERE user_id = $1 AND created_at >= $2::timestamptz AND created_at < $3::timestamptz
       GROUP BY kind`,
      [userId, from, to],
    ),
    rowsOrEmpty(
      `SELECT DISTINCT ON (s.holding_id) s.holding_id, s.value_minor
       FROM investment_snapshots s JOIN external_holdings h ON h.id = s.holding_id
       WHERE h.user_id = $1 AND h.managed_by = 'nomad'
         AND s.snapshot_date >= $2::date AND s.snapshot_date < $3::date
       ORDER BY s.holding_id, s.snapshot_date ASC`,
      [userId, from, to],
    ),
  ]);
  return {
    flows: Object.fromEntries(ledger.rows.map((r) => [r.kind, s(r.total)])),
    firstValues: Object.fromEntries(firsts.map((r) => [r.holding_id, s(r.value_minor)])),
  };
}
