// Durable admin utility, gated by ADMIN_TOKEN (set as a Vercel environment
// variable, never hardcoded/committed). Combined into one file — Vercel's
// Hobby plan caps Serverless Functions at 12, so admin endpoints share a
// single route dispatched by ?resource=.
//
// resource=migrate (GET): applies db/schema.sql (idempotent) to production.
// One-time in spirit — safe to leave, since re-running it is a no-op.
//
// resource=external-holdings (GET/POST/PATCH/DELETE): manages a user's
// savings/investment products — both Nomad-managed (managedBy: 'nomad')
// and ones Nomad doesn't manage (managedBy: 'external', the default).
// External holdings are entered here after the user discloses them, to
// keep the data clean. Nomad-managed holdings get their value updated by
// posting a dated snapshot (snapshotDate + snapshotValueMinor on PATCH)
// rather than overwriting a single number — that history is what drives
// the real performance chart on Invest.
//
// resource=user-profile (PATCH): writes a user's bio-data fields (date of
// birth, gender, occupation, national ID, address, next of kin). Admin-
// entered, same reasoning as external-holdings.
//
// resource=sync-sheet (GET): reads a published-to-web Google Sheet (CSV) —
// an append-only transaction log — and posts any new rows as real ledger
// entries. Runs daily via Vercel Cron (see vercel.json, authenticated with
// CRON_SECRET) and can also be triggered on demand with the usual
// ?token=ADMIN_TOKEN. Idempotent per row (sheet-row-<n> as the ledger's
// idempotency key), so re-running it never double-posts. Left in place as
// a fallback, but the primary path is now resource=post-entries below.
//
// resource=post-entries (POST): same row validation/posting as sync-sheet,
// but takes pre-parsed rows directly in the request body instead of
// fetching a URL — used when Claude reads a private Google Sheet (via the
// Drive connection, no "publish to web" needed) and submits what it finds.
// Caller supplies its own idempotencyKey per row.
//
// resource=sync-investments (GET): each pilot user keeps their own sheet
// (unlike the shared savings ledger), so INVESTMENT_SHEETS is a JSON env
// var mapping username -> that user's published-to-web CSV URL for just
// their Investments tab. Reads every mapped sheet, upserts one
// external_holdings row per Investment Vehicle (created on first sight,
// managed_by/interest rate/notes refreshed on every run since the sheet
// is the source of truth), and always upserts today's dated snapshot from
// Est. Worth — snapshot inserts are ON CONFLICT (holding_id, date) DO
// UPDATE, so re-running the same day is safe. External (non-Nomad) rows
// also get balance_minor set from Est. Worth, since that's the field the
// app reads for them. Every row's start_date and invested_minor are
// refreshed from Start Date / Net Invested. A "Sector" column, if the
// sheet has one, sets each holding's sector; it is the only column found
// by header name — the rest are read by position, so it must be added to
// the right of the existing columns, never between them. Runs daily via
// Vercel Cron.
//
// resource=accounts (GET): read-only, a user's own accounts and any group
// accounts they belong to, with derived balances (and member lists for
// group accounts) — for verifying a real balance, or confirming an exact
// account name/membership before posting a correction, without needing
// that user's own session.
//
// resource=update-account (PATCH): edits the name and/or target
// (targetMinor, targetDate) of one of a user's own (non-group) accounts.
// Group accounts are excluded on purpose — editing a shared fund is a
// member decision, not an admin one. { id, closed: true } closes an empty
// account (it disappears from the member's app, history kept; refused if it
// holds anything); { id, closed: false } reopens it. Sheet entries never
// post into a closed account.
//
// resource=create-user (POST): onboards one real pilot user — a users row,
// a liquid account (no opening entry; a genuinely new user starts at zero,
// unlike the original fixture users), kyc_status/user_settings at the
// schema's own defaults. No fake goal or balance history — unlike
// scripts/seed.mjs, this never touches existing rows.
//
// resource=delete-user (DELETE): removes a user and everything that
// cascades from it (accounts, ledger entries, kyc/settings). For pilot
// fixture cleanup — e.g. replacing a placeholder record with a properly
// onboarded one. Refuses (unless forced) if the user has ever contributed
// to a group account they don't own, since deleting their ledger entries
// there would silently shrink a shared fund that other members still see.
//
// resource=login-stats (GET): read-only login activity per user, derived
// from sessions (one row per password login; never purged, so this is a
// full history since the pilot started). Not page/feature analytics —
// just login count, first/last login, and how many of those logins
// completed the PIN step.
//
// resource=reset-credentials (POST): sets a user's new password and/or PIN
// ({ username, password?, pin? }) and revokes every session they have, so
// any device signed in with the old login is signed out. The caller
// generates the new values and hands them to the member; they're only
// ever stored as bcrypt hashes and never echoed back.
//
// resource=loans (GET ?username / POST / PATCH): a member's private loans —
// money they lent to, or borrowed from, someone outside Nomad — entered
// from the "Loans" tab of their sheet. loanRef is that tab's Loan ID and
// is unique per member, so a repeated POST returns 409 instead of
// duplicating. Records only: no money moves through Nomad for these.
//
// resource=loan-repayments (POST): appends a repayment to a loan
// ({ loanId, amountMinor, paidOn, memo?, idempotencyKey? }). Append-only;
// a mistake is corrected with a negative amount. Outstanding is always
// derived as principal minus repayments.
//
// resource=loan-agreements (GET ?username): every loan a member is on, as
// they see it in the app — loans between members, their private ledger and
// any older loans not yet copied across — with the totals that feed their
// position. Read-only; members set up and answer loans themselves.
//
// resource=migrate-legacy-loans (POST): copies each older private loan
// (resource=loans above) and its repayments into a private-ledger loan
// agreement, once. Already-copied loans are skipped, so re-running is safe;
// a copied loan stops showing in its old form, so nothing is counted twice.
//
// resource=money-device (GET ?username / POST / DELETE): links or revokes a
// member's Nomad Money phone. The token is returned once and stored hashed.
//
// resource=member-finances (GET ?username / POST): a member's day-to-day
// costs, declared income and any stage override — what their journey
// screens are derived from. Append-only; see handleMemberFinances.
//
// Admin console (/admin, see api/_lib/adminConsole.js). Besides the token
// and Vercel Cron, a signed-in member with a staff_role may call every
// resource here from the console, which sends X-Nomad-Admin: 1. Every
// change, whoever makes it, is written to admin_audit_log.
// resource=whoami (GET): no auth needed; who the browser is signed in as.
// resource=overview (GET): every member's position and flags, fund totals.
// resource=member (GET ?username): everything on record for one member.
// resource=audit-log (GET ?limit&username): the change log, newest first.
// resource=staff (POST { username, role|null }): grants or removes admin
// access. Token only — see scripts/make-staff.sh.
// resource=advisor-entry (GET ?username / POST / PATCH): pension and NSSF
// statements, guarantees and a holding's balance-sheet class, entered by the
// advisor (see api/_lib/advisorEntry.js). resource=rates (GET / POST): the
// advisor's inflation and FX rates.
import { readFileSync } from 'fs';
import bcrypt from 'bcryptjs';
import { db, query, withTransaction } from '../_lib/db.js';
import { getBalanceMinor, postEntry } from '../_lib/ledger.js';
import { getAccountMembers } from '../_lib/access.js';
import { getLoansForUser } from '../_lib/loans.js';
import { getLoansForUser as getMemberLoansForUser, migrateLegacyLoans } from '../_lib/loanAgreements.js';
import { createDevice } from '../_lib/moneyLink.js';
import { authorizeAdmin, whoami, withAudit, handleStaff, handleOverview, handleMember, handleAuditLog } from '../_lib/adminConsole.js';
import { handleAdvisorEntry, handleRates } from '../_lib/advisorEntry.js';

