import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api('/me')
      .then((data) => setUser(data.user))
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

  const login = useCallback(async (identifier, password) => {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { identifier, password },
    });
    setUser(data.user);
    return data.user;
  }, []);

  // ---- Worker sign-in by mobile code -------------------------------------
  const requestCode = useCallback(
    (phone, name) => api('/auth/otp/request', { method: 'POST', body: { phone, name } }),
    []
  );

  const verifyCode = useCallback(async (phone, code) => {
    const data = await api('/auth/otp/verify', { method: 'POST', body: { phone, code } });
    if (data.user) setUser(data.user);
    return data;
  }, []);

  const setPassword = useCallback(async (setupToken, password) => {
    const data = await api('/auth/password', { method: 'POST', body: { setupToken, password } });
    setUser(data.user);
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
    <AuthContext.Provider value={{ user, loading, login, logout, requestCode, verifyCode, setPassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
