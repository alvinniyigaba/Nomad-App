import { useCallback, useEffect, useState } from 'react';
import { useAppState } from '../state/AppStateContext';

/**
 * For the Dec 2026 design preview: what his Nomad Money phone last sent
 * (read-only here) and the balance-sheet lines that have history as they
 * stood a year ago, plus what his advisor entered (pension statements,
 * guarantees, the inflation rate, how holdings are classed). `on` is false for members outside the preview, and then
 * nothing is fetched and the screens look as they did.
 */
export function useDesignFigures() {
  const { user } = useAppState();
  const on = Boolean(user?.features?.design);
  const [state, setState] = useState({ status: on ? 'loading' : 'off', phone: null, yearAgo: null, advisor: null });

  const refetch = useCallback(async () => {
    if (!on) return;
    setState((s) => ({ ...s, status: 'loading' }));
    try {
      const res = await fetch('/api/journey?resource=figures');
      if (!res.ok) throw new Error('Failed to load your figures');
      const body = await res.json();
      setState({ status: 'ready', phone: body.phone ?? null, yearAgo: body.yearAgo ?? null, advisor: body.advisor ?? null });
    } catch {
      // The new sections are extras: without them the screen still shows the App's own figures.
      setState({ status: 'error', phone: null, yearAgo: null, advisor: null });
    }
  }, [on]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return { on, ...state, refetch };
}