async function resolveUserId(username) {
  if (!username) return null;
  const { rows } = await query('SELECT id FROM users WHERE username = $1', [username.trim().toLowerCase()]);
  return rows[0]?.id ?? null;
}

async function resolveAccountId(ownerUsername, accountName) {
  if (ownerUsername) {
    const { rows } = await query(
      `SELECT a.id FROM accounts a JOIN users u ON u.id = a.user_id
       WHERE a.name = $1 AND a.is_group = false AND u.username = $2 AND a.closed_at IS NULL`,
      [accountName, ownerUsername.trim().toLowerCase()],
    );
    return rows[0]?.id ?? null;
  }
  // No owner given -> must be a group goal, and the name must be unambiguous.
  const { rows } = await query('SELECT id FROM accounts WHERE name = $1 AND is_group = true AND closed_at IS NULL', [accountName]);
  return rows.length === 1 ? rows[0].id : null;
}

/** Minimal RFC4180 CSV parser — handles quoted fields with embedded commas/quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function handleMigrate(req, res) {
  const schemaPath = new URL('../../db/schema.sql', import.meta.url);
  const schema = readFileSync(schemaPath, 'utf-8');
  await db().query(schema);
  return res.status(200).json({ ok: true, message: 'Schema applied.' });
}

/** Shared by POST/PATCH: both fields are optional, but must be well-formed when given. */
function validateStartAndInvested(startDate, investedMinor) {
  if (startDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return 'startDate must be YYYY-MM-DD';
  if (investedMinor != null && !(Number.isFinite(Number(investedMinor)) && Number(investedMinor) >= 0)) {
    return 'investedMinor must be a non-negative number';
  }
  return null;
}

/**
 * Sets a holding's sector when the caller sent one. A separate statement on
 * purpose: creating or editing a holding without a sector never touches the
 * sector column, so it keeps working on a database that doesn't have it yet.
 */
async function withSector(holding, sector) {
  if (typeof sector !== 'string') return holding;
  const { rows } = await query('UPDATE external_holdings SET sector = $2, updated_at = now() WHERE id = $1 RETURNING *', [holding.id, sector.trim() || null]);
  return rows[0];
}

async function handleExternalHoldings(req, res) {
  if (req.method === 'GET') {
    const { username } = req.query;
    if (!username) return res.status(400).json({ error: 'username query param is required' });
    const userId = await resolveUserId(username);
    if (!userId) return res.status(404).json({ error: 'No such user' });
    const { rows } = await query('SELECT * FROM external_holdings WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    const holdings = await Promise.all(
      rows.map(async (h) => {
        if (h.managed_by !== 'nomad') return h;
        const { rows: history } = await query(
          'SELECT value_minor, snapshot_date FROM investment_snapshots WHERE holding_id = $1 ORDER BY snapshot_date ASC',
          [h.id],
        );
        return { ...h, history };
      }),
    );
    return res.status(200).json({ holdings });
  }

  if (req.method === 'POST') {
    const { username, providerName, productType, balanceMinor, interestRateBps, termMonths, maturityDate, notes, managedBy, status, investmentCurrency, startDate, investedMinor, sector } = req.body ?? {};
    if (typeof username !== 'string' || typeof providerName !== 'string' || !providerName.trim()) {
      return res.status(400).json({ error: 'username and providerName are required' });
    }
    if (!['savings', 'fixed_deposit', 'investment', 'other'].includes(productType)) {
      return res.status(400).json({ error: 'productType must be savings, fixed_deposit, investment, or other' });
    }
    if (managedBy && !['nomad', 'external'].includes(managedBy)) {
      return res.status(400).json({ error: 'managedBy must be nomad or external' });
    }
    if (status && !['active', 'invited'].includes(status)) {
      return res.status(400).json({ error: 'status must be active or invited' });
    }
    const invalid = validateStartAndInvested(startDate, investedMinor);
    if (invalid) return res.status(400).json({ error: invalid });
    const userId = await resolveUserId(username);
    if (!userId) return res.status(404).json({ error: 'No such user' });

    const { rows } = await query(
      `INSERT INTO external_holdings (user_id, provider_name, product_type, balance_minor, interest_rate_bps, term_months, maturity_date, notes, managed_by, status, investment_currency, start_date, invested_minor)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,'external'),COALESCE($10,'active'),$11,$12,$13) RETURNING *`,
      [userId, providerName.trim(), productType, balanceMinor ?? null, interestRateBps ?? null, termMonths ?? null, maturityDate ?? null, notes ?? null, managedBy ?? null, status ?? null, investmentCurrency ?? null, startDate ?? null, investedMinor ?? null],
    );
    return res.status(200).json({ ok: true, holding: await withSector(rows[0], sector) });
  }

  if (req.method === 'PATCH') {
    const { id, providerName, productType, balanceMinor, interestRateBps, termMonths, maturityDate, notes, managedBy, status, investmentCurrency, snapshotDate, snapshotValueMinor, startDate, investedMinor, sector } = req.body ?? {};
    if (typeof id !== 'string') return res.status(400).json({ error: 'id is required' });
    const invalid = validateStartAndInvested(startDate, investedMinor);
    if (invalid) return res.status(400).json({ error: invalid });

    if (snapshotDate != null || snapshotValueMinor != null) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshotDate ?? '')) return res.status(400).json({ error: 'snapshotDate must be YYYY-MM-DD' });
      const amount = Number(snapshotValueMinor);
      if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: 'snapshotValueMinor must be a non-negative number' });
      const { rows: holdingRows } = await query('SELECT managed_by FROM external_holdings WHERE id = $1', [id]);
      if (!holdingRows[0]) return res.status(404).json({ error: 'No such holding' });
      if (holdingRows[0].managed_by !== 'nomad') return res.status(400).json({ error: 'Snapshots are only for managedBy: nomad holdings' });
      await query(
        `INSERT INTO investment_snapshots (holding_id, value_minor, snapshot_date) VALUES ($1,$2,$3)
         ON CONFLICT (holding_id, snapshot_date) DO UPDATE SET value_minor = EXCLUDED.value_minor`,
        [id, Math.round(amount), snapshotDate],
      );
    }

    const { rows } = await query(
      `UPDATE external_holdings SET
         provider_name = COALESCE($2, provider_name),
         product_type = COALESCE($3, product_type),
         balance_minor = COALESCE($4, balance_minor),
         interest_rate_bps = COALESCE($5, interest_rate_bps),
         term_months = COALESCE($6, term_months),
         maturity_date = COALESCE($7, maturity_date),
         notes = COALESCE($8, notes),
         managed_by = COALESCE($9, managed_by),
         status = COALESCE($10, status),
         investment_currency = COALESCE($11, investment_currency),
         start_date = COALESCE($12, start_date),
         invested_minor = COALESCE($13, invested_minor),
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, providerName ?? null, productType ?? null, balanceMinor ?? null, interestRateBps ?? null, termMonths ?? null, maturityDate ?? null, notes ?? null, managedBy ?? null, status ?? null, investmentCurrency ?? null, startDate ?? null, investedMinor ?? null],
    );
    if (!rows[0]) return res.status(404).json({ error: 'No such holding' });
    return res.status(200).json({ ok: true, holding: await withSector(rows[0], sector) });
  }

  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'id query param is required' });
    const { rowCount } = await query('DELETE FROM external_holdings WHERE id = $1', [id]);
    if (rowCount === 0) return res.status(404).json({ error: 'No such holding' });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

async function handleUserProfile(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const { username, dateOfBirth, gender, occupation, nationalId, address, nextOfKinName, nextOfKinPhone } = req.body ?? {};
  if (typeof username !== 'string') return res.status(400).json({ error: 'username is required' });

  const { rows } = await query(
    `UPDATE users SET
       date_of_birth = COALESCE($2, date_of_birth),
       gender = COALESCE($3, gender),
       occupation = COALESCE($4, occupation),
       national_id = COALESCE($5, national_id),
       address = COALESCE($6, address),
       next_of_kin_name = COALESCE($7, next_of_kin_name),
       next_of_kin_phone = COALESCE($8, next_of_kin_phone)
     WHERE username = $1
     RETURNING id, username, date_of_birth, gender, occupation, national_id, address, next_of_kin_name, next_of_kin_phone`,
    [username.trim().toLowerCase(), dateOfBirth ?? null, gender ?? null, occupation ?? null, nationalId ?? null, address ?? null, nextOfKinName ?? null, nextOfKinPhone ?? null],
  );
  if (!rows[0]) return res.status(404).json({ error: 'No such user' });
  return res.status(200).json({ ok: true, user: rows[0] });
}

/** Read-only: a user's own (non-group) accounts with derived balances — for verifying real balances before a correction, same derivation as api/accounts.js. */
async function handleAccounts(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const { username } = req.query;
  if (!username) return res.status(400).json({ error: 'username query param is required' });
  const userId = await resolveUserId(username);
  if (!userId) return res.status(404).json({ error: 'No such user' });

  const { rows } = await query(
    `SELECT a.id, a.kind, a.name, a.is_group, a.closed_at,
            COALESCE(SUM(l.amount_minor), 0)::bigint AS balance_minor
     FROM accounts a
     LEFT JOIN ledger_entries l ON l.account_id = a.id
     WHERE (a.is_group = false AND a.user_id = $1)
        OR (a.is_group = true AND EXISTS (SELECT 1 FROM account_members m WHERE m.account_id = a.id AND m.user_id = $1))
     GROUP BY a.id
     ORDER BY a.is_group ASC, a.kind DESC, a.created_at ASC`,
    [userId],
  );
  const accounts = await Promise.all(
    rows.map(async (r) => {
      const base = { id: r.id, kind: r.kind, name: r.name, isGroup: r.is_group, closedAt: r.closed_at, balanceMinor: r.balance_minor.toString() };
      if (!r.is_group) return base;
      return { ...base, members: await getAccountMembers(r.id) };
    }),
  );
  return res.status(200).json({ accounts });
}

/** Renames one of a user's own (non-group) accounts. Group accounts are out of scope — renaming a shared fund is a member decision, not an admin one. */
async function handleUpdateAccount(req, res) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' });
  const { id, name, targetMinor, targetDate, closed } = req.body ?? {};
  if (typeof id !== 'string') return res.status(400).json({ error: 'id is required' });

  // Closing removes an empty account from the member's app (it stays in the
  // database with its history; reopening brings it back). Only an individual
  // account with nothing in it can be closed, so no money is ever hidden.
  if (typeof closed === 'boolean') {
    if (name != null || targetMinor != null || targetDate != null) {
      return res.status(400).json({ error: 'Close or reopen an account on its own, without other changes' });
    }
    const { rows: found } = await query('SELECT id, kind, name, is_group, closed_at FROM accounts WHERE id = $1', [id]);
    const account = found[0];
    if (!account || account.is_group) return res.status(404).json({ error: 'No such individual account' });
    if (closed) {
      const balance = await getBalanceMinor(id);
      if (balance !== 0n) return res.status(400).json({ error: `This account still holds UGX ${Number(balance / 100n).toLocaleString('en-US')} — it can only be closed when empty` });
    }
    const { rows } = await query(
      `UPDATE accounts SET closed_at = ${closed ? 'COALESCE(closed_at, now())' : 'NULL'} WHERE id = $1 RETURNING id, kind, name, closed_at`,
      [id],
    );
    return res.status(200).json({ ok: true, account: { id: rows[0].id, kind: rows[0].kind, name: rows[0].name, closedAt: rows[0].closed_at } });
  }

  if (name == null && targetMinor == null && targetDate == null) {
    return res.status(400).json({ error: 'Provide at least one of name, targetMinor, targetDate, or closed' });
  }
  if (name != null && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'name must be a non-empty string' });
  }
  if (targetDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return res.status(400).json({ error: 'targetDate must be YYYY-MM-DD' });
  }
  const { rows } = await query(
    `UPDATE accounts SET
       name = COALESCE($2, name),
       target_minor = COALESCE($3, target_minor),
       target_date = COALESCE($4, target_date)
     WHERE id = $1 AND is_group = false
     RETURNING id, kind, name, target_minor, target_date`,
    [id, name?.trim() ?? null, targetMinor ?? null, targetDate ?? null],
  );
  if (!rows[0]) return res.status(404).json({ error: 'No such individual account' });
  return res.status(200).json({ ok: true, account: rows[0] });
}

/** Onboards one real pilot user. See top-of-file comment for what it does and doesn't seed. */
async function handleCreateUser(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { username, password, pin, name, surname, phoneMasked, email, liquidAccountName } = req.body ?? {};
  for (const [field, value] of Object.entries({ username, password, pin, name, surname, phoneMasked, email })) {
    if (typeof value !== 'string' || !value.trim()) return res.status(400).json({ error: `${field} is required` });
  }

  const normalizedUsername = username.trim().toLowerCase();
  const existing = await resolveUserId(normalizedUsername);
  if (existing) return res.status(409).json({ error: `Username "${normalizedUsername}" already exists` });

  const passwordHash = await bcrypt.hash(password, 10);
  const pinHash = await bcrypt.hash(pin, 10);

  const user = await withTransaction(async (client) => {
    const { rows: [u] } = await client.query(
      `INSERT INTO users (username, password_hash, pin_hash, name, surname, phone_masked, email, member_since_year)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, username`,
      [normalizedUsername, passwordHash, pinHash, name.trim(), surname.trim(), phoneMasked.trim(), email.trim(), new Date().getFullYear()],
    );
    await client.query('INSERT INTO kyc_status (user_id) VALUES ($1)', [u.id]);
    await client.query('INSERT INTO user_settings (user_id) VALUES ($1)', [u.id]);
    await client.query(`INSERT INTO accounts (user_id, kind, name) VALUES ($1,'liquid',$2)`, [u.id, (liquidAccountName || 'Liquid').trim()]);
    return u;
  });
  return res.status(200).json({ ok: true, user: { id: user.id, username: user.username } });
}

/** Removes a user and everything that cascades from it. See top-of-file comment for the group-fund safety check. */
async function handleDeleteUser(req, res) {
  if (req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' });
  const { username, force } = req.query;
  if (!username) return res.status(400).json({ error: 'username query param is required' });
  const userId = await resolveUserId(username);
  if (!userId) return res.status(404).json({ error: 'No such user' });

  const { rows: groupEntries } = await query(
    `SELECT DISTINCT a.id, a.name, COALESCE(SUM(l.amount_minor) FILTER (WHERE l.user_id = $1), 0)::bigint AS their_contribution_minor
     FROM ledger_entries l
     JOIN accounts a ON a.id = l.account_id
     WHERE l.user_id = $1 AND a.is_group = true
     GROUP BY a.id, a.name`,
    [userId],
  );
  if (groupEntries.length > 0 && force !== 'true') {
    return res.status(409).json({
      error: 'This user has contributed to group account(s). Deleting them would delete those ledger entries too, shrinking the shared balance. Pass force=true to proceed anyway.',
      groupAccounts: groupEntries.map((g) => ({ id: g.id, name: g.name, theirContributionMinor: g.their_contribution_minor.toString() })),
    });
  }

  await query('DELETE FROM users WHERE id = $1', [userId]);
  return res.status(200).json({ ok: true });
}

const PIN_PATTERN = /^\d{4}$/;
const MIN_PASSWORD_LENGTH = 10;

async function handleResetCredentials(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { username, password, pin } = req.body ?? {};
  if (typeof username !== 'string' || !username.trim()) return res.status(400).json({ error: 'username is required' });
  if (password == null && pin == null) return res.status(400).json({ error: 'pass a new password, a new pin, or both' });
  if (password != null && (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH)) {
    return res.status(400).json({ error: `password must be at least ${MIN_PASSWORD_LENGTH} characters` });
  }
  if (pin != null && (typeof pin !== 'string' || !PIN_PATTERN.test(pin))) {
    return res.status(400).json({ error: 'pin must be exactly 4 digits' });
  }

  const userId = await resolveUserId(username);
  if (!userId) return res.status(404).json({ error: 'No such user' });

  const passwordHash = password != null ? await bcrypt.hash(password, 10) : null;
  const pinHash = pin != null ? await bcrypt.hash(pin, 10) : null;

  const sessionsRevoked = await withTransaction(async (client) => {
    await client.query(
      'UPDATE users SET password_hash = COALESCE($1, password_hash), pin_hash = COALESCE($2, pin_hash) WHERE id = $3',
      [passwordHash, pinHash, userId],
    );
    // Old credentials may be known to someone else, so a device that signed
    // in with them must not stay signed in — every session ends here.
    const { rowCount } = await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
    return rowCount;
  });
  return res.status(200).json({ ok: true, username: username.trim().toLowerCase(), passwordReset: password != null, pinReset: pin != null, sessionsRevoked });
}

const LOAN_DIRECTIONS = ['lent', 'borrowed'];
const LOAN_STATUSES = ['active', 'repaid', 'overdue', 'written_off'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Shared by POST/PATCH: every field is optional here, but must be well-formed when given. */
function validateLoanFields({ direction, counterparty, principalMinor, startDate, dueDate, status }) {
  if (direction != null && !LOAN_DIRECTIONS.includes(direction)) return 'direction must be lent or borrowed';
  if (counterparty != null && (typeof counterparty !== 'string' || !counterparty.trim())) return 'counterparty must be a non-empty name';
  if (principalMinor != null && !(Number.isSafeInteger(Number(principalMinor)) && Number(principalMinor) > 0)) {
    return 'principalMinor must be a positive whole number';
  }
  if (startDate != null && !DATE_PATTERN.test(startDate)) return 'startDate must be YYYY-MM-DD';
  if (dueDate != null && !DATE_PATTERN.test(dueDate)) return 'dueDate must be YYYY-MM-DD';
  if (status != null && !LOAN_STATUSES.includes(status)) return 'status must be active, repaid, overdue, or written_off';
  return null;
}

async function handleLoans(req, res) {
  if (req.method === 'GET') {
    const userId = await resolveUserId(req.query.username);
    if (!userId) return res.status(404).json({ error: 'No such user' });
    return res.status(200).json(await getLoansForUser(userId));
  }

  if (req.method === 'POST') {
    const { username, loanRef, direction, counterparty, principalMinor, terms, startDate, dueDate, status, notes } = req.body ?? {};
    if (typeof loanRef !== 'string' || !loanRef.trim()) return res.status(400).json({ error: 'loanRef is required (the Loan ID from the sheet)' });
    if (direction == null || counterparty == null || principalMinor == null) {
      return res.status(400).json({ error: 'direction, counterparty and principalMinor are required' });
    }
    const invalid = validateLoanFields({ direction, counterparty, principalMinor, startDate, dueDate, status });
    if (invalid) return res.status(400).json({ error: invalid });
    const userId = await resolveUserId(username);
    if (!userId) return res.status(404).json({ error: 'No such user' });

    const { rows } = await query(
      `INSERT INTO loans (user_id, loan_ref, direction, counterparty, principal_minor, terms, start_date, due_date, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,'active'),$10)
       ON CONFLICT (user_id, loan_ref) DO NOTHING RETURNING *`,
      [userId, loanRef.trim(), direction, counterparty.trim(), String(principalMinor), terms ?? null, startDate ?? null, dueDate ?? null, status ?? null, notes ?? null],
    );
    if (!rows[0]) return res.status(409).json({ error: `Loan ${loanRef.trim()} already exists for ${username}` });
    return res.status(200).json({ ok: true, loan: rows[0] });
  }

  if (req.method === 'PATCH') {
    const { id, direction, counterparty, principalMinor, terms, startDate, dueDate, status, notes } = req.body ?? {};
    if (typeof id !== 'string') return res.status(400).json({ error: 'id is required' });
    const invalid = validateLoanFields({ direction, counterparty, principalMinor, startDate, dueDate, status });
    if (invalid) return res.status(400).json({ error: invalid });
    const { rows } = await query(
      `UPDATE loans SET
         direction = COALESCE($2, direction),
         counterparty = COALESCE($3, counterparty),
         principal_minor = COALESCE($4, principal_minor),
         terms = COALESCE($5, terms),
         start_date = COALESCE($6, start_date),
         due_date = COALESCE($7, due_date),
         status = COALESCE($8, status),
         notes = COALESCE($9, notes),
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, direction ?? null, counterparty?.trim() ?? null, principalMinor != null ? String(principalMinor) : null, terms ?? null, startDate ?? null, dueDate ?? null, status ?? null, notes ?? null],
    );
    if (!rows[0]) return res.status(404).json({ error: 'No such loan' });
    return res.status(200).json({ ok: true, loan: rows[0] });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

