// Sections of the Dec 2026 design that sit on the existing journey screens
// for members in the design preview (user.features.design). They add to the
// screens rather than replace them, so the rest of each screen stays as it is.
import { useNavigate } from 'react-router-dom';
import { Eyebrow, RouteBar, SoftCard, Tag } from '../../components/ui';
import { HOME_CURRENCY } from '../../config/journeyRules';
import { formatMonthYear, fromMinor } from '../../utils/format';
import { compactMinor, percent } from './format';

const muted = { fontWeight: 300, fontSize: 11, lineHeight: 1.5, color: 'var(--text-body)' };
const big = { fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 24, color: 'var(--text-heading)' };

const FREEDOM_WHY = {
  no_costs: 'Your monthly costs aren’t on record yet, so there’s no date to work out.',
  no_yield: 'Your investments don’t show any income yet, so there’s no date to work out.',
  no_savings: 'Nothing is invested or being kept each month yet, so there’s no date to work out.',
  beyond_50_years: 'At today’s pace it’s more than 50 years away.',
};

/** Home: how far passive income covers costs, and when it should cover them all. */
export function FreedomCard({ figures }) {
  const navigate = useNavigate();
  const { independencePct, freedom, inflationPct, usesPhone } = figures;
  const reached = freedom.months === 0;
  return (
    <SoftCard onClick={() => navigate('/journey')}>
      <Eyebrow>Independence</Eyebrow>
      <div style={{ marginTop: 4, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ ...big, fontSize: 32 }}>{independencePct == null ? '—' : `${independencePct}%`}</div>
        {freedom.date && <div style={{ fontWeight: 500, fontSize: 13, color: 'var(--text-heading)' }}>Freedom · {formatMonthYear(freedom.date)}</div>}
      </div>
      <div style={muted}>{independencePct == null ? 'Your monthly costs aren’t on record yet.' : `Passive income covers ${independencePct}% of your monthly costs.`}</div>
      <div style={{ marginTop: 12 }}>
        <RouteBar value={(independencePct ?? 0) / 100} />
      </div>
      <div style={{ ...muted, marginTop: 8 }}>
        {reached
          ? 'Your passive income already covers your costs.'
          : freedom.date
            ? `After ${inflationPct}% inflation${usesPhone ? ', adding what Nomad Money says you kept last month' : ''}. A projection from today’s figures, not a promise.`
            : FREEDOM_WHY[freedom.reason]}
      </div>
    </SoftCard>
  );
}

/** Home: net worth with what he can reach now against what is locked away, then runway. */
export function NetWorthCard({ sheet, runway, money }) {
  const navigate = useNavigate();
  const share = sheet.availableShare ?? 0;
  return (
    <SoftCard onClick={() => navigate('/balance-sheet')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <Eyebrow>Net worth · {HOME_CURRENCY}</Eyebrow>
        {sheet.netWorthChange != null && (
          <div style={{ fontSize: 11, color: 'var(--text-body)' }}>
            {sheet.netWorthChange >= 0 ? '+' : ''}{(sheet.netWorthChange * 100).toFixed(1)}% vs {formatMonthYear(sheet.asOf)}
          </div>
        )}
      </div>
      <div style={{ ...big, marginTop: 4 }}>{money.hidden ? money.fmt(0) : money.fmt(fromMinor(sheet.totals.netWorthMinor))}</div>
      <div style={{ marginTop: 10, height: 8, borderRadius: 4, background: 'var(--sand-line)', overflow: 'hidden' }}>
        <div style={{ width: `${Math.round(share * 100)}%`, height: '100%', background: 'var(--ink-green)' }} />
      </div>
      <div style={{ ...muted, marginTop: 6, display: 'flex', justifyContent: 'space-between' }}>
        <span>Available now {money.hidden ? money.fmt(0) : compactMinor(sheet.availableMinor)}</span>
        <span>Locked {money.hidden ? money.fmt(0) : compactMinor(sheet.lockedMinor)}</span>
      </div>
      <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--surface-panel)', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div>
          <Eyebrow>Runway</Eyebrow>
          <div style={muted}>{sheet.phoneKnown ? 'Liquid fund and cash outside Nomad' : 'Liquid fund'}</div>
        </div>
        <div style={{ ...big, fontSize: 20 }}>{runway == null ? '—' : `${Math.floor(runway * 10) / 10} mo`}</div>
      </div>
    </SoftCard>
  );
}

