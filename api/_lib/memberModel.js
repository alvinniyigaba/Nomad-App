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
async function accountsFor(userId) {
  const { rows } = await query(
    `SELECT a.id, a.kind, a.name, a.is_group, a.target_minor, a.target_date,
            COALESCE(SUM(l.amount_minor), 0)::bigint AS balance_minor
     FROM accounts a
     LEFT JOIN ledger_entries l ON l.account_id = a.id
     WHERE a.closed_at IS NULL
       AND ((a.is_group = false AND a.user_id = $1)
        OR (a.is_group = true AND EXISTS (SELECT 1 FROM account_members m WHERE m.account_id = a.id AND m.user_id = $1)))
     GROUP BY a.id
     ORDER BY a.is_group ASC, a.kind DESC, a.created_at ASC`,
    [userId],
  );
  return Promise.all(
    rows.map(async (a) => {
      const base = { id: a.id, kind: a.kind, name: a.name, isGroup: a.is_group, targetMinor: s(a.target_minor), targetDate: a.target_date, balanceMinor: s(a.balance_minor) };
      if (!a.is_group) return base;
      const [members, contributions] = await Promise.all([getAccountMembers(a.id), getContributionsByAccount(a.id)]);
      return { ...base, members: members.map((m) => ({ username: m.username, contributionMinor: s(contributions[m.userId] ?? 0n) })) };
    }),
  );
}

/** Holdings shaped like GET /api/external-holdings (history oldest first). */
async function holdingsFor(userId) {
  const rows = await rowsOrEmpty('SELECT * FROM external_holdings WHERE user_id = $1 ORDER BY created_at', [userId]);
  return Promise.all(
    rows.map(async (h) => {
      const history = h.managed_by === 'nomad'
        ? (await rowsOrEmpty('SELECT value_minor, snapshot_date::text AS d FROM investment_snapshots WHERE holding_id = $1 ORDER BY snapshot_date ASC', [h.id]))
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
async function journeyFor(userId) {
  const [expenses, income, placements] = await Promise.all([
    rowsOrEmpty(
      `SELECT DISTINCT ON (category) category, amount_minor, frequency FROM member_expenses
       WHERE user_id = $1 AND effective_from <= CURRENT_DATE ORDER BY category, effective_from DESC, created_at DESC`, [userId]),
    rowsOrEmpty(
      `SELECT DISTINCT ON (label) label, kind, amount_minor, frequency FROM member_income
       WHERE user_id = $1 AND effective_from <= CURRENT_DATE ORDER BY label, effective_from DESC, created_at DESC`, [userId]),
    rowsOrEmpty('SELECT archetype FROM archetype_placements WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId]),
  ]);
  return {
    expenses: expenses.filter((r) => Number(r.amount_minor) > 0).map((r) => ({ category: r.category, amountMinor: s(r.amount_minor), frequency: r.frequency })),
    income: income.filter((r) => Number(r.amount_minor) > 0).map((r) => ({ label: r.label, kind: r.kind, amountMinor: s(r.amount_minor), frequency: r.frequency })),
    stageOverride: placements[0]?.archetype ?? null,
  };
}

/** The latest figures the member's phone sent. Null until money_figures exists and a phone has sent some. */
export async function latestPhoneFigures(userId) {
  const rows = await rowsOrEmpty('SELECT figures, as_of, created_at FROM money_figures WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId]);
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
