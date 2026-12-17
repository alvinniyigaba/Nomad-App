// Pure planning for the Nomad Money link: given what the phone sent and what
// the database already holds, decide what (if anything) to write. No I/O here,
// so every rule is unit-tested (src/utils/__tests__/moneyLink.test.js).
//
// Ownership, agreed with Niyigaba (Nov 2026):
//   - day-to-day costs + declared income: Nomad Money writes them (append-only rows)
//   - savings contributions: CHECK ONLY while calibrating; the sheet stays the
//     route into the ledger, the phone's figures are compared, never posted
//   - loans: set up in the Nomad App (loan_agreements). The phone records this
//     member's payments only on loans where their party's repayment_route is
//     'nomad_money', through recordPayment — so member loans still wait for the
//     other side to confirm, and nothing is edited after the fact
//   - overdrafts: stay in Nomad Money, never sent

export const EXPENSE_CATEGORIES = ['household', 'rent', 'school_fees', 'medical', 'transport', 'other'];
export const INCOME_KINDS = ['active', 'passive'];
export const SOURCE = 'nomad_money';

const isMinor = (v) => /^-?\d+$/.test(String(v ?? ''));
const isMonth = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v ?? ''));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));

/** Shape check for the phone's payload. Returns a list of problems (empty = fine). */
export function validatePayload(p) {
  const errs = [];
  if (!p || typeof p !== 'object') return ['Body must be a JSON object'];
  if (!['preview', 'commit'].includes(p.mode)) errs.push('mode must be preview or commit');
  if (!isMonth(p.asOf)) errs.push('asOf must be YYYY-MM');
  if (p.costs != null) {
    if (typeof p.costs !== 'object' || Array.isArray(p.costs)) errs.push('costs must be an object of category -> amountMinor');
    else for (const [k, v] of Object.entries(p.costs)) {
      if (!EXPENSE_CATEGORIES.includes(k)) errs.push(`costs: unknown category "${k}"`);
      if (!isMinor(v) || BigInt(v) < 0n) errs.push(`costs.${k}: amountMinor must be a whole number, 0 or more`);
    }
  }
  for (const [i, r] of (p.income || []).entries()) {
    if (typeof r?.label !== 'string' || !r.label.trim()) errs.push(`income[${i}]: label is required`);
    if (!INCOME_KINDS.includes(r?.kind)) errs.push(`income[${i}]: kind must be active or passive`);
    if (!isMinor(r?.amountMinor) || BigInt(r.amountMinor) < 0n) errs.push(`income[${i}]: amountMinor must be 0 or more`);
  }
  if (p.retire != null && (!Array.isArray(p.retire) || p.retire.some((l) => typeof l !== 'string' || !l.trim()))) errs.push('retire must be a list of income labels');
  for (const [i, r] of (p.contributions || []).entries()) {
    if (typeof r?.key !== 'string' || !r.key) errs.push(`contributions[${i}]: key is required`);
    if (typeof r?.account !== 'string' || !r.account.trim()) errs.push(`contributions[${i}]: account is required`);
    if (!isDate(r?.date)) errs.push(`contributions[${i}]: date must be YYYY-MM-DD`);
    if (!isMinor(r?.amountMinor)) errs.push(`contributions[${i}]: amountMinor must be a whole number`);
  }
  for (const [i, r] of (p.repayments || []).entries()) {
    if (typeof r?.key !== 'string' || !r.key.startsWith('nm:')) errs.push(`repayments[${i}]: key must start with "nm:"`);
    if (typeof r?.agreementId !== 'string' || !r.agreementId) errs.push(`repayments[${i}]: agreementId is required`);
    if (!isDate(r?.paidOn)) errs.push(`repayments[${i}]: paidOn must be YYYY-MM-DD`);
    if (!isMinor(r?.amountMinor) || BigInt(r.amountMinor) <= 0n || BigInt(r.amountMinor) % 100n !== 0n) errs.push(`repayments[${i}]: amountMinor must be whole shillings above 0`);
  }
  if (p.figures != null) errs.push(...validateFigures(p.figures));
  return errs;
}

