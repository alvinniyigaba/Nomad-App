-- Nomad customer app — core schema.
-- Money is always bigint minor units (UGX * 100). Never a float.
-- Balances are never stored directly — they are sum(amount_minor) over
-- ledger_entries for the account. The ledger is append-only.

-- Bio-data fields are nullable and admin-entered (no self-serve profile
-- editing yet) — filled in progressively as disclosed, not required upfront.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  pin_hash text,
  name text NOT NULL,
  surname text NOT NULL,
  phone_masked text NOT NULL,
  email text NOT NULL,
  member_since_year int NOT NULL,
  date_of_birth date,
  gender text,
  occupation text,
  national_id text,
  address text,
  next_of_kin_name text,
  next_of_kin_phone text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS date_of_birth date;
ALTER TABLE users ADD COLUMN IF NOT EXISTS gender text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS occupation text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS national_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS next_of_kin_name text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS next_of_kin_phone text;

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  pin_verified_at timestamptz,
  failed_pin_attempts int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);

-- One row per savings goal ('goal') or the liquid emergency fund ('liquid').
-- user_id is the owner for an individual account, or the creator for a
-- group account — group membership/roles live in account_members.
-- closed_at marks a goal that has served its purpose — the account and its
-- ledger history stay forever (never deleted), it just drops out of the
-- active UI. Only ever set once the balance is exactly zero.
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('goal', 'liquid')),
  name text NOT NULL,
  target_minor bigint,
  target_date date,
  auto_save_enabled boolean NOT NULL DEFAULT false,
  auto_save_amount_minor bigint,
  auto_save_day int,
  auto_save_rail text,
  pledged_minor bigint NOT NULL DEFAULT 0,
  pledge_unlocks_date date,
  is_group boolean NOT NULL DEFAULT false,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accounts_user_id_idx ON accounts(user_id);
-- Belt and suspenders for a DB that already had the accounts table before
-- these columns existed — CREATE TABLE IF NOT EXISTS above is a no-op there.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS is_group boolean NOT NULL DEFAULT false;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS closed_at timestamptz;

-- Membership + role for group accounts only. An individual account has no
-- rows here — ownership is accounts.user_id, same as before.
CREATE TABLE IF NOT EXISTS account_members (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
CREATE INDEX IF NOT EXISTS account_members_user_id_idx ON account_members(user_id);

-- Append-only. Never UPDATE or DELETE a posted entry — post a reversing
-- entry instead. amount_minor is signed: positive = credit, negative = debit.
CREATE TABLE IF NOT EXISTS ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_minor bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('auto_save', 'topup', 'interest', 'withdrawal', 'adjustment')),
  rail text,
  memo text,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_entries_account_id_idx ON ledger_entries(account_id);
CREATE INDEX IF NOT EXISTS ledger_entries_user_id_idx ON ledger_entries(user_id);