/** Home: the phone's figures, read-only, so each figure has one owner. */
export function FromNomadMoneyCard({ card, money }) {
  const row = (label, value) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid var(--surface-panel)', fontSize: 13 }}>
      <span style={{ color: 'var(--text-heading)' }}>{label}</span>
      <span style={{ fontWeight: 500, color: 'var(--text-heading)' }}>{value}</span>
    </div>
  );
  const amount = (minor) => (minor == null ? '—' : money.fmt(fromMinor(minor)));
  if (!card) {
    return (
      <SoftCard>
        <Eyebrow>From Nomad Money</Eyebrow>
        <div style={{ ...muted, marginTop: 6 }}>Link your Nomad Money phone and your core costs, savings rate and the money you hold outside Nomad show here, read-only.</div>
      </SoftCard>
    );
  }
  return (
    <SoftCard>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Eyebrow>From Nomad Money</Eyebrow>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Read-only{card.period ? ` · ${formatMonthYear(card.period)}` : ''}</div>
      </div>
      <div style={{ marginTop: 6 }}>
        {row('Core monthly costs', amount(card.coreCostsMinor))}
        {row('Savings rate', card.savingsRatePct == null ? '—' : `${card.savingsRatePct}%`)}
        {row('Cash outside Nomad', amount(card.cashOutsideMinor))}
        {row('Overdrafts and cards', amount(card.shortDebtMinor))}
      </div>
      <div style={{ ...muted, marginTop: 6 }}>Change these in Nomad Money. It sends totals only, never your entries.</div>
    </SoftCard>
  );
}

const SOURCE = {
  auto: <Tag>AUTO</Tag>,
  nomad: <Tag color="var(--accent-clay)">NOMAD</Tag>,
  phone: <Tag color="var(--text-muted)">MONEY</Tag>,
};

