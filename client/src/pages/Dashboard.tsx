import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, Model } from '../api';
import { useI18n } from '../i18n';
import { useAuth } from '../auth';
import { Icon } from '../components/Icons';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';

interface Dash {
  total_models: number;
  ready_models: number;
  generating_models: number;
  failed_models: number;
  draft_models: number;
  total_views: number;
  active_shares: number;
  active_jobs: any[];
  recent_failures: any[];
  recent_models: Model[];
}

export function Dashboard() {
  const { t, lang } = useI18n();
  const { user, company } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [data, setData] = useState<Dash | null>(null);
  const [engine, setEngine] = useState<any>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<Dash>('/api/dashboard');
      setData(d);
    } catch (e: any) {
      toast(e.message || t('common.error'), 'error');
    }
  }, [t, toast]);

  useEffect(() => {
    load();
    api('/api/engine/status')
      .then(setEngine)
      .catch(() => {});
  }, [load]);

  useEffect(() => {
    if (!data) return;
    const hasActive = data.active_jobs.length > 0 || data.generating_models > 0;
    if (!hasActive) return;
    const timer = window.setInterval(load, 2500);
    return () => window.clearInterval(timer);
  }, [data, load]);

  const retry = async (modelId: string) => {
    setBusy(true);
    try {
      await api(`/api/models/${modelId}/retry`, { method: 'POST' });
      toast(t('gal.retry'), 'info');
      await load();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const search = (e: React.FormEvent) => {
    e.preventDefault();
    nav(`/gallery?q=${encodeURIComponent(q)}`);
  };

  return (
    <div>
      <section className="home-hero">
        <div className="home-hero-copy">
          <span className="pill">
            <Icon name="spark" size={14} /> {t('login.badge')}
          </span>
          <h1>
            {t('dash.welcome')}
            {user?.name ? `, ${user.name}` : ''}
          </h1>
          <p>{t('dash.subtitle')}</p>
        </div>
        <img className="home-hero-art" src="/sole-hero.jpg" alt="" />
      </section>

      {engine && !engine.installed && (
        <div className="alert warn mb" role="status">
          <Icon name="alert" size={20} />
          <div>
            <strong>{t('dash.engineOff')}</strong>
            <div className="small">
              {t('dash.engineSetup')} — <span className="mono">npm run engine:setup</span>
            </div>
          </div>
        </div>
      )}

      <h2 className="choose-title">{t('dash.ctaHeading')}</h2>
      <div className="action-grid xl mb">
        <Link to="/new" className="action-card primary xl">
          <div className="ico">
            <Icon name="camera" size={34} />
          </div>
          <div className="grow">
            <h3>{t('dash.cta.new')}</h3>
            <p className="small">{t('dash.cta.newSub')}</p>
          </div>
          <Icon name="chevronRight" size={26} className="action-arrow" />
        </Link>
        <Link to="/gallery" className="action-card xl">
          <div className="ico">
            <Icon name="gallery" size={32} />
          </div>
          <div className="grow">
            <h3>{t('dash.cta.gallery')}</h3>
            <p className="small muted">{t('dash.cta.gallerySub')}</p>
          </div>
          <Icon name="chevronRight" size={26} className="action-arrow" />
        </Link>
      </div>

      {data && (data.active_jobs.length > 0 || data.recent_failures.length > 0) && (
        <div className="card mb">
          <div className="card-title">
            <div className="ico">
              <Icon name="rotate" />
            </div>
            <div>
              <h2>{t('dash.status')}</h2>
            </div>
          </div>
          <div className="col gap-lg">
              {data.active_jobs.map((j) => (
                <Link key={j.id} to={`/wizard/${j.model_id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                  <div className="col gap-sm">
                    <div className="row between wrap">
                      <div className="row" style={{ gap: 8, minWidth: 0 }}>
                        <strong>{j.model_number}</strong>
                        <span className="muted ellipsis">{j.product_name}</span>
                      </div>
                      <span className="pill processing">
                        <Icon name="rotate" size={14} strokeWidth={2.6} /> {j.progress.toFixed(0)}%
                      </span>
                    </div>
                    <div className="progress">
                      <span style={{ width: `${Math.max(2, j.progress)}%` }} />
                    </div>
                    <div className="small muted">
                      {t(`stage.${j.stage}`)} · {j.message}
                    </div>
                  </div>
                </Link>
              ))}
              {data.recent_failures.length > 0 && (
                <div>
                  <div className="section-title" style={{ color: 'var(--red-600)' }}>
                    {t('dash.status.failedTitle')}
                  </div>
                  <div className="col">
                    {data.recent_failures.map((j) => (
                      <div key={j.id} className="row between wrap" style={{ gap: 8, background: 'var(--red-100)', padding: '8px 12px', borderRadius: 10 }}>
                        <div style={{ minWidth: 0 }}>
                          <strong>{j.model_number}</strong> <span className="small">{j.error}</span>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <Link to={`/models/${j.model_id}`} className="btn btn-sm">
                            {t('gal.view')}
                          </Link>
                          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => retry(j.model_id)}>
                            <Icon name="refresh" size={14} /> {t('common.retry')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
        </div>
      )}

      <div className="row between mb">
        <h2>{t('dash.recent')}</h2>
        <Link to="/gallery" className="btn btn-sm">
          {t('common.viewAll')} <Icon name="chevronRight" size={15} />
        </Link>
      </div>

      {data && data.recent_models.length === 0 ? (
        <div className="card empty-state mb">
          <div className="ico">
            <Icon name="cube" size={30} />
          </div>
          <p>{t('dash.recent.empty')}</p>
          <Link to="/new" className="btn btn-primary">
            <Icon name="plus" /> {t('dash.cta.new')}
          </Link>
        </div>
      ) : (
        <div className="model-grid mb">
          {(data?.recent_models || []).map((m) => (
            <ModelCardMini key={m.id} model={m} lang={lang} />
          ))}
        </div>
      )}

      <h2 className="choose-title">{t('dash.statsHeading')}</h2>
      <div className="stats-grid mb">
        <div className="stat">
          <div className="stat-ico">
            <Icon name="cube" />
          </div>
          <div className="stat-value">{data ? data.total_models : '–'}</div>
          <div className="stat-label">{t('dash.stats.total')}</div>
        </div>
        <div className="stat green">
          <div className="stat-ico">
            <Icon name="check" />
          </div>
          <div className="stat-value">{data ? data.ready_models : '–'}</div>
          <div className="stat-label">{t('dash.stats.ready')}</div>
        </div>
        <div className="stat amber">
          <div className="stat-ico">
            <Icon name="rotate" />
          </div>
          <div className="stat-value">{data ? data.generating_models : '–'}</div>
          <div className="stat-label">{t('dash.stats.generating')}</div>
        </div>
        <div className="stat red">
          <div className="stat-ico">
            <Icon name="alert" />
          </div>
          <div className="stat-value">{data ? data.failed_models : '–'}</div>
          <div className="stat-label">{t('dash.stats.failed')}</div>
        </div>
      </div>

      <form className="card pad-sm mb row" onSubmit={search} style={{ gap: 8 }}>
        <div className="grow" style={{ position: 'relative' }}>
          <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)', display: 'grid' }}>
            <Icon name="search" size={19} />
          </span>
          <input
            className="input"
            style={{ paddingLeft: 44 }}
            placeholder={t('dash.searchPlaceholder')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label={t('dash.search')}
          />
        </div>
        <button className="btn btn-dark" type="submit">
          {t('dash.searchGo')}
        </button>
      </form>

      <div className="card dark">
          <div className="card-title">
            <div className="ico" style={{ background: 'rgba(255,255,255,0.12)', color: '#fff' }}>
              <Icon name="shield" />
            </div>
            <h2>{t('dash.settingsQuick')}</h2>
          </div>
          <p className="small" style={{ color: '#f1d9c3' }}>
            {t('dash.settingsSub')}
          </p>
          <div className="divider" style={{ background: 'rgba(255,255,255,0.12)' }} />
          <div className="col gap-sm small" style={{ color: '#f6e8da' }}>
            <div className="row between">
              <span>{t('dash.stats.drafts')}</span>
              <strong>{data ? data.draft_models : '–'}</strong>
            </div>
            <div className="row between">
              <span>{t('dash.stats.views')}</span>
              <strong>{data ? data.total_views : '–'}</strong>
            </div>
            <div className="row between">
              <span>{t('model.share.title')}</span>
              <strong>{data ? data.active_shares : '–'}</strong>
            </div>
            <div className="row between">
              <span>{engine?.installed ? t('dash.engineOk') : t('dash.engineOff')}</span>
              <span className={`pill ${engine?.installed ? 'ready' : 'failed'}`}>
                {engine?.installed ? <Icon name="check" size={14} strokeWidth={2.6} /> : <Icon name="alert" size={14} strokeWidth={2.6} />}
                {engine?.device || '–'}
              </span>
            </div>
          </div>
          <Link to="/settings" className="btn on-dark mt" style={{ width: '100%' }}>
            <Icon name="settings" size={16} /> {t('dash.settingsQuick')}
          </Link>
        </div>
    </div>
  );
}

export function ModelCardMini({ model, lang }: { model: Model; lang: string }) {
  const { t } = useI18n();
  return (
    <div className="model-card">
      <Link to={model.status === 'ready' ? `/models/${model.id}` : `/wizard/${model.id}`} className="thumb" style={{ textDecoration: 'none' }}>
        {model.thumbnail_url ? (
          <img src={model.thumbnail_url} alt={model.product_name} loading="lazy" />
        ) : (
          <div className="thumb-empty">
            <Icon name="cube" size={30} />
            {t('model.noModel')}
          </div>
        )}
        <StatusPill status={model.status} />
      </Link>
      <div className="model-card-body">
        <div className="model-number">{model.model_number}</div>
        <Link to={model.status === 'ready' ? `/models/${model.id}` : `/wizard/${model.id}`} className="model-name" style={{ color: 'inherit' }}>
          {model.product_name}
        </Link>
        <div className="meta-row">
          {model.material && <span>{model.material}</span>}
          {model.category && <span>{model.category}</span>}
          <span>{fmtDate(model.created_at, lang)}</span>
        </div>
      </div>
    </div>
  );
}