CREATE TABLE IF NOT EXISTS kyc_status (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone_verified boolean NOT NULL DEFAULT true,
  id_matched boolean NOT NULL DEFAULT true,
  selfie_done boolean NOT NULL DEFAULT false,
  source_of_funds_done boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_statements boolean NOT NULL DEFAULT true,
  face_id boolean NOT NULL DEFAULT true,
  push boolean NOT NULL DEFAULT true,
  language text NOT NULL DEFAULT 'en',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Savings/investment products, both Nomad-managed (managed_by='nomad') and
-- ones Nomad does not manage (managed_by='external', the default — self-
-- reported by the user and entered by an admin, never touches
-- ledger_entries because no real money moves through Nomad for those).
-- balance_minor is the current value for an 'external' holding: a single
-- number, set by an admin or by sync-investments from the sheet's Est.
-- Worth, and counted toward the member's position. For a 'nomad' holding
-- it's unused — current value is instead derived from investment_snapshots
-- below, same "never store what you can derive" rule as the ledger.
CREATE TABLE IF NOT EXISTS external_holdings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_name text NOT NULL,
  product_type text NOT NULL CHECK (product_type IN ('savings', 'fixed_deposit', 'investment', 'other')),
  balance_minor bigint,
  interest_rate_bps int,
  term_months int,
  maturity_date date,
  notes text,
  managed_by text NOT NULL DEFAULT 'external' CHECK (managed_by IN ('nomad', 'external')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_holdings_user_id_idx ON external_holdings(user_id);
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS managed_by text NOT NULL DEFAULT 'external' CHECK (managed_by IN ('nomad', 'external'));
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited'));
-- The currency the position is held in (e.g. 'KES'), distinct from the
-- UGX core-currency amounts everywhere else. Descriptive metadata, not a
-- derived value, so it's stored directly like notes/interest_rate_bps.
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS investment_currency text;
-- When the position was opened and how much has been put into it (the
-- sheet's "Investment Start Date" and "Net Invested"). An 'external'
-- holding has no snapshot history to derive these from, so they're stored
-- as descriptive fields; a 'nomad' holding's card still reads them from its
-- inception snapshot. invested_minor can grow (a regular-premium plan), so
-- it's refreshed from the sheet rather than fixed at creation.
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS invested_minor bigint;

-- Append-only value history for 'nomad'-managed holdings — powers the real
-- performance chart. One row per (holding, date); re-posting the same date
-- corrects that day's mark rather than creating a duplicate.
CREATE TABLE IF NOT EXISTS investment_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id uuid NOT NULL REFERENCES external_holdings(id) ON DELETE CASCADE,
  value_minor bigint NOT NULL,
  snapshot_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (holding_id, snapshot_date)
);
CREATE INDEX IF NOT EXISTS investment_snapshots_holding_id_idx ON investment_snapshots(holding_id, snapshot_date);

-- Private loans a member has made to, or taken from, people outside Nomad
-- (e.g. a member lent a friend money). Records only — no money moves
-- through Nomad for these, so they never touch ledger_entries. Admin-
-- entered from the member's sheet ("Loans" tab; loan_ref is its Loan ID).
-- counterparty is a first name or label, not a full identity: these people
-- aren't Nomad members and haven't agreed to Nomad holding their details.
-- What's still owed is derived (principal minus repayments), never stored.
CREATE TABLE IF NOT EXISTS loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  loan_ref text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('lent', 'borrowed')),
  counterparty text NOT NULL,
  principal_minor bigint NOT NULL CHECK (principal_minor > 0),
  terms text,
  start_date date,
  due_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'repaid', 'overdue', 'written_off')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, loan_ref)
);
CREATE INDEX IF NOT EXISTS loans_user_id_idx ON loans(user_id);

-- Append-only, like the ledger: a mistaken repayment is corrected by posting
-- a negative one, never by editing or deleting the original. idempotency_key
-- (optional) makes re-running an import safe, as on ledger_entries.
CREATE TABLE IF NOT EXISTS loan_repayments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id uuid NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  paid_on date NOT NULL,
  memo text,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loan_repayments_loan_id_idx ON loan_repayments(loan_id, paid_on);

-- ── Journey (stage, balance sheet, spread) ────────────────────────────────
-- Everything below is additive: new tables and one new nullable column.
-- Nothing existing is altered or dropped.

-- The sector a holding belongs to (MMF, REITs, real estate, …), for the
-- "by sector" summary on Invest. Free text on purpose: the list is Nomad's
-- to grow from the sheet's "Sector" column without a schema change. NULL
-- means not labelled yet.
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS sector text;

-- A member's day-to-day costs, as category totals only: never who a cost
-- is for. Append-only, like the ledger: a change is a new row, and the
-- row with the latest effective_from per (user, category) is the current
-- figure (ties broken by created_at). An amount of 0 retires a category.
-- Admin-entered for now (api/admin resource=member-finances).
CREATE TABLE IF NOT EXISTS member_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('household', 'rent', 'school_fees', 'medical', 'transport', 'other')),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  frequency text NOT NULL CHECK (frequency IN ('monthly', 'termly', 'yearly')),
  effective_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS member_expenses_user_id_idx ON member_expenses(user_id, category, effective_from);

-- Income the app can't see for itself (salary, a business, rent received).
-- Same append-only shape as member_expenses; the latest row per
-- (user, label) is current. kind='passive' counts toward financial
-- independence, kind='active' doesn't. Income from holdings is not stored
-- here: it is derived from the holdings themselves.
CREATE TABLE IF NOT EXISTS member_income (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('active', 'passive')),
  label text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  frequency text NOT NULL CHECK (frequency IN ('monthly', 'termly', 'yearly')),
  effective_from date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS member_income_user_id_idx ON member_income(user_id, label, effective_from);

