import React, { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../services/api';
import { hasPagePermission } from '../utils/pageAccess';
export { hasPagePermission } from '../utils/pageAccess';

const AuthContext = createContext();

const SESSION_KEY = 'pete_cash_user_session';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
        if (!saved) return;
        // Download entries alongside the login check; the first page reuses this request
        api.getEntries().catch(() => {});
        const res = await api.getUsers({ force: true });
        const identity = String(saved.username || saved.email || '').trim().toLowerCase();
        const current = res.users?.find(u => String(u.username || u.email || '').trim().toLowerCase() === identity);
        if (!active) return;
        if (res.success && current?.status === 'Active') {
          setUser(current);
          localStorage.setItem(SESSION_KEY, JSON.stringify(current));
        } else {
          localStorage.removeItem(SESSION_KEY);
        }
      } catch {
        if (active) localStorage.removeItem(SESSION_KEY);
      } finally {
        if (active) setLoading(false);
      }
    }
    restoreSession();
    return () => { active = false; };
  }, []);

  // Refresh sheet-managed grants while the app remains open.
  useEffect(() => {
    if (!user) return;
    let active = true;
    let refreshing = false;
    const refreshAccess = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const res = await api.getUsers({ force: true });
        if (!active || !res.success) return;
        const identity = String(user.username || user.email || '').trim().toLowerCase();
        const current = res.users?.find(account => String(account.username || account.email || '').trim().toLowerCase() === identity);
        if (!current || current.status !== 'Active') {
          setUser(null);
          localStorage.removeItem(SESSION_KEY);
        } else if (JSON.stringify(current) !== JSON.stringify(user)) {
          setUser(current);
          localStorage.setItem(SESSION_KEY, JSON.stringify(current));
        }
      } finally {
        refreshing = false;
      }
    };
    const timer = window.setInterval(() => { refreshAccess().catch(() => {}); }, 60000);
    const handleFocus = () => { refreshAccess().catch(() => {}); };
    window.addEventListener('focus', handleFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user]);

  const login = async (usernameOrEmail, password) => {
    setLoading(true);
    setAuthError(null);
    try {
      const identifier = usernameOrEmail.trim();

      const res = await api.checkUser(identifier, password);
      if (!res.success) {
        setAuthError(res.error || 'Server error checking user');
        setLoading(false);
        return false;
      }

      if (res.invalidPassword) {
        setAuthError('Access denied — Incorrect password.');
        setLoading(false);
        return false;
      }

      if (!res.exists || !res.user) {
        setAuthError('Access denied — Invalid Username or Email.');
        setLoading(false);
        return false;
      }

      if (res.user.status !== 'Active') {
        setAuthError('Access denied — Account is Inactive. Contact admin.');
        setLoading(false);
        return false;
      }

      const userData = res.user;
      setUser(userData);
      localStorage.setItem(SESSION_KEY, JSON.stringify(userData));
      setLoading(false);
      return true;
    } catch (err) {
      setAuthError('Failed to verify user credentials: ' + err.message);
      setLoading(false);
      return false;
    }
  };

  const logout = () => {
    setUser(null);
    localStorage.removeItem(SESSION_KEY);
  };

  const role = user ? user.role : null;
  const isAdmin = user ? (user.role === 'Admin' || (typeof user.role === 'string' && user.role.trim().toLowerCase() === 'admin')) : false;

  const value = {
    user,
    role,
    isAdmin,
    hasPermission: (pagePath) => hasPagePermission(user?.pageAccess, pagePath),
    loading,
    authError,
    setAuthError,
    login,
    logout
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
