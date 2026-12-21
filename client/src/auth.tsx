import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, User } from './api';

interface AuthCtx {
  user: User | null;
  ready: boolean;
  company: { company_name: string; company_tagline: string; company_website: string };
  seedAdmin: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setCompany: (c: { company_name: string; company_tagline: string; company_website?: string }) => void;
}

const Ctx = createContext<AuthCtx>({
  user: null,
  ready: false,
  company: { company_name: 'SoleVision AI', company_tagline: 'Photo to 3D shoe soles', company_website: '' },
  seedAdmin: false,
  refresh: async () => {},
  login: async () => {},
  logout: async () => {},
  setCompany: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [seedAdmin, setSeedAdmin] = useState(false);
  const [company, setCompanyState] = useState({ company_name: 'SoleVision AI', company_tagline: 'Photo to 3D shoe soles', company_website: '' });

  const refresh = useCallback(async () => {
    try {
      const res = await api<{ user: User | null; seed_admin?: boolean; defaults?: any }>('/api/auth/me');
      setUser(res.user);
      setSeedAdmin(!!res.seed_admin);
      if (res.defaults) {
        setCompanyState({
          company_name: res.defaults.company_name || 'SoleVision AI',
          company_tagline: res.defaults.company_tagline || '',
          company_website: res.defaults.company_website || '',
        });
      }
      if (res.user) {
        try {
          const s = await api('/api/settings');
          setCompanyState({ company_name: s.company_name, company_tagline: s.company_tagline, company_website: s.company_website || '' });
        } catch {
          /* ignore */
        }
      }
    } catch {
      setUser(null);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api<{ user: User }>('/api/auth/login', { method: 'POST', json: { email, password } });
      setUser(res.user);
      await refresh();
    },
    [refresh]
  );

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    setUser(null);
  }, []);

  const setCompany = useCallback((c: { company_name: string; company_tagline: string; company_website?: string }) => {
    setCompanyState((old) => ({ ...old, ...c }));
  }, []);

  const value = useMemo(
    () => ({ user, ready, company, seedAdmin, refresh, login, logout, setCompany }),
    [user, ready, company, seedAdmin, refresh, login, logout, setCompany]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