-- A member's stage is derived from their balance sheet, never stored. This
-- table only records the times Nomad overrode that: the latest row wins,
-- and a row with archetype NULL lifts the override. Append-only, so the
-- history of a member's placement stays.
CREATE TABLE IF NOT EXISTS archetype_placements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  archetype text CHECK (archetype IN ('tracker', 'herder', 'caravaneer', 'kin_keeper', 'granary_keeper', 'rain_reader', 'elder')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS archetype_placements_user_id_idx ON archetype_placements(user_id, created_at);

-- ── Loan agreements (members lending to each other, and private ledgers) ──
-- Additive: three new tables. The older loans/loan_repayments tables stay
-- until their rows are copied across (admin resource=migrate-legacy-loans);
-- a copied loan points back at its original through legacy_loan_id, and the
-- original then stops being shown, so nothing is counted twice.
--
-- kind 'member': every party is a Nomad member and each party sees the
--   agreement. It counts for nobody until every party has accepted it.
-- kind 'external': a private ledger. One member party (the owner) and one
--   outside person, known only by name; only the owner sees it.
--
-- liability (more than one borrower): 'split' — each borrower owes their own
-- share; 'joint' — the borrowers owe the whole amount together.
-- Interest is flat: share × rate per month × term_months, fixed at setup.
-- A loan with a rate needs a term. A repayment plan (term_months +
-- first_due_date + due_day) pays the total off in equal monthly instalments.
-- Repaid and overdue are derived, never stored.
CREATE TABLE IF NOT EXISTS loan_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('member', 'external')),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  liability text NOT NULL DEFAULT 'split' CHECK (liability IN ('split', 'joint')),
  principal_minor bigint NOT NULL CHECK (principal_minor > 0),
  rate_bps int NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),
  rate_period text NOT NULL DEFAULT 'month' CHECK (rate_period IN ('month', 'year')),
  term_months int CHECK (term_months BETWEEN 1 AND 600),
  start_date date NOT NULL,
  first_due_date date,
  due_day int CHECK (due_day BETWEEN 1 AND 31),
  due_date date,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'active', 'declined', 'cancelled', 'written_off')),
  terms text,
  notes text,
  legacy_loan_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rate_bps = 0 OR term_months IS NOT NULL),
  CHECK ((first_due_date IS NULL) = (due_day IS NULL)),
  CHECK (first_due_date IS NULL OR term_months IS NOT NULL)
);

-- The people on a loan. A member party has user_id; an outside person (only
-- on kind 'external') has external_name instead. share_minor is the party's
-- part of the principal: lenders' shares and borrowers' shares each add up
-- to principal_minor. accepted_at/declined_at record each member's answer.
CREATE TABLE IF NOT EXISTS loan_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES loan_agreements(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  external_name text,
  role text NOT NULL CHECK (role IN ('lender', 'borrower')),
  share_minor bigint NOT NULL CHECK (share_minor > 0),
  accepted_at timestamptz,
  declined_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (external_name IS NULL)),
  UNIQUE (agreement_id, user_id)
);
CREATE INDEX IF NOT EXISTS loan_parties_user_id_idx ON loan_parties(user_id);
CREATE INDEX IF NOT EXISTS loan_parties_agreement_id_idx ON loan_parties(agreement_id);

-- Money paid from a borrower to a lender. The amount, the people and the
-- date are never edited: a mistake is cancelled while still pending, or
-- corrected with a negative payment. Only status moves, once: a payment the
-- receiver records is 'confirmed' at once; one the payer records is
-- 'pending' until the receiver confirms or rejects it. Only confirmed
-- payments count.
CREATE TABLE IF NOT EXISTS loan_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES loan_agreements(id) ON DELETE CASCADE,
  payer_party_id uuid NOT NULL REFERENCES loan_parties(id) ON DELETE CASCADE,
  payee_party_id uuid NOT NULL REFERENCES loan_parties(id) ON DELETE CASCADE,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  paid_on date NOT NULL,
  memo text,
  recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loan_payments_agreement_id_idx ON loan_payments(agreement_id, paid_on);

-- ── Nomad Money link (phone app) ──────────────────────────────────────────
-- Additive only. A linked phone signs in with a device token (stored hashed);
-- revoking sets revoked_at. Rows the phone writes into member_expenses /
-- member_income are marked source='nomad_money' (admin rows stay 'admin').
-- loan_parties.repayment_route is per member, per loan: 'app' (default —
-- payments recorded in the Nomad App as today) or 'nomad_money' (the phone
-- records this member's payments on that loan, through recordPayment, so the
-- usual confirm step and idempotency apply).
CREATE TABLE IF NOT EXISTS money_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS money_devices_user_id_idx ON money_devices(user_id);

