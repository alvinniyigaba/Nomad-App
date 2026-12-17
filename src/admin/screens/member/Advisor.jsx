import { useState } from 'react';
import { admin } from '../../api.js';
import { day, todayKampala, toMinor, ugx } from '../../money.js';
import { Badge, Btn, Empty, Field, LoadError, Loading, Modal, Notice, Panel, Result, useAction, useLoad } from '../../ui.jsx';

// What the advisor enters for a member that the member can't: pension and
// NSSF statements, loans they guarantee, and whether a holding counts as a
// current or fixed asset on their balance sheet. Every save goes through
// resource=advisor-entry, so the change log keeps it with the member.

const SCHEMES = { nssf: 'NSSF', pension: 'Pension', provident: 'Provident fund' };
const STATUS_TONE = { active: 'gold', released: 'neutral', called: 'danger' };
const PENSION_LIKE = /nssf|pension|provident/i;

/** Latest statement per scheme and provider, from a list sorted newest first. */
function latest(pensions) {
  const seen = new Set();
  return pensions.filter((p) => {
    const key = `${p.scheme}|${p.provider}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function Footer({ action, onClose, ok }) {
  return (
    <div className="form-actions">
      <Result action={action} />
      <Btn variant="outline" onClick={onClose}>
        Cancel
      </Btn>
      <Btn type="submit" disabled={action.busy || !ok}>
        Save
      </Btn>
    </div>
  );
}

function AddPension({ username, preset, onClose, onSaved }) {
  const [form, setForm] = useState({ scheme: preset?.scheme ?? 'nssf', provider: preset?.provider ?? '', amount: '', asOf: todayKampala(), note: '' });
  const action = useAction();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const minor = toMinor(form.amount);
  const submit = async (e) => {
    e.preventDefault();
    const pension = { scheme: form.scheme, provider: form.provider.trim(), balanceMinor: minor, asOf: form.asOf, note: form.note.trim() || undefined };
    if (await action.run(() => admin('advisor-entry', { method: 'POST', body: { username, pension } }))) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal title={preset ? `New statement: ${SCHEMES[preset.scheme]}${preset.provider ? ` · ${preset.provider}` : ''}` : 'Add a pension statement'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="Scheme">
          <select value={form.scheme} onChange={set('scheme')} disabled={!!preset}>
            {Object.entries(SCHEMES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Provider" hint="Leave blank for NSSF">
          <input value={form.provider} onChange={set('provider')} disabled={!!preset} placeholder="e.g. Old Mutual" />
        </Field>
        <Field label="Balance on the statement (UGX)">
          <input inputMode="decimal" value={form.amount} onChange={set('amount')} required autoFocus />
        </Field>
        <Field label="Statement date">
          <input type="date" value={form.asOf} onChange={set('asOf')} required />
        </Field>
        <Field label="Note" hint="Optional, kept with the statement">
          <textarea value={form.note} onChange={set('note')} />
        </Field>
        <Footer action={action} onClose={onClose} ok={minor != null && minor >= 0} />
      </form>
    </Modal>
  );
}

function AddGuarantee({ username, onClose, onSaved }) {
  const [form, setForm] = useState({ borrower: '', lender: '', amount: '', startDate: '', endDate: '', note: '' });
  const action = useAction();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const minor = toMinor(form.amount);
  const submit = async (e) => {
    e.preventDefault();
    const guarantee = {
      borrower: form.borrower.trim(), lender: form.lender.trim(), amountMinor: minor,
      startDate: form.startDate || null, endDate: form.endDate || null, note: form.note.trim() || undefined,
    };
    if (await action.run(() => admin('advisor-entry', { method: 'POST', body: { username, guarantee } }))) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal title="Add a loan they guarantee" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="Borrower" hint="A first name is enough">
          <input value={form.borrower} onChange={set('borrower')} required autoFocus />
        </Field>
        <Field label="Lender">
          <input value={form.lender} onChange={set('lender')} placeholder="e.g. a bank or SACCO" />
        </Field>
        <Field label="Amount guaranteed (UGX)">
          <input inputMode="decimal" value={form.amount} onChange={set('amount')} required />
        </Field>
        <Field label="From">
          <input type="date" value={form.startDate} onChange={set('startDate')} />
        </Field>
        <Field label="Until">
          <input type="date" value={form.endDate} onChange={set('endDate')} />
        </Field>
        <Field label="Note">
          <textarea value={form.note} onChange={set('note')} />
        </Field>
        <Footer action={action} onClose={onClose} ok={minor != null && minor > 0} />
      </form>
    </Modal>
  );
}

/** A small control that saves on change (status of a guarantee, class of a holding). */
function SaveSelect({ value, options, body, username, onSaved }) {
  const action = useAction();
  return (
    <>
      <select
        value={value ?? ''}
        disabled={action.busy}
        onChange={async (e) => {
          const v = e.target.value || null;
          if (await action.run(() => admin('advisor-entry', { method: 'PATCH', body: { username, ...body(v) } }))) onSaved();
        }}
      >
        {options.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
      {action.error && <Notice tone="danger">{action.error.message}</Notice>}
    </>
  );
}

export default function Advisor({ username }) {
  const [modal, setModal] = useState(null);
  const { data, error, reload } = useLoad(() => admin('advisor-entry', { params: { username } }), [username]);
  if (error && !data) return <LoadError error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const pensions = latest(data.pensions);
  const looksLikePension = data.holdings.filter((h) => h.status === 'active' && PENSION_LIKE.test(h.providerName ?? ''));
  const props = { username, onClose: () => setModal(null), onSaved: reload };

  return (
    <>
      <Notice tone="info">
        These show on the member&rsquo;s new screens only (Balance sheet, Protection), which are switched on for test logins for now. Every save is kept in the change log.
      </Notice>
      {pensions.length > 0 && looksLikePension.length > 0 && (
        <Notice tone="warning">
          {looksLikePension.map((h) => h.providerName).join(', ')} is also on record as an investment. The balance sheet would count it twice: keep one or the other.
        </Notice>
      )}

      <div className="grid-2">
        <Panel title="Pension and NSSF" flush actions={<Btn size="sm" onClick={() => setModal({ kind: 'pension' })}>Add statement</Btn>}>
          {pensions.length === 0 ? (
            <Empty>No statements on record. Their balance sheet shows the pension as missing until one is added.</Empty>
          ) : (
            <table className="data">
              <tbody>
                {pensions.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="cell-title">
                        {SCHEMES[p.scheme]}
                        {p.provider ? ` · ${p.provider}` : ''}
                      </div>
                      <div className="cell-sub">
                        statement of {day(p.asOf)}
                        {data.pensions.filter((q) => q.scheme === p.scheme && q.provider === p.provider).length > 1 && ' · earlier ones kept'}
                      </div>
                    </td>
                    <td className="num">{ugx(p.balanceMinor)}</td>
                    <td className="num">
                      <Btn size="sm" variant="outline" onClick={() => setModal({ kind: 'pension', preset: p })}>
                        New statement
                      </Btn>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel title="Loans they guarantee" flush actions={<Btn size="sm" onClick={() => setModal({ kind: 'guarantee' })}>Add</Btn>}>
          {data.guarantees.length === 0 ? (
            <Empty>None on record. Shown on Protection, never in net worth.</Empty>
          ) : (
            <table className="data">
              <tbody>
                {data.guarantees.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <div className="cell-title">
                        {g.borrower} <Badge tone={STATUS_TONE[g.status]}>{g.status}</Badge>
                      </div>
                      <div className="cell-sub">
                        {[g.lender || null, g.endDate ? `until ${day(g.endDate)}` : null].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="num">{ugx(g.amountMinor)}</td>
                    <td className="num">
                      <SaveSelect
                        value={g.status}
                        options={[['active', 'Active'], ['released', 'Released'], ['called', 'Called']]}
                        body={(status) => ({ guaranteeId: g.id, status })}
                        username={username}
                        onSaved={reload}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      <Panel title="Balance sheet class of each holding" flush>
        {data.holdings.length === 0 ? (
          <Empty>No holdings on record.</Empty>
        ) : (
          <table className="data">
            <tbody>
              {data.holdings.map((h) => (
                <tr key={h.id}>
                  <td>
                    <div className="cell-title">{h.providerName}</div>
                    <div className="cell-sub">
                      {[h.productType, h.managedBy === 'nomad' ? 'managed by Nomad' : 'held elsewhere', h.status !== 'active' ? h.status : null].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td className="num">
                    <SaveSelect
                      value={h.sheetClass}
                      options={[['', 'Fixed (default)'], ['current', 'Current: can be cashed quickly'], ['fixed', 'Fixed']]}
                      body={(sheetClass) => ({ holdingId: h.id, sheetClass })}
                      username={username}
                      onSaved={reload}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      {modal?.kind === 'pension' && <AddPension {...props} preset={modal.preset} />}
      {modal?.kind === 'guarantee' && <AddGuarantee {...props} />}
    </>
  );
}