/** Balance sheet: tiles, then current and fixed assets and debts with a year-ago column. */
export function DesignBalanceSheet({ sheet, money }) {
  const amount = (minor) => (minor == null ? '—' : money.hidden ? money.fmt(0) : compactMinor(minor));
  const prior = sheet.asOf ? formatMonthYear(sheet.asOf) : null;
  const head = (title) => (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, paddingTop: 14 }}>
      <div style={{ flex: 1 }}><Eyebrow>{title}</Eyebrow></div>
      <div style={{ minWidth: 64, textAlign: 'right', fontSize: 10, letterSpacing: '0.12em', color: 'var(--text-muted)' }}>NOW</div>
      {prior && <div style={{ minWidth: 64, textAlign: 'right', fontSize: 10, letterSpacing: '0.12em', color: 'var(--text-muted)' }}>{prior.toUpperCase()}</div>}
    </div>
  );
  const row = (l) => (
    <div key={l.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderTop: '1px solid var(--surface-panel)', fontSize: 13 }}>
      <div style={{ flex: 1 }}>
        <div style={{ color: 'var(--text-heading)' }}>{l.label}</div>
        {l.note && <div style={muted}>{l.note}</div>}
      </div>
      {SOURCE[l.source]}
      <div style={{ minWidth: 64, textAlign: 'right', fontWeight: 500, color: 'var(--text-heading)' }}>{amount(l.valueMinor)}</div>
      {prior && <div style={{ minWidth: 64, textAlign: 'right', color: 'var(--text-body)' }}>{amount(l.priorMinor)}</div>}
    </div>
  );
  const total = (label, now, then) => (
    <div style={{ display: 'flex', gap: 10, padding: '9px 0', borderTop: '1.5px solid var(--sand-line)', fontSize: 13, fontWeight: 600, color: 'var(--text-heading)' }}>
      <div style={{ flex: 1 }}>{label}</div>
      <div style={{ minWidth: 64, textAlign: 'right' }}>{amount(now)}</div>
      {prior && <div style={{ minWidth: 64, textAlign: 'right' }}>{amount(then)}</div>}
    </div>
  );
  const { totals } = sheet;
  const tile = (label, value) => (
    <div>
      <div style={{ fontWeight: 600, fontSize: 10, letterSpacing: '0.18em' }}>{label}</div>
      <div style={{ marginTop: 4, fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 20 }}>{value}</div>
    </div>
  );
  return (
    <>
      <div style={{ background: 'var(--surface-ink)', color: 'var(--text-on-ink)', borderRadius: 20, padding: '16px 20px', display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        {tile('NET WORTH', amount(totals.netWorthMinor))}
        {tile('DEBT / ASSETS', sheet.debtToAssets == null ? '—' : percent(sheet.debtToAssets))}
        {tile('AVAILABLE', sheet.availableShare == null ? '—' : percent(sheet.availableShare))}
      </div>
      <SoftCard>
        {head('Current assets')}
        {sheet.current.map(row)}
        {head('Fixed assets')}
        {sheet.fixed.map(row)}
        {sheet.pensionMissing && (
          <div style={{ margin: '6px 0', padding: '9px 12px', border: '1.5px dashed var(--sand-line)', borderRadius: 12, ...muted }}>
            Pension (NSSF): not on record yet. Send Nomad your latest statement and it shows here.
          </div>
        )}
        {total('Total assets', totals.assetsMinor, totals.priorAssetsMinor)}
        {head('Debts')}
        {[...sheet.shortDebt, ...sheet.longDebt].map(row)}
        {sheet.shortDebt.length + sheet.longDebt.length === 0 && <div style={{ ...muted, padding: '9px 0', borderTop: '1px solid var(--surface-panel)' }}>Nothing on record.</div>}
        {total('Total debts', totals.debtMinor, totals.priorDebtMinor)}
        {total('Net worth', totals.netWorthMinor, totals.priorNetWorthMinor)}
      </SoftCard>
      <div style={muted}>
        {sheet.phoneKnown ? 'Lines marked MONEY come from Nomad Money, which sends totals only, never entries. ' : 'Link Nomad Money to add the cash and debts you hold outside Nomad. '}
        {prior ? `A dash in the ${prior} column means that figure keeps no history yet, so there’s nothing honest to compare.` : ''}
      </div>
    </>
  );
}

/** Goals: the plan's three rules and where he stands on each. */
export function PlanRulesCard({ checks }) {
  const tone = (met) => (met == null ? 'var(--text-muted)' : met ? 'var(--ink-green)' : 'var(--accent-clay)');
  return (
    <SoftCard>
      <Eyebrow>Your plan’s rules</Eyebrow>
      <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        {checks.map((c) => (
          <div key={c.key}>
            <div style={{ fontWeight: 600, fontSize: 10, letterSpacing: '0.18em', color: 'var(--text-muted)' }}>{c.label.toUpperCase()}</div>
            <div style={{ marginTop: 4, fontWeight: 600, fontSize: 15, color: 'var(--text-heading)' }}>{c.target}</div>
            <div style={{ marginTop: 2, fontSize: 11, color: tone(c.met) }}>{c.actual ?? 'No figure yet'}</div>
          </div>
        ))}
      </div>
      <div style={{ ...muted, marginTop: 10 }}>Set these in Nomad Money’s Preferences. Giving comes from Nomad Money; buffer and debt from your balance sheet.</div>
    </SoftCard>
  );
}

/** Home: a line on protection, opening the Protection screen. */
export function ProtectionCard({ gaps }) {
  const navigate = useNavigate();
  return (
    <SoftCard onClick={() => navigate('/protection')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <Eyebrow>Protection</Eyebrow>
        <div style={{ fontWeight: 500, fontSize: 13, color: gaps.length ? 'var(--accent-clay)' : 'var(--ink-green)' }}>
          {gaps.length === 0 ? 'No gaps on record' : gaps.length === 1 ? '1 gap to close' : `${gaps.length} gaps to close`}
        </div>
      </div>
      <div style={{ ...muted, marginTop: 4 }}>{gaps.length ? gaps.join(' · ') : 'Your policies and nominee, reviewed with your advisor once a year.'}</div>
    </SoftCard>
  );
}
