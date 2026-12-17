// Validation for what the advisor enters in the admin console (Dec 2026
// design, stage 6): pension statements, guarantees, rates and a holding's
// balance-sheet class. Pure, so it is tested without a database. Each
// returns { value } with the cleaned row, or { error }.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isDate = (v) => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const wholeMinor = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
};

export const PENSION_SCHEMES = ['nssf', 'pension', 'provident'];
export const GUARANTEE_STATUSES = ['active', 'released', 'called'];
export const SHEET_CLASSES = ['current', 'fixed'];

export function pensionRow(body, today = new Date()) {
  if (!PENSION_SCHEMES.includes(body?.scheme)) return { error: `scheme must be one of ${PENSION_SCHEMES.join(', ')}` };
  const balance = wholeMinor(body.balanceMinor);
  if (balance == null || balance < 0) return { error: 'balanceMinor must be a whole, non-negative number of minor units' };
  if (!isDate(body.asOf)) return { error: 'asOf must be YYYY-MM-DD' };
  if (body.asOf > today.toISOString().slice(0, 10)) return { error: 'asOf can’t be in the future: use the statement date' };
  return { value: { scheme: body.scheme, provider: text(body.provider, 80), balanceMinor: balance, asOf: body.asOf, note: text(body.note, 500) || null } };
}

export function guaranteeRow(body) {
  const borrower = text(body?.borrower, 80);
  if (!borrower) return { error: 'borrower is required (a first name or label is enough)' };
  const amount = wholeMinor(body.amountMinor);
  if (amount == null || amount <= 0) return { error: 'amountMinor must be a whole, positive number of minor units' };
  for (const k of ['startDate', 'endDate']) {
    if (body[k] != null && body[k] !== '' && !isDate(body[k])) return { error: `${k} must be YYYY-MM-DD` };
  }
  const startDate = body.startDate || null;
  const endDate = body.endDate || null;
  if (startDate && endDate && endDate < startDate) return { error: 'endDate is before startDate' };
  return { value: { borrower, lender: text(body.lender, 80), amountMinor: amount, startDate, endDate, note: text(body.note, 500) || null } };
}

export function inflationRow(body, today = new Date()) {
  const rate = Number(body?.ratePct);
  if (!Number.isFinite(rate) || rate <= -50 || rate >= 200) return { error: 'ratePct must be a percentage between -50 and 200' };
  if (!isDate(body.asOf)) return { error: 'asOf must be YYYY-MM-DD' };
  if (body.asOf > today.toISOString().slice(0, 10)) return { error: 'asOf can’t be in the future' };
  return { value: { asOf: body.asOf, ratePct: Math.round(rate * 100) / 100, source: text(body.source, 200) || null } };
}

export function fxRow(body, today = new Date()) {
  const currency = text(body?.currency, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || currency === 'UGX') return { error: 'currency must be a three-letter code other than UGX' };
  const rate = Number(body.ugxPerUnit);
  if (!Number.isFinite(rate) || rate <= 0) return { error: 'ugxPerUnit must be a positive number' };
  if (!isDate(body.asOf)) return { error: 'asOf must be YYYY-MM-DD' };
  if (body.asOf > today.toISOString().slice(0, 10)) return { error: 'asOf can’t be in the future' };
  return { value: { currency, asOf: body.asOf, ugxPerUnit: rate, source: text(body.source, 200) || null } };
}

/** The current statement per (scheme, provider) from rows sorted newest first. */
export function latestPensions(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const key = `${r.scheme}|${r.provider ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}
