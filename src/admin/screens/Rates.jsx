import { useState } from 'react';
import { admin } from '../api.js';
import { day, todayKampala } from '../money.js';
import { Btn, Empty, Field, LoadError, Loading, Modal, Notice, Page, Panel, Result, useAction, useLoad } from '../ui.jsx';

// The advisor's rates, for every member: inflation (used on the new screens
// when a member's Nomad Money phone hasn't sent its own) and FX rates
// (kept on record here for now; nothing converts with them yet). Saving the
// same date again corrects it. Every save is in the change log.

function AddRate({ kind, onClose, onSaved }) {
  const isFx = kind === 'fx';
  const [form, setForm] = useState({ currency: 'USD', value: '', asOf: todayKampala(), source: '' });
  const action = useAction();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const value = Number(form.value);
  const submit = async (e) => {
    e.preventDefault();
    const body = isFx
      ? { kind: 'fx', currency: form.currency.trim().toUpperCase(), ugxPerUnit: value, asOf: form.asOf, source: form.source.trim() || undefined }
      : { kind: 'inflation', ratePct: value, asOf: form.asOf, source: form.source.trim() || undefined };
    if (await action.run(() => admin('rates', { method: 'POST', body }))) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal title={isFx ? 'Add an FX rate' : 'Add an inflation rate'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        {isFx && (
          <Field label="Currency" hint="Three letters, e.g. USD, KES, EUR">
            <input value={form.currency} onChange={set('currency')} maxLength={3} required />
          </Field>
        )}
        <Field label={isFx ? 'UGX for one unit' : 'Inflation (% a year)'}>
          <input inputMode="decimal" value={form.value} onChange={set('value')} required autoFocus />
        </Field>
        <Field label="As of">
          <input type="date" value={form.asOf} onChange={set('asOf')} required />
        </Field>
        <Field label="Source" hint="e.g. UBOS, Bank of Uganda">
          <input value={form.source} onChange={set('source')} />
        </Field>
        <div className="form-actions">
          <Result action={action} />
          <Btn variant="outline" onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" disabled={action.busy || !Number.isFinite(value) || form.value === ''}>
            Save
          </Btn>
        </div>
      </form>
    </Modal>
  );
}

export default function Rates() {
  const [modal, setModal] = useState(null);
  const { data, error, reload } = useLoad(() => admin('rates'), []);
  const body = () => {
    if (error && !data) return <LoadError error={error} onRetry={reload} />;
    if (!data) return <Loading />;
    return (
      <div className="grid-2">
        <Panel title="Inflation" flush actions={<Btn size="sm" onClick={() => setModal('inflation')}>Add rate</Btn>}>
          {data.inflation.length === 0 ? (
            <Empty>None on record. The new screens use a member&rsquo;s own rate from Nomad Money, then this one, then 5%.</Empty>
          ) : (
            <table className="data">
              <tbody>
                {data.inflation.map((r, i) => (
                  <tr key={r.asOf}>
                    <td>
                      <div className="cell-title">{day(r.asOf)}{i === 0 && ' · in use'}</div>
                      <div className="cell-sub">{r.source || '—'}</div>
                    </td>
                    <td className="num">{r.ratePct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel title="FX rates" flush actions={<Btn size="sm" onClick={() => setModal('fx')}>Add rate</Btn>}>
          {data.fx.length === 0 ? (
            <Empty>None on record.</Empty>
          ) : (
            <table className="data">
              <tbody>
                {data.fx.map((r) => (
                  <tr key={`${r.currency}-${r.asOf}`}>
                    <td>
                      <div className="cell-title">{r.currency}</div>
                      <div className="cell-sub">{day(r.asOf)} · {r.source || '—'}</div>
                    </td>
                    <td className="num">UGX {r.ugxPerUnit.toLocaleString('en-UG')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    );
  };
  return (
    <Page title="Rates" subtitle="Inflation and exchange rates the advisor keeps on record for all members.">
      <Notice tone="info">FX rates are kept on record only for now. Nothing in the member apps converts with them yet.</Notice>
      {body()}
      {modal && <AddRate kind={modal} onClose={() => setModal(null)} onSaved={reload} />}
    </Page>
  );
}