/** Append-only: a correction is a negative repayment, never an edit. */
async function handleLoanRepayments(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { loanId, amountMinor, paidOn, memo, idempotencyKey } = req.body ?? {};
  if (typeof loanId !== 'string') return res.status(400).json({ error: 'loanId is required' });
  if (!(Number.isSafeInteger(Number(amountMinor)) && Number(amountMinor) !== 0)) {
    return res.status(400).json({ error: 'amountMinor must be a non-zero whole number (negative to correct a mistake)' });
  }
  if (!DATE_PATTERN.test(paidOn ?? '')) return res.status(400).json({ error: 'paidOn must be YYYY-MM-DD' });

  const { rows: loanRows } = await query('SELECT id FROM loans WHERE id = $1', [loanId]);
  if (!loanRows[0]) return res.status(404).json({ error: 'No such loan' });

  if (idempotencyKey) {
    const { rows: existing } = await query('SELECT * FROM loan_repayments WHERE idempotency_key = $1', [idempotencyKey]);
    if (existing[0]) return res.status(200).json({ ok: true, skipped: true, repayment: existing[0] });
  }
  const { rows } = await query(
    `INSERT INTO loan_repayments (loan_id, amount_minor, paid_on, memo, idempotency_key)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [loanId, String(amountMinor), paidOn, memo ?? null, idempotencyKey ?? null],
  );
  return res.status(200).json({ ok: true, repayment: rows[0] });
}

/** Read-only: login activity per user, derived from sessions (one row per password login, never purged). */
async function handleLoginStats(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { rows } = await query(
    `SELECT u.username,
            COUNT(s.id) AS login_count,
            MIN(s.created_at) AS first_login,
            MAX(s.created_at) AS last_login,
            COUNT(s.pin_verified_at) AS full_sessions
     FROM users u
     LEFT JOIN sessions s ON s.user_id = u.id
     GROUP BY u.id, u.username
     ORDER BY last_login DESC NULLS LAST`,
  );
  const totalUsers = rows.length;
  const usersWithLogin = rows.filter((r) => Number(r.login_count) > 0).length;

  return res.status(200).json({
    totalUsers,
    usersWithLogin,
    usersNeverLoggedIn: totalUsers - usersWithLogin,
    users: rows.map((r) => ({
      username: r.username,
      loginCount: Number(r.login_count),
      fullSessions: Number(r.full_sessions),
      firstLogin: r.first_login,
      lastLogin: r.last_login,
    })),
  });
}

/**
 * Validates and posts one transaction-log row. Returns { posted: true },
 * { skipped: true } (already synced under this idempotencyKey), or
 * { error }. Shared by the CSV-fetch path (sync-sheet) and the
 * direct-submission path (post-entries).
 */
async function processRow({ idempotencyKey, date, owner, accountName, contributor, type, amountStr, memo }) {
  const kind = (type || '').trim().toLowerCase();
  if (!['deposit', 'withdrawal'].includes(kind)) {
    return { error: `Type must be "deposit" or "withdrawal", got "${type}"` };
  }
  const amount = Number((amountStr ?? '').toString().replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: `Invalid amount "${amountStr}"` };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test((date || '').trim())) {
    return { error: `Date must be YYYY-MM-DD, got "${date}"` };
  }

  const { rows: existing } = await query('SELECT id FROM ledger_entries WHERE idempotency_key = $1', [idempotencyKey]);
  if (existing[0]) return { skipped: true };

  const accountId = await resolveAccountId(owner?.trim(), accountName?.trim());
  if (!accountId) return { error: `Could not resolve account "${accountName}" (owner "${owner || '(group)'}")` };

  const userId = await resolveUserId(contributor?.trim());
  if (!userId) return { error: `Unknown contributor username "${contributor}"` };

  const amountMinor = BigInt(Math.round(amount * 100)) * (kind === 'withdrawal' ? -1n : 1n);
  await postEntry({
    accountId,
    userId,
    amountMinor,
    kind: kind === 'withdrawal' ? 'withdrawal' : 'topup',
    memo: memo?.trim() || (kind === 'withdrawal' ? 'Withdrawal' : 'Deposit'),
    idempotencyKey,
    createdAt: date.trim(),
  });
  return { posted: true };
}

async function handleSyncSheet(req, res) {
  const csvUrl = process.env.SHEET_CSV_URL;
  if (!csvUrl) return res.status(500).json({ error: 'SHEET_CSV_URL is not set' });

  const csvRes = await fetch(csvUrl);
  if (!csvRes.ok) return res.status(502).json({ error: `Could not fetch sheet (HTTP ${csvRes.status})` });
  const text = await csvRes.text();

  const [, ...dataRows] = parseCsv(text); // first row is the header
  const results = { posted: 0, skipped: 0, errors: [] };

  for (let i = 0; i < dataRows.length; i++) {
    const rowNum = i + 1; // stable as long as rows are only ever appended, never inserted/reordered
    const [date, owner, accountName, contributor, type, amountStr, memo] = dataRows[i];
    if (!date?.trim() && !accountName?.trim()) continue; // blank trailing row

    const result = await processRow({ idempotencyKey: `sheet-row-${rowNum}`, date, owner, accountName, contributor, type, amountStr, memo });
    if (result.error) results.errors.push({ row: rowNum, error: result.error });
    else if (result.skipped) results.skipped++;
    else results.posted++;
  }

  return res.status(200).json({ ok: true, ...results });
}

// A blank sheet cell means "no value", not zero — Number('') is 0, which
// would silently write a zero balance/rate/cost for anything left empty.
function parsePercentToBps(str) {
  const text = (str || '').toString().replace('%', '').trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function parseMoney(str) {
  const text = (str || '').toString().replace(/,/g, '').trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/**
 * Each pilot user keeps their own Google Sheet with an "Investments" tab
 * (the INVESTMENT MANAGER table). Since it's one sheet per person rather
 * than a shared ledger, INVESTMENT_SHEETS maps username -> that user's
 * published-to-web CSV URL for just that tab, and this syncs all of them.
 */
async function syncInvestmentsForUser(username, csvUrl, results) {
  const userId = await resolveUserId(username);
  if (!userId) {
    results.errors.push({ username, error: 'Unknown username' });
    return;
  }

  const csvRes = await fetch(csvUrl);
  if (!csvRes.ok) {
    results.errors.push({ username, error: `Could not fetch sheet (HTTP ${csvRes.status})` });
    return;
  }
  const rows = parseCsv(await csvRes.text());
  const headerIdx = rows.findIndex((r) => r.some((c) => (c || '').trim().toLowerCase() === 'investment vehicle'));
  if (headerIdx === -1) {
    results.errors.push({ username, error: 'Could not find the "Investment Vehicle" header row' });
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  // Optional column, found by its header rather than its position so it
  // can sit anywhere to the right of the fixed columns read below. A sheet
  // without it leaves each holding's sector untouched.
  const sectorIdx = rows[headerIdx].findIndex((c) => (c || '').trim().toLowerCase() === 'sector');

  for (const row of rows.slice(headerIdx + 1)) {
    const [startDate, vehicle, investmentCurrency, , , netInvestedStr, tRateStr, , estWorthStr, tcdStr, key] = row;
    if (!vehicle?.trim()) continue; // blank trailing row

    const providerName = vehicle.trim();
    const currency = investmentCurrency?.trim() ? investmentCurrency.trim().toUpperCase() : null;
    const estWorth = parseMoney(estWorthStr);
    const netInvested = parseMoney(netInvestedStr);
    const interestRateBps = parsePercentToBps(tRateStr);
    const tcd = parseMoney(tcdStr);
    const managedBy = /nomad/i.test(key || '') ? 'nomad' : 'external';

    if (estWorth == null) {
      results.errors.push({ username, vehicle: providerName, error: `Invalid Est. Worth "${estWorthStr}"` });
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test((startDate || '').trim())) {
      results.errors.push({ username, vehicle: providerName, error: `Invalid Investment Start Date "${startDate}"` });
      continue;
    }

    const notes = tcd != null
      ? `Total cost to date: UGX ${tcd.toLocaleString('en-US')} (processing/bank fees, tracked separately — not deducted from position value).`
      : null;

    const { rows: existing } = await query(
      'SELECT id FROM external_holdings WHERE user_id = $1 AND provider_name = $2',
      [userId, providerName],
    );

    let holdingId;
    if (existing[0]) {
      holdingId = existing[0].id;
      await query(
        `UPDATE external_holdings SET interest_rate_bps = $2, notes = COALESCE($3, notes), managed_by = $4, investment_currency = COALESCE($5, investment_currency),
           start_date = $6, invested_minor = COALESCE($7, invested_minor), updated_at = now() WHERE id = $1`,
        [holdingId, interestRateBps, notes, managedBy, currency, startDate.trim(), netInvested != null ? Math.round(netInvested * 100) : null],
      );
    } else {
      const { rows: created } = await query(
        `INSERT INTO external_holdings (user_id, provider_name, product_type, managed_by, status, interest_rate_bps, notes, investment_currency, start_date, invested_minor)
         VALUES ($1,$2,'investment',$3,'active',$4,$5,$6,$7,$8) RETURNING id`,
        [userId, providerName, managedBy, interestRateBps, notes, currency, startDate.trim(), netInvested != null ? Math.round(netInvested * 100) : null],
      );
      holdingId = created[0].id;
      if (netInvested != null) {
        await query(
          `INSERT INTO investment_snapshots (holding_id, value_minor, snapshot_date) VALUES ($1,$2,$3)
           ON CONFLICT (holding_id, snapshot_date) DO UPDATE SET value_minor = EXCLUDED.value_minor`,
          [holdingId, Math.round(netInvested * 100), startDate.trim()],
        );
      }
    }

    await query(
      `INSERT INTO investment_snapshots (holding_id, value_minor, snapshot_date) VALUES ($1,$2,$3)
       ON CONFLICT (holding_id, snapshot_date) DO UPDATE SET value_minor = EXCLUDED.value_minor`,
      [holdingId, Math.round(estWorth * 100), today],
    );
    // A Nomad-managed holding's value is derived from its snapshots, but an
    // external one has no history to derive from — the app reads its plain
    // balance_minor. Without this the card shows no value and the holding
    // can't count toward the member's position.
    if (managedBy === 'external') {
      await query('UPDATE external_holdings SET balance_minor = $2, updated_at = now() WHERE id = $1', [holdingId, Math.round(estWorth * 100)]);
    }
    // The sheet is the source of truth for sector too: a blank cell clears
    // it. Kept as its own statement so a database that hasn't had the
    // sector column added yet reports that, without losing the row's sync.
    if (sectorIdx !== -1) {
      try {
        await query('UPDATE external_holdings SET sector = $2 WHERE id = $1', [holdingId, row[sectorIdx]?.trim() || null]);
      } catch (err) {
        results.errors.push({ username, vehicle: providerName, error: `Could not save sector: ${err.message}` });
      }
    }
    results.synced++;
  }
}

async function handleSyncInvestments(req, res) {
  let sheetMap;
  try {
    sheetMap = JSON.parse(process.env.INVESTMENT_SHEETS || '{}');
  } catch {
    return res.status(500).json({ error: 'INVESTMENT_SHEETS env var is not valid JSON' });
  }
  const usernames = Object.keys(sheetMap);
  if (usernames.length === 0) return res.status(500).json({ error: 'INVESTMENT_SHEETS is not set (or empty)' });

  const results = { synced: 0, errors: [] };
  for (const username of usernames) {
    await syncInvestmentsForUser(username, sheetMap[username], results);
  }
  return res.status(200).json({ ok: true, ...results });
}

async function handlePostEntries(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { entries } = req.body ?? {};
  if (!Array.isArray(entries) || entries.length === 0) {
    return res.status(400).json({
      error: 'entries must be a non-empty array of { idempotencyKey, date, owner, accountName, contributor, type, amountStr, memo }',
    });
  }

  const results = { posted: 0, skipped: 0, errors: [] };
  for (const e of entries) {
    if (typeof e?.idempotencyKey !== 'string' || !e.idempotencyKey) {
      results.errors.push({ idempotencyKey: e?.idempotencyKey ?? null, error: 'idempotencyKey is required for each entry' });
      continue;
    }
    const result = await processRow(e);
    if (result.error) results.errors.push({ idempotencyKey: e.idempotencyKey, error: result.error });
    else if (result.skipped) results.skipped++;
    else results.posted++;
  }

  return res.status(200).json({ ok: true, ...results });
}

const EXPENSE_CATEGORIES = ['household', 'rent', 'school_fees', 'medical', 'transport', 'other'];
const FREQUENCIES = ['monthly', 'termly', 'yearly'];
const ARCHETYPES = ['tracker', 'herder', 'caravaneer', 'kin_keeper', 'granary_keeper', 'rain_reader', 'elder'];

/** Shared by expense and income rows. Returns an error string, or null when the row is well-formed. */
function validateFinanceRow({ amountMinor, frequency, effectiveFrom }) {
  if (!Number.isInteger(Number(amountMinor)) || Number(amountMinor) < 0) return 'amountMinor must be a whole number of minor units, 0 or more';
  if (!FREQUENCIES.includes(frequency)) return `frequency must be one of ${FREQUENCIES.join(', ')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom ?? '')) return 'effectiveFrom must be YYYY-MM-DD';
  return null;
}

