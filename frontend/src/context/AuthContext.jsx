import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api } from '../api/client.js';
import { setBusinessTz } from '../lib/format.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api('/me')
      .then((data) => {
        setUser(data.user);
        setBusinessTz(data.tz);
      })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  // Any 401 from the API means the session is gone; ProtectedRoute then sends
  // the user back to /login.
  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener('cf:unauthorized', onUnauthorized);
    return () => window.removeEventListener('cf:unauthorized', onUnauthorized);
  }, []);

  // `identifier` is the username the office handed out (admins may also use
  // their email or phone number). `expectedRole` is the tab the person picked:
  // a mismatched account is refused before it can reach the app, so the login
  // screen never flashes another page on the way.
  const login = useCallback(async (identifier, password, expectedRole) => {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { identifier, password },
    });

    if (expectedRole && data.user.role !== expectedRole) {
      // Close the session we just opened, then report the mismatch.
      try {
        await api('/auth/logout', { method: 'POST' });
      } catch {
        // Nothing to clean up if the session is already gone.
      }
      throw new Error(
        expectedRole === 'admin'
          ? 'That is a worker account. Use the Worker tab to sign in.'
          : 'That is an admin account. Use the Admin tab to sign in.'
      );
    }

    setUser(data.user);
    setBusinessTz(data.tz);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // Signing out locally must always succeed, even if the token is gone.
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