// ── Figures the phone owns (Dec 2026 design) ──
// Nomad Money owns cash flow, core costs and the savings rate; the Nomad App
// shows them read-only. The phone sends its latest month's figures, and the
// App keeps them append-only in money_figures (one row each time they change).
const FIG_MINOR = ['keptMinor', 'coreCostsMinor', 'investmentIncomeMinor', 'activeIncomeMinor', 'givingMinor', 'debtPaidMinor'];
const FIG_PCT = ['savingsRatePct', 'givingPct', 'inflationPct', 'givingTargetPct', 'bufferMonths', 'debtLimitPct'];
// balanceSheet covers only accounts outside Nomad: the phone leaves out what the App already holds.
const SHEET = ['currentMinor', 'fixedMinor', 'shortDebtMinor', 'longDebtMinor'];
const POLICY_FREQ = ['monthly', 'quarterly', 'yearly', 'once'];
const isPct = (v) => v == null || (typeof v === 'number' && Number.isFinite(v) && v >= -1000 && v <= 1000);

export function validateFigures(f) {
  const errs = [];
  if (typeof f !== 'object' || Array.isArray(f)) return ['figures must be an object'];
  if (f.period != null && !isMonth(f.period)) errs.push('figures.period must be YYYY-MM');
  for (const k of FIG_MINOR) if (f[k] != null && !isMinor(f[k])) errs.push(`figures.${k} must be a whole number of minor units`);
  for (const k of FIG_PCT) if (!isPct(f[k])) errs.push(`figures.${k} must be a number`);
  if (f.balanceSheet != null) {
    if (typeof f.balanceSheet !== 'object') errs.push('figures.balanceSheet must be an object');
    else for (const k of SHEET) if (f.balanceSheet[k] != null && !isMinor(f.balanceSheet[k])) errs.push(`figures.balanceSheet.${k} must be a whole number`);
  }
  if (f.incomeByBusiness != null && !Array.isArray(f.incomeByBusiness)) errs.push('figures.incomeByBusiness must be a list');
  for (const [i, r] of (Array.isArray(f.incomeByBusiness) ? f.incomeByBusiness : []).entries()) {
    if (typeof r?.name !== 'string' || !r.name.trim()) errs.push(`figures.incomeByBusiness[${i}]: name is required`);
    if (!isMinor(r?.amountMinor)) errs.push(`figures.incomeByBusiness[${i}]: amountMinor must be a whole number`);
  }
  if (f.policies != null && !Array.isArray(f.policies)) errs.push('figures.policies must be a list');
  for (const [i, r] of (Array.isArray(f.policies) ? f.policies : []).entries()) {
    if (typeof r?.name !== 'string' || !r.name.trim()) errs.push(`figures.policies[${i}]: name is required`);
    for (const k of ['coverMinor', 'premiumMinor']) if (r?.[k] != null && !isMinor(r[k])) errs.push(`figures.policies[${i}].${k} must be a whole number`);
    if (r?.freq != null && !POLICY_FREQ.includes(r.freq)) errs.push(`figures.policies[${i}].freq must be one of ${POLICY_FREQ.join(', ')}`);
    if (r?.renews != null && r.renews !== '' && !isDate(r.renews)) errs.push(`figures.policies[${i}].renews must be YYYY-MM-DD`);
  }
  if ((f.incomeByBusiness?.length ?? 0) > 50 || (f.policies?.length ?? 0) > 50) errs.push('figures lists are limited to 50 items');
  return errs;
}

