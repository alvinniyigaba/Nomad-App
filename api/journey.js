import { requireFullSession } from './_lib/auth.js';
import { query } from './_lib/db.js';
import { designPreviewEnabled, journeyEnabled, moneyLinkEnabled } from './_lib/features.js';
import { balancesAsOf, flowsBetween, latestPhoneFigures } from './_lib/memberModel.js';
import { advisorFigures } from './_lib/advisorEntry.js';
import { statementPeriod } from '../src/utils/designDocuments.js';
import { deviceFromRequest, phoneCors, setRoute, snapshot, sync } from './_lib/moneyLink.js';

// Postgres codes for "relation does not exist" / "column does not exist".
// The journey tables arrive with a migration that is run by hand after the
// code deploys, so until then this endpoint answers "nothing on record"
// instead of failing.
const NOT_MIGRATED = new Set(['42P01', '42703']);

async function rowsOrEmpty(text, params) {
  try {
    const { rows } = await query(text, params);
    return rows;
  } catch (err) {
    if (NOT_MIGRATED.has(err.code)) return [];
    throw err;
  }
}

/**
 * Read-only: what Nomad has on record about the signed-in member's costs
 * and income, plus any stage override. The current figure for each cost
 * category / income label is its latest row; a zero amount means retired
 * and is left out. Stage, independence and spread are derived on the
 * client from this and the accounts/holdings/loans endpoints — nothing
 * here is a stored total. effective_from is selected as text: read as a
 * JS Date it would shift a day wherever the server isn't on UTC.
 */
export default async function handler(req, res) {
  if (req.query?.resource === 'money') return handleMoney(req, res);
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const session = await requireFullSession(req, res);
  if (!session) return;
  if (!journeyEnabled(session.username)) return res.status(404).json({ error: 'Not found' });
  if (req.query?.resource === 'figures') return handleFigures(session, res);
  if (req.query?.resource === 'statement') return handleStatement(req, session, res);

  const [expenses, income, placements] = await Promise.all([
    rowsOrEmpty(
      `SELECT DISTINCT ON (category) category, amount_minor, frequency, effective_from::text AS effective_from
       FROM member_expenses WHERE user_id = $1
       ORDER BY category, effective_from DESC, created_at DESC`,
      [session.user_id],
    ),
    rowsOrEmpty(
      `SELECT DISTINCT ON (label) label, kind, amount_minor, frequency, effective_from::text AS effective_from
       FROM member_income WHERE user_id = $1
       ORDER BY label, effective_from DESC, created_at DESC`,
      [session.user_id],
    ),
    rowsOrEmpty(
      'SELECT archetype, created_at FROM archetype_placements WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [session.user_id],
    ),
  ]);

  return res.status(200).json({
    expenses: expenses
      .filter((r) => Number(r.amount_minor) > 0)
      .map((r) => ({ category: r.category, amountMinor: r.amount_minor.toString(), frequency: r.frequency, effectiveFrom: r.effective_from })),
    income: income
      .filter((r) => Number(r.amount_minor) > 0)
      .map((r) => ({ label: r.label, kind: r.kind, amountMinor: r.amount_minor.toString(), frequency: r.frequency, effectiveFrom: r.effective_from })),
    stageOverride: placements[0]?.archetype ?? null,
  });
}

/** Twelve months before `today`, as YYYY-MM-DD (UTC), clamped to month end. */
export function yearAgo(today = new Date()) {
  const y = today.getUTCFullYear() - 1;
  const m = today.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = Math.min(today.getUTCDate(), last);
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * resource=figures (Dec 2026 design preview only): the totals his Nomad
 * Money phone last sent (cash flow, core costs, cash and debts outside
 * Nomad), read-only here, plus the balance-sheet lines that have history as
 * they stood a year ago. Everything else the screens derive on the client.
 */
async function handleFigures(session, res) {
  if (!designPreviewEnabled(session.username)) return res.status(404).json({ error: 'Not found' });
  const [phone, past, advisor] = await Promise.all([
    latestPhoneFigures(session.user_id),
    balancesAsOf(session.user_id, yearAgo()),
    advisorFigures(session.user_id),
  ]);
  return res.status(200).json({ phone, yearAgo: past, advisor });
}

/**
 * resource=statement&year=YYYY (Dec 2026 design preview only): what the
 * "How your net worth changed" statement needs for one calendar year, to
 * today for the current one. Balances at both ends and the flows between;
 * the statement itself is worked out on the client.
 */
async function handleStatement(req, session, res) {
  if (!designPreviewEnabled(session.username)) return res.status(404).json({ error: 'Not found' });
  const thisYear = new Date().getUTCFullYear();
  const year = req.query?.year == null ? thisYear : Number(req.query.year);
  if (!Number.isInteger(year) || year < 2020 || year > thisYear) return res.status(400).json({ error: 'year must be between 2020 and this year' });
  const { from, to, full } = statementPeriod(year);
  const [opening, closing, moved] = await Promise.all([
    balancesAsOf(session.user_id, from),
    balancesAsOf(session.user_id, to),
    flowsBetween(session.user_id, from, to),
  ]);
  return res.status(200).json({ year, from, to, full, opening, closing, ...moved });
}

/**
 * resource=money: the Nomad Money phone app (device token, not a session).
 * GET  -> snapshot the phone caches for offline use (accounts, loans, figures on record)
 * POST -> { mode: 'preview' | 'commit', asOf: 'YYYY-MM', costs, income, contributions, repayments }
 *         or { action: 'route', agreementId, route: 'app' | 'nomad_money' } for the member's own side of a loan
 *         preview never writes; commit appends only what changed (see _lib/moneyLinkPlan.js).
 * Lives here rather than in its own file because the Hobby plan's 12 functions are all used.
 */
async function handleMoney(req, res) {
  phoneCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  let member;
  try {
    member = await deviceFromRequest(req);
  } catch (err) {
    if (NOT_MIGRATED.has(err.code)) return res.status(503).json({ error: 'Nomad Money link is not switched on yet (migration pending)' });
    throw err;
  }
  if (!member) return res.status(401).json({ error: 'This phone is not linked, or its link was revoked' });
  if (!moneyLinkEnabled(member.username)) return res.status(404).json({ error: 'Not found' });

  if (req.method === 'GET') return res.status(200).json(await snapshot(member));
  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
    const out = body?.action === 'route' ? await setRoute(member, body) : await sync(member, body);
    return res.status(out.status).json(out.body);
  }
  return res.status(405).json({ error: 'Method not allowed' });
}