/**
 * resource=member-finances: what Nomad records about a member's day-to-day
 * costs, declared income and stage — the inputs to their journey screens.
 * GET ?username= returns every row on record (history included).
 * POST { username, expenses?: [{category, amountMinor, frequency, effectiveFrom}],
 *        income?: [{label, kind, amountMinor, frequency, effectiveFrom}],
 *        stage?: <archetype> | null, note? }
 * appends rows; nothing is ever edited. To change a figure post a new row
 * (the latest effectiveFrom wins); amountMinor 0 retires it. `stage`
 * overrides the derived stage; null lifts the override. All rows in one
 * call are written together or not at all.
 */
async function handleMemberFinances(req, res) {
  const username = req.method === 'GET' ? req.query.username : req.body?.username;
  if (typeof username !== 'string' || !username.trim()) return res.status(400).json({ error: 'username is required' });
  const userId = await resolveUserId(username.trim().toLowerCase());
  if (!userId) return res.status(404).json({ error: 'No such user' });

  if (req.method === 'GET') {
    const [expenses, income, placements] = await Promise.all([
      query('SELECT category, amount_minor, frequency, effective_from, created_at FROM member_expenses WHERE user_id = $1 ORDER BY category, effective_from DESC, created_at DESC', [userId]),
      query('SELECT label, kind, amount_minor, frequency, effective_from, created_at FROM member_income WHERE user_id = $1 ORDER BY label, effective_from DESC, created_at DESC', [userId]),
      query('SELECT archetype, note, created_at FROM archetype_placements WHERE user_id = $1 ORDER BY created_at DESC', [userId]),
    ]);
    return res.status(200).json({ expenses: expenses.rows, income: income.rows, placements: placements.rows });
  }

  if (req.method === 'POST') {
    const { expenses = [], income = [], note } = req.body;
    const hasStage = Object.prototype.hasOwnProperty.call(req.body, 'stage');
    const { stage } = req.body;
    if (!Array.isArray(expenses) || !Array.isArray(income)) return res.status(400).json({ error: 'expenses and income must be arrays' });
    if (expenses.length === 0 && income.length === 0 && !hasStage) return res.status(400).json({ error: 'Nothing to record: send expenses, income or stage' });

    for (const [i, e] of expenses.entries()) {
      if (!EXPENSE_CATEGORIES.includes(e?.category)) return res.status(400).json({ error: `expenses[${i}]: category must be one of ${EXPENSE_CATEGORIES.join(', ')}` });
      const invalid = validateFinanceRow(e);
      if (invalid) return res.status(400).json({ error: `expenses[${i}]: ${invalid}` });
    }
    for (const [i, inc] of income.entries()) {
      if (typeof inc?.label !== 'string' || !inc.label.trim()) return res.status(400).json({ error: `income[${i}]: label is required` });
      if (!['active', 'passive'].includes(inc.kind)) return res.status(400).json({ error: `income[${i}]: kind must be active or passive` });
      const invalid = validateFinanceRow(inc);
      if (invalid) return res.status(400).json({ error: `income[${i}]: ${invalid}` });
    }
    if (hasStage && stage !== null && !ARCHETYPES.includes(stage)) return res.status(400).json({ error: `stage must be null or one of ${ARCHETYPES.join(', ')}` });

    await withTransaction(async (client) => {
      for (const e of expenses) {
        await client.query('INSERT INTO member_expenses (user_id, category, amount_minor, frequency, effective_from) VALUES ($1,$2,$3,$4,$5)', [userId, e.category, Number(e.amountMinor), e.frequency, e.effectiveFrom]);
      }
      for (const inc of income) {
        await client.query('INSERT INTO member_income (user_id, kind, label, amount_minor, frequency, effective_from) VALUES ($1,$2,$3,$4,$5,$6)', [userId, inc.kind, inc.label.trim(), Number(inc.amountMinor), inc.frequency, inc.effectiveFrom]);
      }
      if (hasStage) {
        await client.query('INSERT INTO archetype_placements (user_id, archetype, note) VALUES ($1,$2,$3)', [userId, stage, typeof note === 'string' ? note : null]);
      }
    });
    return res.status(200).json({ ok: true, recorded: { expenses: expenses.length, income: income.length, stage: hasStage } });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

async function handleLoanAgreements(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const { username } = req.query;
  if (typeof username !== 'string' || !username) return res.status(400).json({ error: 'username is required' });
  const { rows } = await query('SELECT id FROM users WHERE username = $1', [username.trim().toLowerCase()]);
  if (!rows[0]) return res.status(404).json({ error: `Unknown username: ${username}` });
  return res.status(200).json(await getMemberLoansForUser(rows[0].id));
}

async function handleMigrateLegacyLoans(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  return res.status(200).json({ ok: true, ...(await migrateLegacyLoans()) });
}

/**
 * resource=money-device: links a member's Nomad Money phone app.
 * GET ?username= lists their linked phones (never the tokens).
 * POST { username, label? } creates a device token and returns it ONCE — only a
 *   hash is kept. Use scripts/link-money-device.sh so the token never passes
 *   through GitHub or a chat.
 * DELETE { id } revokes a phone.
 */
async function handleMoneyDevice(req, res) {
  if (req.method === 'GET') {
    const userId = await resolveUserId(req.query.username);
    if (!userId) return res.status(404).json({ error: 'No such user' });
    const { rows } = await query('SELECT id, label, created_at, last_seen_at, revoked_at FROM money_devices WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    return res.status(200).json({ devices: rows });
  }
  if (req.method === 'POST') {
    const { username, label } = req.body ?? {};
    const userId = await resolveUserId(username);
    if (!userId) return res.status(404).json({ error: 'No such user' });
    const device = await createDevice(userId, typeof label === 'string' ? label.trim().slice(0, 60) : null);
    return res.status(200).json({ ok: true, deviceId: device.id, token: device.token, note: 'Shown once. Paste it into Nomad Money › Settings › Nomad App link.' });
  }
  if (req.method === 'DELETE') {
    const { id } = req.body ?? {};
    if (typeof id !== 'string') return res.status(400).json({ error: 'id is required' });
    const { rowCount } = await query('UPDATE money_devices SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
    return res.status(rowCount ? 200 : 404).json(rowCount ? { ok: true } : { error: 'No such active device' });
  }
  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  if (req.query.resource === 'whoami') return whoami(req, res);
  const actor = await authorizeAdmin(req);
  if (!actor) return res.status(403).json({ error: 'Forbidden' });
  return withAudit(req, res, actor, () => dispatch(req, res, actor));
}

async function dispatch(req, res, actor) {
  if (req.query.resource === 'overview') return handleOverview(req, res);
  if (req.query.resource === 'member') return handleMember(req, res);
  if (req.query.resource === 'audit-log') return handleAuditLog(req, res);
  if (req.query.resource === 'staff') return handleStaff(req, res, actor);
  if (req.query.resource === 'migrate') return handleMigrate(req, res);
  if (req.query.resource === 'external-holdings') return handleExternalHoldings(req, res);
  if (req.query.resource === 'sync-sheet') return handleSyncSheet(req, res);
  if (req.query.resource === 'sync-investments') return handleSyncInvestments(req, res);
  if (req.query.resource === 'post-entries') return handlePostEntries(req, res);
  if (req.query.resource === 'user-profile') return handleUserProfile(req, res);
  if (req.query.resource === 'accounts') return handleAccounts(req, res);
  if (req.query.resource === 'update-account') return handleUpdateAccount(req, res);
  if (req.query.resource === 'create-user') return handleCreateUser(req, res);
  if (req.query.resource === 'delete-user') return handleDeleteUser(req, res);
  if (req.query.resource === 'login-stats') return handleLoginStats(req, res);
  if (req.query.resource === 'reset-credentials') return handleResetCredentials(req, res);
  if (req.query.resource === 'loans') return handleLoans(req, res);
  if (req.query.resource === 'loan-repayments') return handleLoanRepayments(req, res);
  if (req.query.resource === 'member-finances') return handleMemberFinances(req, res);
  if (req.query.resource === 'loan-agreements') return handleLoanAgreements(req, res);
  if (req.query.resource === 'migrate-legacy-loans') return handleMigrateLegacyLoans(req, res);
  if (req.query.resource === 'money-device') return handleMoneyDevice(req, res);
  if (req.query.resource === 'advisor-entry') return handleAdvisorEntry(req, res);
  if (req.query.resource === 'rates') return handleRates(req, res);
  return res.status(400).json({
    error: 'Unknown resource. Use ?resource=overview, member, audit-log, staff, whoami, migrate, external-holdings, sync-sheet, sync-investments, post-entries, user-profile, accounts, update-account, create-user, delete-user, login-stats, reset-credentials, loans, loan-repayments, member-finances, loan-agreements, migrate-legacy-loans, money-device, advisor-entry, or rates',
  });
}
