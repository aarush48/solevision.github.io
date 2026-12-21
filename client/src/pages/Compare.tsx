import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDate, Model } from '../api';
import { useI18n } from '../i18n';
import { Icon } from '../components/Icons';
import { SoleViewer } from '../components/SoleViewer';

function SpecTable({ a, b }: { a: Model; b: Model }) {
  const { t, lang } = useI18n();
  const rows: { label: string; va: string; vb: string }[] = [
    { label: t('wiz.modelNumber'), va: a.model_number, vb: b.model_number },
    { label: t('wiz.productName'), va: a.product_name, vb: b.product_name },
    { label: t('wiz.material'), va: a.material || '—', vb: b.material || '—' },
    { label: t('wiz.colour'), va: a.colour || '—', vb: b.colour || '—' },
    { label: t('wiz.category'), va: a.category || '—', vb: b.category || '—' },
    { label: t('model.variants'), va: a.colour_variants.length ? a.colour_variants.map((v) => v.name).join(', ') : '—', vb: b.colour_variants.length ? b.colour_variants.map((v) => v.name).join(', ') : '—' },
    { label: t('model.sizes'), va: a.sizes.length ? a.sizes.join(', ') : a.size || '—', vb: b.sizes.length ? b.sizes.join(', ') : b.size || '—' },
    { label: t('model.length'), va: a.dimensions.length_mm != null ? `${a.dimensions.length_mm} mm` : '—', vb: b.dimensions.length_mm != null ? `${b.dimensions.length_mm} mm` : '—' },
    { label: t('model.width'), va: a.dimensions.width_mm != null ? `${a.dimensions.width_mm} mm` : '—', vb: b.dimensions.width_mm != null ? `${b.dimensions.width_mm} mm` : '—' },
    { label: t('model.height'), va: a.dimensions.height_mm != null ? `${a.dimensions.height_mm} mm` : '—', vb: b.dimensions.height_mm != null ? `${b.dimensions.height_mm} mm` : '—' },
    { label: t('model.weight'), va: a.dimensions.weight_g != null ? `${a.dimensions.weight_g} g` : '—', vb: b.dimensions.weight_g != null ? `${b.dimensions.weight_g} g` : '—' },
    { label: t('model.triangles'), va: a.tri_count.toLocaleString(), vb: b.tri_count.toLocaleString() },
    { label: t('model.created'), va: fmtDate(a.created_at, lang), vb: fmtDate(b.created_at, lang) },
  ];
  return (
    <div className="card pad-sm mt" style={{ overflowX: 'auto' }}>
      <div className="section-title" style={{ padding: '6px 6px 0' }}>
        {t('cmp.specs')}
      </div>
      <table className="compare-table">
        <thead>
          <tr>
            <th>{t('cmp.field')}</th>
            <th>{a.model_number}</th>
            <th>{b.model_number}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const diff = r.va.trim().toLowerCase() !== r.vb.trim().toLowerCase();
            return (
              <tr key={r.label}>
                <th scope="row" style={{ textTransform: 'none', letterSpacing: 0, fontSize: '0.86rem', color: 'var(--navy-900)' }}>
                  {r.label}
                  {diff ? (
                    <span className="pill amber" style={{ marginLeft: 8, fontSize: '0.66rem', padding: '1px 7px' }}>
                      {t('cmp.diff')}
                    </span>
                  ) : null}
                </th>
                <td className={diff ? 'diff' : ''}>{r.va}</td>
                <td className={diff ? 'diff' : ''}>{r.vb}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted" style={{ padding: '8px 6px 4px' }}>
        {t('model.dimensions.note')}
      </p>
    </div>
  );
}

export function Compare() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ models: Model[] }>('/api/models?status=ready&sort=name')
      .then((r) => setModels(r.models))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const aId = params.get('a') || '';
  const bId = params.get('b') || '';
  const a = useMemo(() => models.find((m) => m.id === aId) || null, [models, aId]);
  const b = useMemo(() => models.find((m) => m.id === bId) || null, [models, bId]);

  const setParam = (k: 'a' | 'b', v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const picker = (k: 'a' | 'b', current: Model | null) => (
    <div className="card pad-sm">
      <label className="label" htmlFor={`cmp-${k}`} style={{ marginBottom: 6 }}>
        {t(k === 'a' ? 'cmp.pickA' : 'cmp.pickB')}
      </label>
      <select id={`cmp-${k}`} className="select" value={current?.id || ''} onChange={(e) => setParam(k, e.target.value)}>
        <option value="">{t('cmp.choose')}</option>
        {models.map((m) => (
          <option key={m.id} value={m.id} disabled={m.id === (k === 'a' ? bId : aId)}>
            {m.model_number} — {m.product_name}
          </option>
        ))}
      </select>
      {current && (
        <div className="mt">
          <SoleViewer src={current.model_url!} className="viewer-card" compact />
        </div>
      )}
    </div>
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t('cmp.title')}</h1>
          <p>{t('cmp.sub')}</p>
        </div>
        <Link to="/gallery" className="btn">
          <Icon name="gallery" size={16} /> {t('nav.gallery')}
        </Link>
      </div>

      {loading ? (
        <div className="center-page">{t('common.loading')}</div>
      ) : models.length < 2 ? (
        <div className="card empty-state">
          <div className="ico">
            <Icon name="compare" size={30} />
          </div>
          <p>{t('cmp.none')}</p>
          <Link to="/new" className="btn btn-primary">
            <Icon name="plus" /> {t('nav.new')}
          </Link>
        </div>
      ) : (
        <>
          <div className="compare-grid">
            {picker('a', a)}
            {picker('b', b)}
          </div>
          {a && b ? (
            <>
              <SpecTable a={a} b={b} />
              <p className="small muted mt">{t('cmp.syncHint')}</p>
            </>
          ) : (
            <div className="alert info mt">
              <Icon name="info" size={18} /> {t('cmp.none')}
            </div>
          )}
        </>
      )}
    </div>
  );
}
