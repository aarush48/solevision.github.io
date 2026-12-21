import React, { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useAuth } from '../auth';
import { Brand } from '../components/Logo';
import { Icon } from '../components/Icons';
import { api } from '../api';

export function Login() {
  const { t, toggleLang } = useI18n();
  const { user, login, ready } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as any;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDemo, setShowDemo] = useState(false);

  React.useEffect(() => {
    api<{ seed_admin?: boolean }>('/api/auth/me')
      .then((r) => setShowDemo(!!r.seed_admin))
      .catch(() => {});
  }, []);

  if (ready && user) return <Navigate to={loc.state?.from || '/'} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
      nav(loc.state?.from || '/', { replace: true });
    } catch (err: any) {
      setError(err?.message || t('login.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <section className="auth-hero">
        <div className="col gap-lg">
          <div className="row" style={{ gap: 12 }}>
            <div className="brand-mark">
              <Icon name="cube" size={22} />
            </div>
            <div>
              <div className="brand-name" style={{ fontSize: '1.15rem' }}>
                {t('app.name')}
              </div>
              <div className="brand-company">{t('app.tagline')}</div>
            </div>
          </div>
          <div className="col">
            <span className="pill" style={{ width: 'fit-content' }}>
              <Icon name="spark" size={13} /> {t('login.badge')}
            </span>
            <h1>{t('login.heroTitle')}</h1>
            <p>{t('login.heroText')}</p>
          </div>
          <img className="auth-art" src="/sole-hero.jpg" alt="" />
        </div>
        <div className="auth-features">
          {(['camera', 'cube', 'shield'] as const).map((ico, i) => (
            <div className="auth-feature" key={ico}>
              <div className="ico">
                <Icon name={ico} size={18} />
              </div>
              {t(`login.feature${i + 1}`)}
            </div>
          ))}
        </div>
      </section>

      <section className="auth-panel">
        <form className="auth-card" onSubmit={submit}>
          <div className="row between">
            <Brand companyName={t('app.name')} companyTagline={t('app.tagline')} light />
            <button type="button" className="btn btn-sm" onClick={toggleLang}>
              <Icon name="globe" size={15} /> {t('common.lang')}
            </button>
          </div>
          <div>
            <h1 style={{ fontSize: '1.6rem' }}>{t('login.title')}</h1>
            <p className="muted" style={{ marginTop: 4 }}>
              {t('login.subtitle')}
            </p>
          </div>
          {error && (
            <div className="alert error" role="alert">
              <Icon name="alert" size={18} /> {error}
            </div>
          )}
          <div className="field">
            <label htmlFor="login-email">{t('login.email')}</label>
            <input id="login-email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="login-password">{t('login.password')}</label>
            <input
              id="login-password"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
            {busy ? t('login.submitting') : t('login.submit')}
            {!busy && <Icon name="chevronRight" size={18} />}
          </button>
          {showDemo && (
            <div className="alert info small">
              <Icon name="info" size={18} />
              <div>
                {t('login.demo')}
                <br />
                <span className="mono">admin@solevision.local</span> / <span className="mono">solevision123</span>
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
