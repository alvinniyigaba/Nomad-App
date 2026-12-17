import { useCallback, useEffect, useState } from 'react';
import { useAppState } from '../state/AppStateContext';

/**
 * For the Dec 2026 design preview: the balances and flows behind "How your
 * net worth changed" for one calendar year. Nothing is fetched for members
 * outside the preview.
 */
export function useStatement(year) {
  const { user } = useAppState();
  const on = Boolean(user?.features?.design);
  const [state, setState] = useState({ status: on ? 'loading' : 'off', data: null, error: null });

  const refetch = useCallback(async () => {
    if (!on) return;
    setState((s) => ({ ...s, status: 'loading', error: null }));
    try {
      const res = await fetch(`/api/journey?resource=statement&year=${encodeURIComponent(year)}`);
      if (!res.ok) throw new Error('Couldn’t load your statement');
      setState({ status: 'ready', data: await res.json(), error: null });
    } catch (err) {
      setState({ status: 'error', data: null, error: err.message });
    }
  }, [on, year]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return { on, ...state, refetch };
}