/** Only the known fields, in a fixed order, so the same figures always compare equal. */
export function normalizeFigures(f = {}) {
  const out = {};
  if (f.period) out.period = f.period;
  for (const k of FIG_MINOR) if (f[k] != null) out[k] = String(f[k]);
  for (const k of FIG_PCT) if (f[k] != null) out[k] = Math.round(f[k] * 10) / 10;
  if (f.balanceSheet) out.balanceSheet = Object.fromEntries(SHEET.filter((k) => f.balanceSheet[k] != null).map((k) => [k, String(f.balanceSheet[k])]));
  if (f.incomeByBusiness) out.incomeByBusiness = f.incomeByBusiness.map((r) => ({ name: r.name.trim().slice(0, 80), amountMinor: String(r.amountMinor) }));
  if (f.policies) {
    out.policies = f.policies.map((r) => ({
      name: r.name.trim().slice(0, 80), insurer: r.insurer ? String(r.insurer).trim().slice(0, 80) : null,
      coverMinor: r.coverMinor != null ? String(r.coverMinor) : null, premiumMinor: r.premiumMinor != null ? String(r.premiumMinor) : null,
      freq: r.freq ?? null, renews: r.renews || null,
    }));
  }
  return out;
}

/** Whether the phone's figures differ from the latest stored row (so re-sending writes nothing). */
export function planFigures(figures, latest) {
  if (figures == null) return { write: false, figures: null, reason: 'none sent' };
  const next = normalizeFigures(figures);
  const same = latest != null && JSON.stringify(normalizeFigures(latest)) === JSON.stringify(next);
  return { write: !same, figures: next, reason: same ? 'unchanged' : null };
}

/**
 * Costs: the phone sends one monthly figure per category (its 3-month average).
 * A row is appended only where it differs from the current figure on record,
 * so re-sending the same numbers writes nothing.
 * current: { [category]: amountMinor (string) } — latest row per category, any source.
 */
export function planCosts(costs = {}, current = {}, asOf) {
  const effectiveFrom = `${asOf}-01`;
  const rows = [], same = [];
  for (const category of EXPENSE_CATEGORIES) {
    if (!(category in costs)) continue;
    const amount = String(costs[category]);
    if (current[category] != null && String(current[category]) === amount) { same.push(category); continue; }
    rows.push({ category, amountMinor: amount, frequency: 'monthly', effectiveFrom, was: current[category] ?? null });
  }
  return { rows, unchanged: same };
}

/**
 * Income: same rule as costs, keyed by label. current: { [label]: { kind, amountMinor, source } }
 * Lines on record that the phone does not send (often entered by hand under another
 * name) would otherwise count beside the phone's own lines. They are listed in
 * notSent; the member picks which the phone now covers and sends their labels in
 * `retire`, and each is retired the append-only way: a new row of 0.
 */
export function planIncome(income = [], current = {}, asOf, retire = []) {
  const effectiveFrom = `${asOf}-01`;
  const rows = [], unchanged = [];
  const sent = new Set();
  for (const r of income) {
    const label = r.label.trim();
    sent.add(label);
    const cur = current[label];
    if (cur && cur.kind === r.kind && String(cur.amountMinor) === String(r.amountMinor)) { unchanged.push(label); continue; }
    rows.push({ label, kind: r.kind, amountMinor: String(r.amountMinor), frequency: 'monthly', effectiveFrom, was: cur ? cur.amountMinor : null });
  }
  const retiring = new Set(retire.map((l) => l.trim()));
  const notSent = [];
  for (const [label, cur] of Object.entries(current)) {
    if (sent.has(label) || !(BigInt(cur.amountMinor || 0) > 0n)) continue;
    // Dated no earlier than the line it retires, so it becomes the latest figure.
    const from = cur.effectiveFrom && cur.effectiveFrom > effectiveFrom ? cur.effectiveFrom : effectiveFrom;
    if (retiring.has(label)) rows.push({ label, kind: cur.kind, amountMinor: '0', frequency: 'monthly', effectiveFrom: from, was: String(cur.amountMinor), retired: true });
    else notSent.push({ label, kind: cur.kind, amountMinor: String(cur.amountMinor), source: cur.source || null });
  }
  return { rows, unchanged, notSent };
}

