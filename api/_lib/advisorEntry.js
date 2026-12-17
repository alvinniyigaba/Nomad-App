// Advisor entry (Dec 2026 design, stage 6): the admin console's forms for
// what members can't enter themselves, and what the member's app reads
// back. The tables arrive with a migration that is run by hand, so until
// then reads answer "nothing on record" and writes answer 503.
import { query } from './db.js';
import { GUARANTEE_STATUSES, SHEET_CLASSES, fxRow, guaranteeRow, inflationRow, latestPensions, pensionRow } from './advisorRules.js';

const NOT_MIGRATED = new Set(['42P01', '42703']);
const s = (v) => (v == null ? null : v.toString());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function rowsOrEmpty(text, params = []) {
  try {
    return (await query(text, params)).rows;
  } catch (err) {
    if (NOT_MIGRATED.has(err.code)) return [];
    throw err;
  }
}

/** Runs a write, turning "table not there yet" into a 503 the console can show. */
async function write(res, fn) {
  try {
    return await fn();
  } catch (err) {
    if (NOT_MIGRATED.has(err.code)) return res.status(503).json({ error: 'Advisor entry needs the schema applied first (Syncs & tools › Apply schema).' });
    throw err;
  }
}

async function userIdFor(username) {
  if (typeof username !== 'string' || !username.trim()) return null;
  const { rows } = await query('SELECT id FROM users WHERE username = $1', [username.trim().toLowerCase()]);
  return rows[0]?.id ?? null;
}

const pensionOut = (r) => ({ id: r.id, scheme: r.scheme, provider: r.provider, balanceMinor: s(r.balance_minor), asOf: r.as_of, note: r.note, createdAt: r.created_at });
const guaranteeOut = (g) => ({ id: g.id, borrower: g.borrower, lender: g.lender, amountMinor: s(g.amount_minor), startDate: g.start_date, endDate: g.end_date, status: g.status, note: g.note });

async function pensionRows(userId) {
  return rowsOrEmpty(
    `SELECT id, scheme, provider, balance_minor, as_of::text AS as_of, note, created_at
     FROM pension_balances WHERE user_id = $1 ORDER BY as_of DESC, created_at DESC`,
    [userId],
  );
}

async function guaranteeRows(userId) {
  return rowsOrEmpty(
    `SELECT id, borrower, lender, amount_minor, start_date::text AS start_date, end_date::text AS end_date, status, note
     FROM guarantees WHERE user_id = $1 ORDER BY status = 'active' DESC, created_at DESC`,
    [userId],
  );
}

async function latestInflation() {
  const rows = await rowsOrEmpty('SELECT as_of::text AS as_of, rate_pct FROM inflation_rates ORDER BY as_of DESC LIMIT 1');
  return rows[0] ? { asOf: rows[0].as_of, ratePct: Number(rows[0].rate_pct) } : null;
}

/** For the member's own screens: current pension statements, active guarantees, the advisor's inflation rate and holding classes. */
export async function advisorFigures(userId) {
  const [pensions, guarantees, inflation, classes] = await Promise.all([
    pensionRows(userId),
    guaranteeRows(userId),
    latestInflation(),
    rowsOrEmpty('SELECT id, sheet_class FROM external_holdings WHERE user_id = $1 AND sheet_class IS NOT NULL', [userId]),
  ]);
  return {
    pensions: latestPensions(pensions).map(pensionOut),
    guarantees: guarantees.filter((g) => g.status === 'active').map(guaranteeOut),
    inflation,
    classes: Object.fromEntries(classes.map((c) => [c.id, c.sheet_class])),
  };
}

/**
 * resource=advisor-entry
 * GET ?username            -> pension statements (all), guarantees, holdings with their class
 * POST { username, pension: { scheme, provider?, balanceMinor, asOf, note? } }
 * POST { username, guarantee: { borrower, lender?, amountMinor, startDate?, endDate?, note? } }
 * PATCH { username, guaranteeId, status }      (active | released | called)
 * PATCH { username, holdingId, sheetClass }    (current | fixed | null for the default)
 */
