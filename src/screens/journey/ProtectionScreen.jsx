import { Loading } from '../../components/ScreenState';
import { Eyebrow, InkBackHeader, SoftCard, Tag } from '../../components/ui';
import { useDesignFigures } from '../../hooks/useDesignFigures';
import { useMoney } from '../../hooks/useMoney';
import { useAppState } from '../../state/AppStateContext';
import { useStage } from '../../state/StageContext';
import { protection } from '../../utils/designDocuments';
import { formatMonthYear } from '../../utils/format';
import { compactMinor } from './format';

const muted = { fontWeight: 300, fontSize: 11, lineHeight: 1.5, color: 'var(--text-body)' };
const warn = 'var(--accent-clay)';
const FREQ = { monthly: 'a month', quarterly: 'a quarter', yearly: 'a year', once: 'once' };

function Row({ label, note, noteColor, value, valueColor, tag }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 0', borderTop: '1px solid var(--surface-panel)', fontSize: 13 }}>
      <div style={{ flex: 1 }}>
        <div style={{ color: 'var(--text-heading)' }}>{label}</div>
        {note && <div style={{ ...muted, marginTop: 2, color: noteColor ?? muted.color }}>{note}</div>}
      </div>
      {tag}
      <div style={{ minWidth: 70, textAlign: 'right', fontWeight: 500, color: valueColor ?? 'var(--text-heading)' }}>{value}</div>
    </div>
  );
}

/**
 * Protection (Dec 2026 design preview): the policies his Nomad Money phone
 * keeps, read-only, and who Nomad holds as his nominee (the next of kin on
 * his profile), and the loans he guarantees as his advisor entered them.
 * Dependents and the advisor review have no record in Nomad yet, so they say
 * so rather than show a made-up figure.
 */
export default function ProtectionScreen() {
  const { user } = useAppState();
  const { stage } = useStage();
  const design = useDesignFigures();
  const money = useMoney();
  if (design.status === 'loading') return <Loading />;

  const p = protection({ phone: design.phone, user, advisor: design.advisor });
  const amount = (minor) => (money.hidden ? money.fmt(0) : compactMinor(minor));

  return (
    <div style={{ paddingBottom: 28 }}>
      <InkBackHeader stageId={stage.id} title="PROTECTION" to="/home" note="Reviewed with your advisor once a year" />
      <div style={{ padding: '16px 22px 0', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {p.gaps.length > 0 ? (
          <SoftCard style={{ boxShadow: `inset 0 0 0 1px ${warn}` }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: warn }}>{p.gaps.length === 1 ? '1 gap to close' : `${p.gaps.length} gaps to close`}</div>
            <div style={{ ...muted, marginTop: 2 }}>{p.gaps.join(' · ')}</div>
          </SoftCard>
        ) : p.known ? (
          <SoftCard>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-green)' }}>No gaps on record</div>
            <div style={{ ...muted, marginTop: 2 }}>Life and health cover are on record and your nominee is set.</div>
          </SoftCard>
        ) : null}

        <SoftCard>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Eyebrow>Policies</Eyebrow>
            {p.yearlyPremiumMinor > 0 && <div style={{ fontSize: 11, color: 'var(--text-body)' }}>{amount(p.yearlyPremiumMinor)} a year in premiums</div>}
          </div>
          <div style={{ marginTop: 6 }}>
            {!p.known && <div style={{ ...muted, paddingTop: 4 }}>Your policies live in Nomad Money. Once your phone syncs, they show here.</div>}
            {p.policies.map((pol) => (
              <Row
                key={`${pol.name}-${pol.insurer}`}
                label={pol.insurer ? `${pol.name} · ${pol.insurer}` : pol.name}
                note={[
                  pol.premiumMinor > 0 ? `${amount(pol.premiumMinor)} ${FREQ[pol.freq] ?? ''}` : null,
                  pol.renews ? `${pol.lapsed ? 'Lapsed' : 'Renews'} ${formatMonthYear(pol.renews)}` : null,
                ].filter(Boolean).join(' · ')}
                noteColor={pol.lapsed || pol.renewsSoon ? warn : undefined}
                tag={<Tag>MONEY</Tag>}
                value={pol.coverMinor > 0 ? amount(pol.coverMinor) : '—'}
              />
            ))}
            {p.known && !p.hasLife && <Row label="Life cover" note="Not on record" noteColor={warn} value="—" valueColor="var(--text-body)" />}
            {p.known && !p.hasHealth && <Row label="Health cover" note="Not on record" noteColor={warn} value="—" valueColor="var(--text-body)" />}
          </div>
        </SoftCard>

        <SoftCard>
          <Eyebrow>People and promises</Eyebrow>
          <div style={{ marginTop: 6 }}>
            <Row
              label="Nominee on Nomad holdings"
              note={p.nominee ? 'Your next of kin on your profile' : 'Ask Nomad to add your next of kin'}
              value={p.nominee ? p.nominee.name : 'Not set'}
              valueColor={p.nominee ? undefined : warn}
            />
            <Row label="Dependents" note="Not recorded in Nomad yet" value="—" valueColor="var(--text-body)" />
            {p.guarantees.length === 0 && <Row label="Loans you guarantee" note="Shown here, not in net worth · none on record" value="—" valueColor="var(--text-body)" />}
            {p.guarantees.map((g) => (
              <Row
                key={g.id}
                label={`You guarantee ${g.borrower}`}
                note={['Not in net worth', g.lender ? `with ${g.lender}` : null, g.endDate ? `until ${formatMonthYear(g.endDate)}` : null].filter(Boolean).join(' · ')}
                value={amount(g.amountMinor)}
              />
            ))}
          </div>
        </SoftCard>

        <SoftCard>
          <Eyebrow>Advisor review</Eyebrow>
          <div style={{ marginTop: 6 }}>
            <Row label="Last review" value="Not yet" valueColor="var(--text-body)" />
          </div>
          <div style={{ ...muted, marginTop: 8 }}>Your advisor confirms what is on record and notes how complete it is. Nothing here changes your figures.</div>
        </SoftCard>
      </div>
    </div>
  );
}
