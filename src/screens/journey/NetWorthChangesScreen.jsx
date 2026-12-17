import { useState } from 'react';
import { ErrorState, Loading } from '../../components/ScreenState';
import { Eyebrow, InkBackHeader, Segmented, SoftCard } from '../../components/ui';
import { HOME_CURRENCY } from '../../config/journeyRules';
import { useDesignFigures } from '../../hooks/useDesignFigures';
import { useMoney } from '../../hooks/useMoney';
import { useStatement } from '../../hooks/useStatement';
import { useStage } from '../../state/StageContext';
import { planRules } from '../../utils/designFigures';
import { statementOfChanges } from '../../utils/designDocuments';
import { formatDayMonth, fromMinor } from '../../utils/format';

const muted = { fontWeight: 300, fontSize: 11, lineHeight: 1.5, color: 'var(--text-body)' };
const big = { fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 22, color: 'var(--text-heading)' };
const pct = (r) => `${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%`;

/** The day before an exclusive end date, for "to 17 December". */
function lastDay(to) {
  const d = new Date(`${to}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * How net worth with Nomad changed over a calendar year (Dec 2026 design
 * preview): opening, money added, interest, investment gains, anything the
 * records don't explain, and closing. Covers Nomad accounts and
 * Nomad-managed investments, the parts with history.
 */
export default function NetWorthChangesScreen() {
  const thisYear = new Date().getUTCFullYear();
  const [year, setYear] = useState(thisYear);
  const { stage } = useStage();
  const money = useMoney();
  const design = useDesignFigures();
  const st = useStatement(year);

  const header = <InkBackHeader stageId={stage.id} title="NET WORTH CHANGES" to="/statements" note={`Statement for ${year} · Nomad accounts and investments`} />;
  if (st.status === 'loading' || design.status === 'loading') return <>{header}<Loading /></>;
  if (st.status === 'error') return <>{header}<ErrorState message={st.error} onRetry={st.refetch} /></>;

  const d = st.data;
  const s = statementOfChanges({ ...d, inflationPct: planRules(design.phone, design.advisor).inflationPct });
  const amt = (minor, sign = false) => {
    if (money.hidden) return money.fmt(0);
    const v = money.fmt(fromMinor(Math.abs(minor)));
    return sign && minor !== 0 ? `${minor < 0 ? '−' : '+'}${v}` : (minor < 0 ? `−${v}` : v);
  };
  const end = lastDay(d.to);

  return (
    <div style={{ paddingBottom: 28 }}>
      {header}
      <div style={{ padding: '16px 22px 0', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ alignSelf: 'flex-start', background: 'var(--surface-ink)', borderRadius: 21 }}>
          <Segmented
            label="Pick the year"
            value={String(year)}
            onChange={(v) => setYear(Number(v))}
            options={[thisYear - 1, thisYear].map((y) => ({ value: String(y), label: String(y) }))}
          />
        </div>

        <SoftCard>
          <Eyebrow>
            Statement · 1 Jan – {formatDayMonth(end)} {year} · {HOME_CURRENCY}
          </Eyebrow>
          <div style={{ ...big, fontSize: 19, marginTop: 4 }}>How your net worth changed</div>
          <div style={{ marginTop: 8 }}>
            <Line label="Opening net worth, 1 Jan" value={amt(s.openingMinor)} />
            {s.lines.map((l) => (
              <Line
                key={l.key}
                label={l.label}
                note={l.key === 'gains' && l.returnPct != null ? `${(l.returnPct * 100).toFixed(1)}% · ${(l.realReturnPct * 100).toFixed(1)}% after inflation` : l.note}
                warn={l.warn}
                value={amt(l.valueMinor, true)}
                positive={!l.warn && l.valueMinor > 0}
              />
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 12, borderTop: '1px solid var(--surface-panel)' }}>
              <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-heading)' }}>{d.full ? 'Closing net worth, 31 Dec' : `Net worth, ${formatDayMonth(end)}`}</span>
              <span style={{ ...big, fontSize: 19, color: 'var(--ink-green)' }}>{amt(s.closingMinor)}</span>
            </div>
          </div>
        </SoftCard>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          <SoftCard padding="14px 16px">
            <Eyebrow>Growth</Eyebrow>
            <div style={{ ...big, marginTop: 4 }}>{s.growth == null ? '—' : pct(s.growth)}</div>
            <div style={muted}>{s.growth == null ? 'Nothing on record on 1 Jan' : `${pct(s.realGrowth)} after ${s.inflationPct}% inflation`}</div>
          </SoftCard>
          <SoftCard padding="14px 16px">
            <Eyebrow>From saving</Eyebrow>
            <div style={{ ...big, marginTop: 4 }}>{s.fromSaving == null ? '—' : `${Math.round(s.fromSaving * 100)}%`}</div>
            <div style={muted}>{s.fromSaving == null ? 'Shown when net worth rose' : 'of the rise · rest from returns'}</div>
          </SoftCard>
        </div>

        <div style={muted}>
          Only Nomad accounts and investments Nomad manages have a history, so this statement covers those. Money outside Nomad, holdings Nomad doesn’t manage and private loans aren’t in it yet. Borrowing changes both sides equally and is not a line here.
        </div>
      </div>
    </div>
  );
}

function Line({ label, note, value, warn, positive }) {
  const color = warn ? 'var(--accent-clay)' : positive ? 'var(--success)' : 'var(--text-heading)';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 0', borderTop: '1px solid var(--surface-panel)', fontSize: 13 }}>
      <div style={{ flex: 1 }}>
        <div style={{ color: 'var(--text-heading)' }}>{label}</div>
        {note && <div style={{ ...muted, marginTop: 2, color: warn ? 'var(--accent-clay)' : muted.color }}>{note}</div>}
      </div>
      <div style={{ textAlign: 'right', fontWeight: 500, color }}>{value}</div>
    </div>
  );
}