export async function handleAdvisorEntry(req, res) {
  const username = req.method === 'GET' ? req.query.username : req.body?.username;
  const userId = await userIdFor(username);
  if (!userId) return res.status(404).json({ error: 'No such user' });

  if (req.method === 'GET') {
    const [pensions, guarantees, holdings] = await Promise.all([
      pensionRows(userId),
      guaranteeRows(userId),
      rowsOrEmpty('SELECT id, provider_name, product_type, managed_by, status, sheet_class FROM external_holdings WHERE user_id = $1 ORDER BY created_at', [userId]),
    ]);
    return res.status(200).json({
      pensions: pensions.map(pensionOut),
      guarantees: guarantees.map(guaranteeOut),
      holdings: holdings.map((h) => ({ id: h.id, providerName: h.provider_name, productType: h.product_type, managedBy: h.managed_by, status: h.status, sheetClass: h.sheet_class ?? null })),
    });
  }

  const body = req.body ?? {};
  if (req.method === 'POST' && body.pension) {
    const { value, error } = pensionRow(body.pension);
    if (error) return res.status(400).json({ error });
    return write(res, async () => {
      const { rows } = await query(
        `INSERT INTO pension_balances (user_id, scheme, provider, balance_minor, as_of, note) VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, scheme, provider, balance_minor, as_of::text AS as_of, note, created_at`,
        [userId, value.scheme, value.provider, value.balanceMinor, value.asOf, value.note],
      );
      return res.status(200).json({ ok: true, pension: pensionOut(rows[0]) });
    });
  }
  if (req.method === 'POST' && body.guarantee) {
    const { value, error } = guaranteeRow(body.guarantee);
    if (error) return res.status(400).json({ error });
    return write(res, async () => {
      const { rows } = await query(
        `INSERT INTO guarantees (user_id, borrower, lender, amount_minor, start_date, end_date, note) VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, borrower, lender, amount_minor, start_date::text AS start_date, end_date::text AS end_date, status, note`,
        [userId, value.borrower, value.lender, value.amountMinor, value.startDate, value.endDate, value.note],
      );
      return res.status(200).json({ ok: true, guarantee: guaranteeOut(rows[0]) });
    });
  }
  if (req.method === 'PATCH' && (body.guaranteeId || body.holdingId) && !UUID.test(body.guaranteeId ?? body.holdingId)) return res.status(400).json({ error: 'Not a valid id' });
  if (req.method === 'PATCH' && body.guaranteeId) {
    if (!GUARANTEE_STATUSES.includes(body.status)) return res.status(400).json({ error: `status must be one of ${GUARANTEE_STATUSES.join(', ')}` });
    return write(res, async () => {
      const { rows } = await query(
        `UPDATE guarantees SET status = $3, updated_at = now() WHERE id = $1 AND user_id = $2
         RETURNING id, borrower, lender, amount_minor, start_date::text AS start_date, end_date::text AS end_date, status, note`,
        [body.guaranteeId, userId, body.status],
      );
      return rows[0] ? res.status(200).json({ ok: true, guarantee: guaranteeOut(rows[0]) }) : res.status(404).json({ error: 'No such guarantee for this member' });
    });
  }
  if (req.method === 'PATCH' && body.holdingId) {
    const sheetClass = body.sheetClass ?? null;
    if (sheetClass !== null && !SHEET_CLASSES.includes(sheetClass)) return res.status(400).json({ error: 'sheetClass must be current, fixed or null' });
    return write(res, async () => {
      const { rows } = await query('UPDATE external_holdings SET sheet_class = $3 WHERE id = $1 AND user_id = $2 RETURNING id, sheet_class', [body.holdingId, userId, sheetClass]);
      return rows[0] ? res.status(200).json({ ok: true, holdingId: rows[0].id, sheetClass: rows[0].sheet_class }) : res.status(404).json({ error: 'No such holding for this member' });
    });
  }
  return res.status(400).json({ error: 'Send pension or guarantee (POST), or guaranteeId+status or holdingId+sheetClass (PATCH)' });
}

/**
 * resource=rates
 * GET -> the last 24 inflation rates and the FX rates (newest first)
 * POST { kind: 'inflation', asOf, ratePct, source? } | { kind: 'fx', currency, asOf, ugxPerUnit, source? }
 * Entering the same date again (and currency, for FX) corrects it.
 */
export async function handleRates(req, res) {
  if (req.method === 'GET') {
    const [inflation, fx] = await Promise.all([
      rowsOrEmpty('SELECT as_of::text AS as_of, rate_pct, source FROM inflation_rates ORDER BY as_of DESC LIMIT 24'),
      rowsOrEmpty('SELECT currency, as_of::text AS as_of, ugx_per_unit, source FROM fx_rates ORDER BY as_of DESC, currency LIMIT 100'),
    ]);
    return res.status(200).json({
      inflation: inflation.map((r) => ({ asOf: r.as_of, ratePct: Number(r.rate_pct), source: r.source })),
      fx: fx.map((r) => ({ currency: r.currency, asOf: r.as_of, ugxPerUnit: Number(r.ugx_per_unit), source: r.source })),
    });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body ?? {};
  if (body.kind === 'inflation') {
    const { value, error } = inflationRow(body);
    if (error) return res.status(400).json({ error });
    return write(res, async () => {
      await query(
        `INSERT INTO inflation_rates (as_of, rate_pct, source) VALUES ($1,$2,$3)
         ON CONFLICT (as_of) DO UPDATE SET rate_pct = EXCLUDED.rate_pct, source = EXCLUDED.source, created_at = now()`,
        [value.asOf, value.ratePct, value.source],
      );
      return res.status(200).json({ ok: true, inflation: value });
    });
  }
  if (body.kind === 'fx') {
    const { value, error } = fxRow(body);
    if (error) return res.status(400).json({ error });
    return write(res, async () => {
      await query(
        `INSERT INTO fx_rates (currency, as_of, ugx_per_unit, source) VALUES ($1,$2,$3,$4)
         ON CONFLICT (currency, as_of) DO UPDATE SET ugx_per_unit = EXCLUDED.ugx_per_unit, source = EXCLUDED.source, created_at = now()`,
        [value.currency, value.asOf, value.ugxPerUnit, value.source],
      );
      return res.status(200).json({ ok: true, fx: value });
    });
  }
  return res.status(400).json({ error: "kind must be 'inflation' or 'fx'" });
}
