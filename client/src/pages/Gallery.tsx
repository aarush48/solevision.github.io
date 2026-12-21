import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, fmtDate, Model } from '../api';
import { useI18n } from '../i18n';
import { Icon } from '../components/Icons';
import { StatusPill } from '../components/StatusPill';
import { useToast } from '../components/Toast';
import { EditModelModal } from '../components/EditModelModal';

interface ListRes {
  models: Model[];
  facets: { categories: string[]; materials: string[] };
}

export function Gallery() {
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ListRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Model | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const q = params.get('q') || '';
  const category = params.get('category') || '';
  const material = params.get('material') || '';
  const status = params.get('status') || '';
  const sort = params.get('sort') || 'newest';
  const [searchText, setSearchText] = useState(q);

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (category) qs.set('category', category);
      if (material) qs.set('material', material);
      if (status) qs.set('status', status);
      if (sort) qs.set('sort', sort);
      const res = await api<ListRes>(`/api/models?${qs.toString()}`);
      setData(res);
      setSelected((sel) => sel.filter((id) => res.models.some((m) => m.id === id && m.status === 'ready')));
    } catch (e: any) {
      toast(e.message || t('common.error'), 'error');
    } finally {
      setLoading(false);
    }
  }, [q, category, material, status, sort, t, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setSearchText(q);
  }, [q]);

  // auto refresh while any model is generating
  useEffect(() => {
    if (!data?.models.some((m) => m.status === 'processing')) return;
    const timer = window.setInterval(load, 2500);
    return () => window.clearInterval(timer);
  }, [data, load]);

  const toggleCompare = (m: Model) => {
    if (m.status !== 'ready') return;
    setSelected((sel) => {
      if (sel.includes(m.id)) return sel.filter((x) => x !== m.id);
      if (sel.length >= 2) return [sel[1], m.id];
      return [...sel, m.id];
    });
  };

  const remove = async (m: Model) => {
    if (!window.confirm(`${t('gal.deleteConfirm')}\n\n${m.model_number} — ${m.product_name}`)) return;
    try {
      await api(`/api/models/${m.id}`, { method: 'DELETE' });
      toast(t('gal.deleted'), 'success');
      setSelected((sel) => sel.filter((x) => x !== m.id));
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const duplicate = async (m: Model) => {
    setBusyId(m.id);
    try {
      await api(`/api/models/${m.id}/duplicate`, { method: 'POST' });
      toast(t('gal.duplicated'), 'success');
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const retry = async (m: Model) => {
    setBusyId(m.id);
    try {
      await api(`/api/models/${m.id}/retry`, { method: 'POST' });
      load();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const hasFilters = !!(q || category || material || status);
  const models = useMemo(() => data?.models || [], [data]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t('gal.title')}</h1>
          <p>{t('gal.sub')}</p>
        </div>
        <Link to="/new" className="btn btn-primary btn-lg">
          <Icon name="plus" strokeWidth={2.6} /> {t('nav.new')}
        </Link>
      </div>

      <div className="card pad-sm mb">
        <form
          className="row wrap"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            setParam('q', searchText.trim());
          }}
        >
          <div className="grow" style={{ position: 'relative', minWidth: 220 }}>
            <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)', display: 'grid' }}>
              <Icon name="search" size={19} />
            </span>
            <input className="input" style={{ paddingLeft: 44 }} placeholder={t('gal.searchPh')} value={searchText} onChange={(e) => setSearchText(e.target.value)} aria-label={t('gal.search')} />
          </div>
          <select className="select" style={{ width: 'auto', minWidth: 140 }} value={category} onChange={(e) => setParam('category', e.target.value)} aria-label={t('gal.category')}>
            <option value="">{t('gal.allCategories')}</option>
            {(data?.facets.categories || []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="select" style={{ width: 'auto', minWidth: 130 }} value={material} onChange={(e) => setParam('material', e.target.value)} aria-label={t('gal.material')}>
            <option value="">{t('gal.allMaterials')}</option>
            {(data?.facets.materials || []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="select" style={{ width: 'auto', minWidth: 130 }} value={status} onChange={(e) => setParam('status', e.target.value)} aria-label={t('gal.status')}>
            <option value="">{t('gal.allStatus')}</option>
            {['draft', 'processing', 'ready', 'failed'].map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </select>
          <select className="select" style={{ width: 'auto', minWidth: 150 }} value={sort} onChange={(e) => setParam('sort', e.target.value)} aria-label={t('gal.sort')}>
            {['newest', 'oldest', 'name', 'number', 'updated'].map((s) => (
              <option key={s} value={s}>
                {t(`gal.sort.${s}`)}
              </option>
            ))}
          </select>
          <button className="btn btn-dark" type="submit">
            {t('common.search')}
          </button>
        </form>
      </div>

      <div className="row between wrap mb" style={{ gap: 10 }}>
        <div className="muted small">
          {loading ? t('common.loading') : `${models.length} ${t('gal.count')}`}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {selected.length > 0 && (
            <>
              <span className="pill">
                {selected.length} {t('gal.selected')}
              </span>
              <button className="btn btn-sm btn-ghost" onClick={() => setSelected([])}>
                {t('gal.clearCompare')}
              </button>
            </>
          )}
          <button className="btn btn-sm btn-primary" disabled={selected.length !== 2} onClick={() => nav(`/compare?a=${selected[0]}&b=${selected[1]}`)} title={t('gal.compareHint')}>
            <Icon name="compare" size={15} /> {t('gal.compareNow')}
          </button>
        </div>
      </div>

      {!loading && models.length === 0 && (
        <div className="card empty-state">
          <div className="ico">
            <Icon name="gallery" size={30} />
          </div>
          <h3>{t('gal.empty')}</h3>
          <p>{hasFilters ? t('gal.emptyFilter') : t('gal.sub')}</p>
          {!hasFilters && (
            <Link to="/new" className="btn btn-primary">
              <Icon name="plus" /> {t('gal.emptyCta')}
            </Link>
          )}
        </div>
      )}

      <div className="model-grid">
        {models.map((m) => {
          const isSel = selected.includes(m.id);
          return (
            <div key={m.id} className={`model-card ${isSel ? 'selected' : ''}`}>
              <div className="thumb">
                {m.thumbnail_url ? (
                  <img src={m.thumbnail_url} alt={m.product_name} loading="lazy" />
                ) : (
                  <div className="thumb-empty">
                    <Icon name="cube" size={30} />
                    {m.status === 'processing' ? t('status.processing') : t('model.noModel')}
                  </div>
                )}
                <StatusPill status={m.status} />
                {m.status === 'ready' && (
                  <button
                    type="button"
                    className={`icon-btn ${isSel ? '' : ''}`}
                    style={{ position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: 8, background: isSel ? 'var(--blue-500)' : 'rgba(255,255,255,0.92)', color: isSel ? '#fff' : 'var(--navy-800)', border: 'none' }}
                    onClick={() => toggleCompare(m)}
                    title={t('gal.compare')}
                    aria-label={`${t('gal.compare')}: ${m.model_number}`}
                    aria-pressed={isSel}
                  >
                    <Icon name={isSel ? 'check' : 'compare'} size={16} strokeWidth={2.4} />
                  </button>
                )}
              </div>
              <div className="model-card-body">
                <div className="model-number">{m.model_number}</div>
                <div className="model-name">{m.product_name}</div>
                <div className="meta-row">
                  {m.material && <span>{m.material}</span>}
                  {m.colour && <span>{m.colour}</span>}
                  {m.category && <span>{m.category}</span>}
                  <span>{fmtDate(m.created_at, lang)}</span>
                </div>
                {m.status === 'failed' && (
                  <div className="card-error">
                    {m.last_error || t('gal.failedJob')}
                    {m.latest_job?.error && m.latest_job.error !== m.last_error ? '' : ''}
                  </div>
                )}
              </div>
              <div className="model-card-actions">
                {m.status === 'ready' ? (
                  <Link to={`/models/${m.id}`} className="btn btn-sm btn-primary" style={{ flex: 1 }}>
                    <Icon name="cube" size={15} /> {t('gal.view')}
                  </Link>
                ) : m.status === 'processing' ? (
                  <Link to={`/wizard/${m.id}?step=3`} className="btn btn-sm btn-primary" style={{ flex: 1 }}>
                    <Icon name="rotate" size={15} /> {t('status.processing')}
                  </Link>
                ) : m.status === 'failed' ? (
                  <>
                    <button className="btn btn-sm btn-primary" style={{ flex: 1 }} onClick={() => retry(m)} disabled={busyId === m.id}>
                      <Icon name="refresh" size={15} /> {t('gal.retry')}
                    </button>
                    <Link to={`/models/${m.id}`} className="btn btn-sm">
                      <Icon name="eye" size={15} />
                    </Link>
                  </>
                ) : (
                  <Link to={`/wizard/${m.id}?step=2`} className="btn btn-sm btn-primary" style={{ flex: 1 }}>
                    <Icon name="camera" size={15} /> {t('wiz.step2')}
                  </Link>
                )}
                <button className="btn btn-sm" onClick={() => setEditing(m)} title={t('gal.edit')} aria-label={`${t('gal.edit')}: ${m.model_number}`}>
                  <Icon name="edit" size={15} />
                </button>
                <button className="btn btn-sm" onClick={() => duplicate(m)} disabled={m.status !== 'ready' || busyId === m.id} title={t('gal.duplicate')} aria-label={`${t('gal.duplicate')}: ${m.model_number}`}>
                  <Icon name="copy" size={15} />
                </button>
                <button className="btn btn-sm btn-danger" onClick={() => remove(m)} title={t('gal.delete')} aria-label={`${t('gal.delete')}: ${m.model_number}`}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <EditModelModal
          model={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast(t('model.saved'), 'success');
            load();
          }}
        />
      )}
    </div>
  );
}