/**
 * Loan payments. Each phone entry has a stable key (nm:<entry id>).
 * posted: [{ key, agreementId, amountMinor, status }] — this member's loan_payments
 *   already made from the phone (key without the member prefix).
 * loans:  the member's loans as getLoansForUser returns them, each with `route`.
 * - new key on an active agreement routed to nomad_money -> record
 * - already recorded with the same amount               -> nothing
 * - amount changed or entry deleted on the phone        -> reported, never edited:
 *   a pending payment can be withdrawn in the Nomad App, a confirmed one needs an admin
 * - anything else (other route, not active, older loan, future date) -> skipped, with why
 */
export function planRepayments(items = [], posted = [], loans = [], today = new Date().toISOString().slice(0, 10)) {
  const byId = new Map(loans.map((l) => [l.id, l]));
  const done = new Map(posted.filter((p) => p.status !== 'cancelled' && p.status !== 'rejected').map((p) => [p.key, p]));
  const inserts = [], skipped = [], mismatched = [];
  const seen = new Set();
  for (const r of items) {
    seen.add(r.key);
    const loan = byId.get(r.agreementId);
    const why = !loan ? 'No such loan in Nomad'
      : loan.source !== 'agreement' ? 'Older loan not yet copied across — run migrate-legacy-loans'
      : loan.route !== 'nomad_money' ? `${loan.counterparty}: payments are recorded in the Nomad App`
      : loan.status === 'proposed' ? `${loan.counterparty}: not everyone has accepted yet`
      : r.paidOn > today ? 'Dated in the future'
      : null;
    if (why) { skipped.push({ key: r.key, reason: why }); continue; }
    const had = done.get(r.key);
    if (!had) { inserts.push({ key: r.key, agreementId: r.agreementId, counterparty: loan.counterparty, amountMinor: String(r.amountMinor), paidOn: r.paidOn, memo: r.memo || null }); continue; }
    if (String(had.amountMinor) !== String(r.amountMinor)) mismatched.push({ key: r.key, counterparty: loan.counterparty, nomadMinor: String(had.amountMinor), phoneMinor: String(r.amountMinor), status: had.status });
  }
  for (const [key, had] of done) {
    if (seen.has(key)) continue;
    const loan = byId.get(had.agreementId);
    mismatched.push({ key, counterparty: loan?.counterparty || 'a loan', nomadMinor: String(had.amountMinor), phoneMinor: '0', status: had.status });
  }
  return { inserts, skipped, mismatched };
}

/**
 * Contributions: compare only. ledger: [{ account, amountMinor }] this member's entries
 * per account (deposits positive, withdrawals negative). Accounts are matched by name,
 * case and spacing ignored, since both apps use the same names.
 */
export function compareContributions(items = [], ledger = [], accountNames = []) {
  const norm = (s) => String(s).trim().replace(/\s+/g, ' ').toLowerCase();
  const known = new Map(accountNames.map((n) => [norm(n), n]));
  const phone = new Map(), server = new Map();
  for (const r of items) phone.set(norm(r.account), (phone.get(norm(r.account)) || 0n) + BigInt(r.amountMinor));
  for (const r of ledger) server.set(norm(r.account), (server.get(norm(r.account)) || 0n) + BigInt(r.amountMinor));
  const rows = [];
  for (const k of new Set([...phone.keys(), ...server.keys()])) {
    const p = phone.get(k) ?? 0n, s = server.get(k) ?? 0n;
    rows.push({ account: known.get(k) || [...items, ...ledger].find((r) => norm(r.account) === k)?.account || k,
      inNomad: known.has(k), phoneMinor: p.toString(), nomadMinor: s.toString(), differenceMinor: (p - s).toString(), status: !known.has(k) ? 'not in Nomad' : p === s ? 'match' : 'different' });
  }
  return rows.sort((a, b) => a.account.localeCompare(b.account));
}
