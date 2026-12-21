import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, User } from '../api';
import { useI18n } from '../i18n';
import { useAuth } from '../auth';
import { Icon } from '../components/Icons';
import { useToast } from '../components/Toast';

export function Settings() {
  const { t, lang, setLang } = useI18n();
  const { user, company, setCompany } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';

  const [brand, setBrand] = useState({ company_name: company.company_name, company_tagline: company.company_tagline, company_website: company.company_website || '' });
  const [brandBusy, setBrandBusy] = useState(false);
  const [engine, setEngine] = useState<any>(null);
  const [engineBusy, setEngineBusy] = useState(false);

  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwBusy, setPwBusy] = useState(false);

  const [users, setUsers] = useState<User[]>([]);
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'employee' });
  const [userBusy, setUserBusy] = useState(false);

  const loadEngine = useCallback(async (refresh = false) => {
    setEngineBusy(true);
    try {
      const res = await api(`/api/engine/status${refresh ? '?refresh=1' : ''}`);
      setEngine(res);
    } catch (e: any) {
      toast(e.message || t('common.error'), 'error');
    } finally {
      setEngineBusy(false);
    }
  }, [t, toast]);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api<{ users: User[] }>('/api/users');
      setUsers(res.users);
    } catch {
      /* ignore */
    }
  }, [isAdmin]);

  useEffect(() => {
    loadEngine();
    loadUsers();
  }, [loadEngine, loadUsers]);

  const saveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrandBusy(true);
    try {
      const res = await api('/api/settings', { method: 'PUT', json: brand });
      setCompany(res);
      setBrand({ company_name: res.company_name, company_tagline: res.company_tagline, company_website: res.company_website || '' });
      toast(t('set.saved'), 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBrandBusy(false);
    }
  };

  const changePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwBusy(true);
    try {
      await api('/api/auth/password', { method: 'POST', json: { currentPassword: pw.current, newPassword: pw.next } });
      setPw({ current: '', next: '' });
      toast(t('set.passwordChanged'), 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setPwBusy(false);
    }
  };

  const addUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserBusy(true);
    try {
      await api('/api/users', { method: 'POST', json: newUser });
      setNewUser({ name: '', email: '', password: '', role: 'employee' });
      toast(t('set.users.added'), 'success');
      loadUsers();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setUserBusy(false);
    }
  };

  const removeUser = async (u: User) => {
    if (!window.confirm(`${t('set.users.remove')}: ${u.name} (${u.email})?`)) return;
    try {
      await api(`/api/users/${u.id}`, { method: 'DELETE' });
      loadUsers();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t('set.title')}</h1>
          <p>{t('set.sub')}</p>
        </div>
      </div>

      <div className="detail-grid">
        <div className="stack">
          <form className="card" onSubmit={saveBrand}>
            <div className="card-title">
              <div className="ico">
                <Icon name="spark" />
              </div>
              <div>
                <h2>{t('set.branding')}</h2>
                <p className="muted small">{t('set.brandingSub')}</p>
              </div>
            </div>
            {!isAdmin && (
              <div className="alert info small mb">
                <Icon name="lock" size={16} /> {t('set.adminOnly')}
              </div>
            )}
            <div className="form-grid">
              <div className="field">
                <label htmlFor="set-name">{t('set.companyName')}</label>
                <input id="set-name" className="input" value={brand.company_name} onChange={(e) => setBrand((b) => ({ ...b, company_name: e.target.value }))} disabled={!isAdmin} maxLength={80} />
              </div>
              <div className="field">
                <label htmlFor="set-tag">{t('set.tagline')}</label>
                <input id="set-tag" className="input" value={brand.company_tagline} onChange={(e) => setBrand((b) => ({ ...b, company_tagline: e.target.value }))} disabled={!isAdmin} maxLength={140} />
              </div>
              <div className="field full">
                <label htmlFor="set-web">{t('set.website')}</label>
                <input id="set-web" className="input" value={brand.company_website} onChange={(e) => setBrand((b) => ({ ...b, company_website: e.target.value }))} disabled={!isAdmin} placeholder="https://example.com" maxLength={160} />
              </div>
            </div>
            {isAdmin && (
              <div className="row mt" style={{ justifyContent: 'flex-end' }}>
                <button className="btn btn-primary" type="submit" disabled={brandBusy}>
                  <Icon name="check" size={16} /> {brandBusy ? t('common.saving') : t('set.save')}
                </button>
              </div>
            )}
          </form>

          <div className="card">
            <div className="card-title">
              <div className="ico">
                <Icon name="globe" />
              </div>
              <div>
                <h2>{t('set.language')}</h2>
                <p className="muted small">{t('set.languageSub')}</p>
              </div>
            </div>
            <div className="row wrap">
              <button className={`btn btn-lg ${lang === 'en' ? 'btn-primary' : ''}`} onClick={() => setLang('en')}>
                English
              </button>
              <button className={`btn btn-lg ${lang === 'hi' ? 'btn-primary' : ''}`} onClick={() => setLang('hi')}>
                हिंदी
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <div className="ico">
                <Icon name="lock" />
              </div>
              <div>
                <h2>{t('set.account')}</h2>
                <p className="muted small">{t('set.accountSub')}</p>
              </div>
            </div>
            <form className="form-grid" onSubmit={changePw}>
              <div className="field">
                <label htmlFor="pw-cur">{t('set.currentPassword')}</label>
                <input id="pw-cur" className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} required />
              </div>
              <div className="field">
                <label htmlFor="pw-new">{t('set.newPassword')}</label>
                <input id="pw-new" className="input" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} minLength={8} required />
              </div>
              <div className="full row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn btn-dark" type="submit" disabled={pwBusy}>
                  {pwBusy ? t('common.saving') : t('set.changePassword')}
                </button>
              </div>
            </form>
          </div>

          {isAdmin && (
            <div className="card">
              <div className="card-title">
                <div className="ico">
                  <Icon name="user" />
                </div>
                <div>
                  <h2>{t('set.users')}</h2>
                  <p className="muted small">{t('set.usersSub')}</p>
                </div>
              </div>
              <div className="col" style={{ gap: 6 }}>
                {users.map((u) => (
                  <div key={u.id} className="row between wrap" style={{ padding: '8px 0', borderBottom: '1px solid var(--slate-100)', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <strong>{u.name}</strong>
                      {u.id === user?.id && <span className="pill" style={{ marginLeft: 6, fontSize: '0.66rem', padding: '1px 7px' }}>{t('set.users.you')}</span>}
                      <div className="small muted">
                        {u.email} · {u.role === 'admin' ? t('set.users.admin') : t('set.users.employee')}
                      </div>
                    </div>
                    <button className="btn btn-sm btn-danger" onClick={() => removeUser(u)} disabled={u.id === user?.id}>
                      <Icon name="trash" size={14} /> {t('set.users.remove')}
                    </button>
                  </div>
                ))}
              </div>
              <form className="form-grid mt" onSubmit={addUser}>
                <div className="field">
                  <label>{t('set.users.name')}</label>
                  <input className="input" value={newUser.name} onChange={(e) => setNewUser((u) => ({ ...u, name: e.target.value }))} required maxLength={80} />
                </div>
                <div className="field">
                  <label>{t('set.users.email')}</label>
                  <input className="input" type="email" value={newUser.email} onChange={(e) => setNewUser((u) => ({ ...u, email: e.target.value }))} required />
                </div>
                <div className="field">
                  <label>{t('set.users.password')}</label>
                  <input className="input" type="password" autoComplete="new-password" value={newUser.password} onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))} minLength={8} required />
                </div>
                <div className="field">
                  <label>{t('set.users.role')}</label>
                  <select className="select" value={newUser.role} onChange={(e) => setNewUser((u) => ({ ...u, role: e.target.value }))}>
                    <option value="employee">{t('set.users.employee')}</option>
                    <option value="admin">{t('set.users.admin')}</option>
                  </select>
                </div>
                <div className="full row" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn btn-primary" type="submit" disabled={userBusy}>
                    <Icon name="plus" size={16} /> {userBusy ? t('common.saving') : t('set.users.add')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-title">
              <div className="ico">
                <Icon name="cube" />
              </div>
              <div>
                <h2>{t('set.engine')}</h2>
                <p className="muted small">{t('set.engineSub')}</p>
              </div>
            </div>
            {!engine ? (
              <p className="muted small">{t('common.loading')}</p>
            ) : (
              <>
                <div className={`alert ${engine.installed ? 'success' : 'warn'}`}>
                  <Icon name={engine.installed ? 'check' : 'alert'} size={18} />
                  <div>
                    <strong>{engine.installed ? t('set.engineReady') : t('set.engineMissing')}</strong>
                    {!engine.installed && engine.missing?.length > 0 && (
                      <>
                        <div className="small" style={{ marginTop: 4, fontWeight: 700 }}>
                          {t('set.engineMissingList')}:
                        </div>
                        <ul style={{ margin: '2px 0 6px', paddingLeft: 18, fontSize: '0.8rem' }}>
                          {engine.missing.map((m: string) => (
                            <li key={m}>{m}</li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                </div>
                <dl className="spec-list mt">
                  <div className="spec">
                    <dt>{t('set.engineDevice')}</dt>
                    <dd>{engine.device}</dd>
                  </div>
                  <div className="spec">
                    <dt>{t('set.engineModel')}</dt>
                    <dd>{engine.model_cached ? t('set.engineModelCached') : t('set.engineModelNotCached')}</dd>
                  </div>
                  <div className="spec">
                    <dt>{t('set.engineRembg')}</dt>
                    <dd>{engine.rembg_cached ? t('set.engineCached') : t('set.engineNotCached')}</dd>
                  </div>
                  <div className="spec">
                    <dt>{t('set.enginePython')}</dt>
                    <dd className="mono" style={{ fontSize: '0.72rem', wordBreak: 'break-all' }}>
                      {engine.python_path}
                    </dd>
                  </div>
                </dl>
                <div className="field mt">
                  <label>{t('set.engineSetup')}</label>
                  <code className="share-url" style={{ padding: '7px 10px', display: 'block' }}>
                    npm run engine:setup
                  </code>
                </div>
                <button className="btn mt" onClick={() => loadEngine(true)} disabled={engineBusy}>
                  <Icon name="refresh" size={16} /> {engineBusy ? t('common.loading') : t('set.engineRecheck')}
                </button>
              </>
            )}
          </div>

          <div className="card">
            <div className="section-title">{t('set.engineAbout')}</div>
            <p className="small muted">{t('set.engineAboutText')}</p>
            <div className="divider" />
            <div className="small muted">
              {user?.name} · {user?.email} · {user?.created_at ? fmtDate(user.created_at, lang) : ''}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
