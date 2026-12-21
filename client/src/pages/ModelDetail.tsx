import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtBytes, fmtDate, fmtDateTime, Model, ShareLink } from '../api';
import { useI18n } from '../i18n';
import { Icon } from '../components/Icons';
import { StatusPill } from '../components/StatusPill';
import { SoleViewer } from '../components/SoleViewer';
import { EditModelModal } from '../components/EditModelModal';
import { useToast } from '../components/Toast';

export function ShareCard({ model, onChanged }: { model: Model; onChanged: () => void }) {
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const shares = model.shares || [];

  const create = async () => {
    setBusy(true);
    try {
      await api(`/api/models/${model.id}/shares`, {
        method: 'POST',
        json: { label: label.trim(), expires_days: days === 'never' ? null : Number(days) },
      });
      setLabel('');
      onChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (s: ShareLink) => {
    if (!window.confirm(`${t('model.share.revoke')}: ${s.label || s.token.slice(0, 8)}?`)) return;
    try {
      await api(`/api/shares/${s.id}`, { method: 'DELETE' });
      onChanged();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const copy = async (s: ShareLink) => {
    const url = `${window.location.origin}${s.url}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(s.id);
      toast(t('common.copied'), 'success');
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      window.prompt(t('common.copy'), url);
    }
  };

  return (
    <div className="card">
      <div className="card-title">
        <div className="ico">
          <Icon name="link" />
        </div>
        <div>
          <h2>{t('model.share.title')}</h2>
          <p className="muted small">{t('model.share.sub')}</p>
        </div>
      </div>

      {model.status === 'ready' ? (
        <>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field grow" style={{ minWidth: 140 }}>
              <label>{t('model.share.label')}</label>
              <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('model.share.labelPh')} maxLength={80} />
            </div>
            <div className="field">
              <label>{t('model.share.expiry')}</label>
              <select className="select" value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="7">{t('model.share.days7')}</option>
                <option value="30">{t('model.share.days30')}</option>
                <option value="90">{t('model.share.days90')}</option>
                <option value="never">{t('model.share.never')}</option>
              </select>
            </div>
            <button className="btn btn-primary" onClick={create} disabled={busy}>
              <Icon name="plus" size={16} /> {busy ? t('common.saving') : t('model.share.create')}
            </button>
          </div>

          <div className="mt">
            {shares.length === 0 && <p className="muted small mt">{t('model.share.empty')}</p>}
            {shares.map((s) => {
              const expired = !!s.expires_at && new Date(s.expires_at).getTime() <= Date.now();
              const active = s.active && !expired;
              return (
                <div className="share-row" key={s.id}>
                  <div style={{ minWidth: 0, flex: '1 1 100%' }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <strong>{s.label || '—'}</strong>
                      <span className={`pill ${active ? 'ready' : 'draft'}`}>
                        <span className="dot" /> {s.revoked ? t('model.share.revoked') : expired ? t('model.share.expired') : t('common.done')}
                      </span>
                      <span className="small muted">
                        {s.view_count} {t('model.share.views')}
                      </span>
                    </div>
                    <div className="share-url mt" style={{ marginTop: 6 }}>
                      {window.location.origin}
                      {s.url}
                    </div>
                    <div className="tiny muted" style={{ marginTop: 3 }}>
                      {t('model.created')}: {fmtDate(s.created_at, lang)}
                      {s.expires_at ? ` · ${t('model.share.expiry')}: ${fmtDateTime(s.expires_at, lang)}` : ''}
                      {s.last_viewed_at ? ` · ${fmtDateTime(s.last_viewed_at, lang)}` : ''}
                    </div>
                  </div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => copy(s)} disabled={!active}>
                      <Icon name="copy" size={14} /> {copied === s.id ? t('common.copied') : t('model.share.copy')}
                    </button>
                    <a className="btn btn-sm" href={s.url} target="_blank" rel="noreferrer">
                      <Icon name="external" size={14} /> {t('model.share.open')}
                    </a>
                    {!s.revoked && (
                      <button className="btn btn-sm btn-danger" onClick={() => revoke(s)}>
                        {t('model.share.revoke')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <p className="muted small">{t('model.noModelSub')}</p>
      )}

      <div className="alert warn small mt">
        <Icon name="shield" size={18} />
        <div>{t('model.share.warning')}</div>
      </div>
    </div>
  );
}

export function ModelDetail() {
  const { t, lang } = useI18n();
  const { id } = useParams();
  const nav = useNavigate();
  const { toast } = useToast();
  const [model, setModel] = useState<Model | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [variant, setVariant] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api<{ model: Model }>(`/api/models/${id}`);
      setModel(res.model);
    } catch (e: any) {
      toast(e.message || t('common.error'), 'error');
      nav('/gallery', { replace: true });
    } finally {
      setLoading(false);
    }
  }, [id, nav, t, toast]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (model?.status !== 'processing') return;
    const timer = window.setInterval(load, 2500);
    return () => window.clearInterval(timer);
  }, [model?.status, load]);

  const generate = async () => {
    if (!model) return;
    setBusy(true);
    try {
      await api(`/api/models/${model.id}/generate`, { method: 'POST' });
      nav(`/wizard/${model.id}?step=3`);
    } catch (e: any) {
      toast(e.message, 'error');
      if (String(e.message).includes('already running')) nav(`/wizard/${model.id}?step=3`);
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    if (!model) return;
    if (!window.confirm(`${t('model.regenerate')}?`)) return;
    setBusy(true);
    try {
      await api(`/api/models/${model.id}/generate`, { method: 'POST' });
      nav(`/wizard/${model.id}?step=3`);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const meta = useMemo(() => model?.engine_meta || {}, [model]);
  const dims = model?.dimensions;
  const hasDims = dims && (dims.length_mm != null || dims.width_mm != null || dims.height_mm != null || dims.weight_g != null);

  if (loading) return <div className="center-page">{t('common.loading')}</div>;
  if (!model) return null;

  return (
    <div>
      <div className="row wrap mb" style={{ gap: 10 }}>
        <Link to="/gallery" className="btn btn-sm btn-ghost">
          <Icon name="arrowLeft" size={16} /> {t('model.back')}
        </Link>
      </div>
      <div className="page-head">
        <div>
          <div className="model-number" style={{ marginBottom: 4 }}>
            {model.model_number}
          </div>
          <h1>{model.product_name}</h1>
          <p className="row wrap" style={{ gap: 8, marginTop: 8 }}>
            <StatusPill status={model.status} />
            {model.material && <span className="pill">{model.material}</span>}
            {model.category && <span className="pill">{model.category}</span>}
            <span className="small muted">
              {t('model.created')}: {fmtDate(model.created_at, lang)}
            </span>
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn" onClick={() => setEditing(true)}>
            <Icon name="edit" size={16} /> {t('model.editInfo')}
          </button>
          {model.status === 'ready' ? (
            <button className="btn" onClick={regenerate} disabled={busy}>
              <Icon name="refresh" size={16} /> {t('model.regenerate')}
            </button>
          ) : model.status === 'processing' ? (
            <Link to={`/wizard/${model.id}?step=3`} className="btn btn-primary">
              <Icon name="rotate" size={16} /> {t('status.processing')}
            </Link>
          ) : (
            <>
              <Link to={`/wizard/${model.id}?step=2`} className="btn">
                <Icon name="camera" size={16} /> {t('wiz.step2')}
              </Link>
              <button className="btn btn-primary" onClick={generate} disabled={busy || model.upload_count === 0}>
                <Icon name="spark" size={16} /> {t('model.generate')}
              </button>
            </>
          )}
        </div>
      </div>

      {model.status !== 'ready' && model.last_error && (
        <div className="alert error mb">
          <Icon name="alert" size={20} />
          <div>
            <strong>{t('wiz.gen.failed')}</strong>
            <div>{model.last_error}</div>
          </div>
        </div>
      )}

      <div className="detail-grid">
        <div className="stack">
          {model.status === 'ready' && model.model_url ? (
            <div>
              <SoleViewer src={model.model_url} variantHex={variant} className="viewer-card" />
              {(model.colour_variants.length > 0 || model.colour) && (
                <div className="card pad-sm mt">
                  <div className="section-title" style={{ marginBottom: 8 }}>
                    {t('model.selectVariant')}
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <button className={`btn btn-sm ${variant === null ? 'btn-primary' : ''}`} onClick={() => setVariant(null)}>
                      {t('pres.colourBase')}
                      {model.colour ? ` · ${model.colour}` : ''}
                    </button>
                    {model.colour_variants.map((v) => (
                      <button
                        key={v.name + v.hex}
                        className={`btn btn-sm ${variant?.toLowerCase() === v.hex.toLowerCase() ? 'btn-primary' : ''}`}
                        onClick={() => setVariant(v.hex)}
                      >
                        <span style={{ width: 14, height: 14, borderRadius: '50%', background: v.hex, border: '1px solid rgba(0,0,0,0.2)', display: 'inline-block' }} />
                        {v.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="card empty-state">
              <div className="ico">
                <Icon name="cube" size={30} />
              </div>
              <h3>{t('model.noModel')}</h3>
              <p>{t('model.noModelSub')}</p>
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                <Link to={`/wizard/${model.id}?step=2`} className="btn">
                  <Icon name="camera" size={16} /> {t('wiz.step2')}
                </Link>
                <button className="btn btn-primary" onClick={generate} disabled={busy || model.upload_count === 0}>
                  <Icon name="spark" size={16} /> {t('model.generate')}
                </button>
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-title">
              <div className="ico">
                <Icon name="eye" />
              </div>
              <div>
                <h2>{t('model.photos')}</h2>
                <p className="muted small">{t('model.photos.private')}</p>
              </div>
            </div>
            {(model.uploads || []).length === 0 ? (
              <p className="muted small">{t('model.photos.empty')}</p>
            ) : (
              <div className="photo-mini-grid">
                {(model.uploads || []).map((u) => (
                  <a className="photo-mini" key={u.id} href={u.url} target="_blank" rel="noreferrer" title={`${u.angle} · ${u.width}×${u.height}`}>
                    <img src={u.url} alt={u.angle} loading="lazy" />
                    <span>{t(`wiz.angle.${u.angle}`)}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="section-title">{t('model.info')}</div>
            <dl className="spec-list">
              <div className="spec">
                <dt>{t('wiz.modelNumber')}</dt>
                <dd>{model.model_number}</dd>
              </div>
              <div className="spec">
                <dt>{t('wiz.productName')}</dt>
                <dd>{model.product_name}</dd>
              </div>
              <div className="spec">
                <dt>{t('wiz.material')}</dt>
                <dd>{model.material || '—'}</dd>
              </div>
              <div className="spec">
                <dt>{t('wiz.colour')}</dt>
                <dd>{model.colour || '—'}</dd>
              </div>
              <div className="spec">
                <dt>{t('wiz.size')}</dt>
                <dd>{model.size || '—'}</dd>
              </div>
              <div className="spec">
                <dt>{t('wiz.category')}</dt>
                <dd>{model.category || '—'}</dd>
              </div>
            </dl>
            {model.description && (
              <>
                <div className="divider" />
                <p style={{ whiteSpace: 'pre-wrap' }}>{model.description}</p>
              </>
            )}
            {model.colour_variants.length > 0 && (
              <>
                <div className="divider" />
                <div className="section-title">{t('model.variants')}</div>
                <div className="chip-list">
                  {model.colour_variants.map((v) => (
                    <span className="chip" key={v.name + v.hex}>
                      <span className="colour-dot" style={{ background: v.hex }} /> {v.name}
                    </span>
                  ))}
                </div>
              </>
            )}
            {model.sizes.length > 0 && (
              <>
                <div className="divider" />
                <div className="section-title">{t('model.sizes')}</div>
                <div className="chip-list">
                  {model.sizes.map((s) => (
                    <span className="chip" key={s}>
                      {s}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="card">
            <div className="section-title row" style={{ gap: 6 }}>
              <Icon name="ruler" size={14} /> {t('model.dimensions')}
            </div>
            {hasDims ? (
              <dl className="spec-list">
                <div className="spec">
                  <dt>{t('model.length')}</dt>
                  <dd>{dims!.length_mm ?? '—'}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.width')}</dt>
                  <dd>{dims!.width_mm ?? '—'}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.height')}</dt>
                  <dd>{dims!.height_mm ?? '—'}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.weight')}</dt>
                  <dd>{dims!.weight_g ?? '—'}</dd>
                </div>
              </dl>
            ) : (
              <p className="muted small">—</p>
            )}
            {dims?.note && <p className="small mt">{dims.note}</p>}
            <div className="alert warn small mt">
              <Icon name="info" size={16} /> {t('model.dimensions.note')}
            </div>
          </div>

          {model.status === 'ready' && (
            <div className="card">
              <div className="section-title">{t('model.details')}</div>
              <dl className="spec-list">
                <div className="spec">
                  <dt>{t('model.triangles')}</dt>
                  <dd>{model.tri_count.toLocaleString()}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.vertices')}</dt>
                  <dd>{model.vert_count.toLocaleString()}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.fileSize')}</dt>
                  <dd>{fmtBytes(model.glb_bytes)}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.texture')}</dt>
                  <dd>
                    {model.texture_res > 0
                      ? `${model.texture_res}×${model.texture_res}${meta.uv_coverage ? ` · ${Math.round(meta.uv_coverage * 100)}%` : ''}`
                      : t('model.vertexColours')}
                  </dd>
                </div>
                <div className="spec">
                  <dt>{t('model.viewsUsed')}</dt>
                  <dd>
                    {meta.views_used ?? '—'} / {meta.views_uploaded ?? model.upload_count}
                  </dd>
                </div>
                <div className="spec">
                  <dt>{t('model.engine')}</dt>
                  <dd style={{ fontSize: '0.86rem' }}>
                    {meta.recon_method === 'multiview' ? t('model.engineMulti') : 'TripoSR'} · {meta.device || '—'}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          <ShareCard model={model} onChanged={load} />
        </div>
      </div>

      {editing && (
        <EditModelModal
          model={model}
          onClose={() => setEditing(false)}
          onSaved={(m) => {
            setModel(m);
            setEditing(false);
            toast(t('model.saved'), 'success');
          }}
        />
      )}
    </div>
  );
}
