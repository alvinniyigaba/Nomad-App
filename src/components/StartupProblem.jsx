import { useState } from 'react';
import NomadLogo from './ds/NomadLogo';
import { useAppState } from '../state/AppStateContext';

/**
 * Shown when the app couldn't find out whether this device is signed in
 * (no connection, the server too slow or failing). Says why and offers to
 * try again, instead of leaving a blank loading screen up.
 */
export default function StartupProblem() {
  const { startupError, retryStartup } = useAppState();
  const [trying, setTrying] = useState(false);

  async function retry() {
    setTrying(true);
    await retryStartup();
    setTrying(false);
  }

  return (
    <div role="alert" style={{ position: 'fixed', inset: 0, background: 'var(--surface-ink)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '0 32px', textAlign: 'center', color: 'var(--text-on-ink)' }}>
      <NomadLogo brand="group" layout="stacked" theme="ink" size={22} />
      <div style={{ marginTop: 30, fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: 18, letterSpacing: '0.06em' }}>Couldn’t reach Nomad</div>
      <div style={{ marginTop: 10, maxWidth: 320, fontWeight: 300, fontSize: 13, lineHeight: 1.6, color: 'var(--text-on-ink-body)' }}>
        {startupError || 'Something went wrong while opening the app.'} Check your connection and try again.
      </div>
      <button
        type="button"
        onClick={retry}
        disabled={trying}
        style={{ marginTop: 24, minHeight: 46, padding: '0 28px', borderRadius: 23, border: 'none', cursor: 'pointer', background: 'var(--ochre-gold)', color: 'var(--earth-900, #2b2118)', fontFamily: 'var(--font-sans)', fontWeight: 600, fontSize: 14, opacity: trying ? 0.6 : 1 }}
      >
        {trying ? 'Trying…' : 'Try again'}
      </button>
    </div>
  );
}