CREATE TABLE IF NOT EXISTS money_sync_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id uuid REFERENCES money_devices(id) ON DELETE SET NULL,
  writes int NOT NULL,
  summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE member_expenses ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'admin';
ALTER TABLE member_income ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'admin';
ALTER TABLE loan_parties ADD COLUMN IF NOT EXISTS repayment_route text NOT NULL DEFAULT 'app';
DO $$ BEGIN
  ALTER TABLE loan_parties ADD CONSTRAINT loan_parties_repayment_route_check CHECK (repayment_route IN ('app', 'nomad_money'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Admin console. staff_role marks a user who may use /admin with their own
-- password + PIN login, instead of the shared ADMIN_TOKEN. NULL for every
-- ordinary member. Granted only with the token (resource=staff).
ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_role text;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_staff_role_check CHECK (staff_role IN ('fund_manager'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Append-only record of every change made through the admin API: who
-- (a staff member, the token, or the daily cron), what, to whom, and the
-- outcome. Request bodies are stored with passwords, PINs and tokens removed.
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_kind text NOT NULL CHECK (actor_kind IN ('staff', 'token', 'cron')),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_username text,
  resource text NOT NULL,
  method text NOT NULL,
  target_username text,
  status int NOT NULL,
  request jsonb,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_log_created_at_idx ON admin_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_target_idx ON admin_audit_log(target_username, created_at DESC);

-- ── Nomad Money figures (Dec 2026 design, stage 3) ──
-- The phone owns cash flow, core costs and the savings rate; the Nomad App
-- shows them read-only. Each sync that changes them appends one row (the
-- latest row is current), so the history of what the phone reported stays.
-- Additive: nothing reads this table until it exists (42P01 is treated as
-- "nothing sent yet"), so the app keeps working before the migration runs.
CREATE TABLE IF NOT EXISTS money_figures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id uuid REFERENCES money_devices(id) ON DELETE SET NULL,
  as_of text NOT NULL,
  figures jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS money_figures_user_id_idx ON money_figures(user_id, created_at);

-- ── Advisor entry (Dec 2026 design, stage 6) ──
-- What members can't enter themselves, entered by the advisor in the admin
-- console. Additive and read with 42P01 treated as "nothing on record", so
-- the app keeps working before this runs. Every change goes through the
-- admin API and so into admin_audit_log.

-- Pension and NSSF statements. Append-only: the latest statement per
-- (member, scheme, provider) is current; a mistake is corrected by entering
-- the right figure with the same statement date.
CREATE TABLE IF NOT EXISTS pension_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scheme text NOT NULL CHECK (scheme IN ('nssf', 'pension', 'provident')),
  provider text NOT NULL DEFAULT '',
  balance_minor bigint NOT NULL CHECK (balance_minor >= 0),
  as_of date NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pension_balances_user_idx ON pension_balances(user_id, scheme, provider, as_of DESC, created_at DESC);

-- Loans a member guarantees for someone else. Shown on Protection, never in
-- net worth: a guarantee only becomes a debt if it is called.
CREATE TABLE IF NOT EXISTS guarantees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  borrower text NOT NULL,
  lender text NOT NULL DEFAULT '',
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  start_date date,
  end_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released', 'called')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guarantees_user_idx ON guarantees(user_id);

-- The advisor's published rates. One row per date (per currency for FX);
-- entering the same date again corrects it.
CREATE TABLE IF NOT EXISTS inflation_rates (
  as_of date PRIMARY KEY,
  rate_pct numeric(6, 2) NOT NULL CHECK (rate_pct > -50 AND rate_pct < 200),
  source text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fx_rates (
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'UGX'),
  as_of date NOT NULL,
  ugx_per_unit numeric(18, 6) NOT NULL CHECK (ugx_per_unit > 0),
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (currency, as_of)
);

-- Balance-sheet class of a holding when the advisor overrides the default
-- (fixed): 'current' for one that can be cashed within 12 months.
ALTER TABLE external_holdings ADD COLUMN IF NOT EXISTS sheet_class text;
DO $$ BEGIN
  ALTER TABLE external_holdings ADD CONSTRAINT external_holdings_sheet_class_check CHECK (sheet_class IN ('current', 'fixed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
