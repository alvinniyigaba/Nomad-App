import { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';

const AppStateContext = createContext(null);

const HIDE_BALANCES_KEY = 'nomad.hideBalances';

// Remembered per device. Storage can be unavailable (private browsing,
// blocked site data), so every read and write is allowed to fail quietly.
function readHideBalances() {
  try {
    return window.localStorage.getItem(HIDE_BALANCES_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHideBalances(hidden) {
  try {
    window.localStorage.setItem(HIDE_BALANCES_KEY, hidden ? '1' : '0');
  } catch {
    // Not saved; the setting still applies until the app is closed.
  }
}

async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export function AppStateProvider({ children }) {
  // 'loading' | 'unreachable' | 'anon' | 'needsPin' | 'authenticated'
  const [authStatus, setAuthStatus] = useState('loading');
  // Why the sign-in check couldn't be made, when authStatus is 'unreachable'.
  const [startupError, setStartupError] = useState('');
  const [user, setUser] = useState(null);

  const [wd, setWd] = useState(45000);
  const [dest, setDest] = useState('mpesa');
  const [emailStatements, setEmailStatements] = useState(true);
  const [faceId, setFaceId] = useState(true);
  const [push, setPush] = useState(true);
  const [balancesHidden, setBalancesHidden] = useState(readHideBalances);

  const toggleBalancesHidden = useCallback(() => {
    setBalancesHidden((v) => {
      writeHideBalances(!v);
      return !v;
    });
  }, []);

  const refreshSession = useCallback(async () => {
    // The app can't show anything until it knows whether this device is
    // signed in, so this check must always end: give up after 15 seconds,
    // and on any failure say so with a way to try again, rather than leave
    // the loading screen up for good.
    // A plain AbortController rather than AbortSignal.timeout, which older
    // phones (iOS 15 and earlier) don't have.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let data;
    try {
      const res = await fetch('/api/auth/session', { signal: controller.signal, cache: 'no-store' });
      if (res.status >= 500) throw new Error(`Nomad’s server had a problem (error ${res.status}).`);
      data = await res.json();
    } catch (err) {
      const reason =
        err?.name === 'AbortError'
          ? 'Nomad took too long to answer.'
          : navigator.onLine === false
            ? 'This device is offline.'
            : err instanceof SyntaxError
              ? 'Nomad gave an answer the app couldn’t read.'
              : err instanceof TypeError
                ? 'Nomad couldn’t be reached.'
                : err?.message || 'Nomad couldn’t be reached.';
      console.error('[nomad] sign-in check failed:', err);
      setStartupError(reason);
      setAuthStatus('unreachable');
      return { authenticated: false, error: reason };
    } finally {
      clearTimeout(timer);
    }
    setStartupError('');
    if (!data.authenticated) {
      setAuthStatus('anon');
      setUser(null);
    } else if (data.requiresPin) {
      setAuthStatus('needsPin');
      setUser(data.user);
    } else {
      setAuthStatus('authenticated');
      setUser(data.user);
    }
    return data;
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const retryStartup = useCallback(() => {
    setAuthStatus('loading');
    return refreshSession();
  }, [refreshSession]);

  const login = useCallback(
    async (username, password) => {
      const { ok, data } = await api('/api/auth/login', { username, password });
      if (!ok) return { ok: false, error: data.error ?? 'Login failed' };
      await refreshSession();
      return { ok: true };
    },
    [refreshSession],
  );

  const verifyPin = useCallback(async (pin) => {
    const { ok, data } = await api('/api/auth/pin', { pin });
    if (!ok) {
      if (data.locked) {
        setAuthStatus('anon');
        setUser(null);
      }
      return { ok: false, locked: !!data.locked, attemptsLeft: data.attemptsLeft };
    }
    setAuthStatus('authenticated');
    return { ok: true };
  }, []);

  const lockApp = useCallback(async () => {
    await api('/api/auth/lock');
    setAuthStatus('needsPin');
  }, []);

  const signOut = useCallback(async () => {
    await api('/api/auth/lock', { signOut: true });
    setUser(null);
    setAuthStatus('anon');
  }, []);

  const value = useMemo(
    () => ({
      authStatus,
      startupError,
      retryStartup,
      user,
      login,
      verifyPin,
      lockApp,
      signOut,

      wd,
      setWd,
      dest,
      setDest,

      emailStatements,
      toggleEmailStatements: () => setEmailStatements((v) => !v),
      faceId,
      toggleFaceId: () => setFaceId((v) => !v),
      push,
      togglePush: () => setPush((v) => !v),

      balancesHidden,
      toggleBalancesHidden,
    }),
    [authStatus, startupError, retryStartup, user, login, verifyPin, lockApp, signOut, wd, dest, emailStatements, faceId, push, balancesHidden, toggleBalancesHidden],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used within AppStateProvider');
  return ctx;
}
