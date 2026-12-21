import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useI18n } from '../i18n';
import { Brand } from '../components/Logo';
import { Icon } from '../components/Icons';
import { SoleViewer } from '../components/SoleViewer';

interface PresentData {
  brand: { company_name: string; company_tagline: string; company_website: string };
  product: {
    model_number: string;
    product_name: string;
    material: string;
    colour: string;
    size: string;
    category: string;
    description: string;
    colour_variants: { name: string; hex: string }[];
    sizes: string[];
    dimensions: { length_mm: number | null; width_mm: number | null; height_mm: number | null; weight_g: number | null; note: string; calibrated: boolean };
    tri_count: number;
  };
  urls: { model: string; thumbnail: string | null };
  expires_at: string | null;
}

export function Presentation() {
  const { token } = useParams();
  const { t, lang, toggleLang } = useI18n();
  const [data, setData] = useState<PresentData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [variant, setVariant] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<PresentData>(`/api/present/${encodeURIComponent(token || '')}`)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          document.title = `${res.product.product_name} — ${res.brand.company_name}`;
        }
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || t('pres.invalid'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, t]);

  if (loading) {
    return (
      <div className="present">
        <div className="center-page">
          <div className="spinner" style={{ width: 44, height: 44, borderRadius: '50%', border: '4px solid #f6e8da', borderTopColor: '#c25a2b', animation: 'spin 0.9s linear infinite' }} />
          {t('common.loading')}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="present">
        <div className="present-header">
          <Brand companyName={t('app.name')} companyTagline={t('app.tagline')} />
        </div>
        <div className="center-page">
          <div className="card empty-state" style={{ maxWidth: 460 }}>
            <div className="ico">
              <Icon name="lock" size={28} />
            </div>
            <h2>{t('pres.invalidTitle')}</h2>
            <p>{error || t('pres.invalid')}</p>
            <Link to="/login" className="btn">
              {t('pres.backHome')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const p = data.product;
  const d = p.dimensions;
  const hasDims = d.length_mm != null || d.width_mm != null || d.height_mm != null || d.weight_g != null;
  const sizes = p.sizes.length ? p.sizes : p.size ? [p.size] : [];

  return (
    <div className="present">
      <header className="present-header">
        <Brand companyName={data.brand.company_name} companyTagline={data.brand.company_tagline} />
        <button className="btn on-dark btn-sm" onClick={toggleLang} aria-label={t('pres.langHint')}>
          <Icon name="globe" size={15} /> {t('common.lang')}
        </button>
      </header>

      <div className="present-wrap">
        <div className="present-hero">
          <div>
            <div className="model-number" style={{ fontSize: '0.82rem' }}>
              {t('pres.modelNumber')} {p.model_number}
            </div>
            <h1>{p.product_name}</h1>
            <p className="muted" style={{ marginTop: 6, maxWidth: 720 }}>
              {t('pres.inspectSub')}
            </p>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            {p.material && <span className="pill">{p.material}</span>}
            {p.category && <span className="pill">{p.category}</span>}
            {data.expires_at && (
              <span className="pill">
                {t('pres.expires')}: {new Date(data.expires_at).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
              </span>
            )}
          </div>
        </div>

        <div className="present-grid">
          <div>
            <SoleViewer src={data.urls.model} variantHex={variant} mode="presentation" className="present-viewer" />
            <div className="present-power" style={{ marginTop: 12 }}>
              <Icon name="shield" size={16} />
              <span>{t('pres.powerNote')}</span>
            </div>
          </div>

          <div className="stack">
            <div className="card">
              <div className="section-title">{t('model.info')}</div>
              <dl className="spec-list">
                <div className="spec">
                  <dt>{t('pres.modelNumber')}</dt>
                  <dd>{p.model_number}</dd>
                </div>
                <div className="spec">
                  <dt>{t('pres.material')}</dt>
                  <dd>{p.material || '—'}</dd>
                </div>
                <div className="spec">
                  <dt>{t('wiz.colour')}</dt>
                  <dd>{p.colour || '—'}</dd>
                </div>
                <div className="spec">
                  <dt>{t('pres.category')}</dt>
                  <dd>{p.category || '—'}</dd>
                </div>
              </dl>

              {(p.colour_variants.length > 0 || p.colour || variant) && (
                <>
                  <div className="divider" />
                  <div className="section-title">{t('pres.colours')}</div>
                  <div className="present-swatches">
                    <button className={`present-swatch ${variant === null ? 'active' : ''}`} onClick={() => setVariant(null)}>
                      <span className="dot" style={{ background: 'linear-gradient(135deg,#1f2937 0 50%,#c8cdd6 50% 100%)' }} />
                      {t('pres.colourBase')}
                    </button>
                    {p.colour_variants.map((v) => (
                      <button key={v.name + v.hex} className={`present-swatch ${variant?.toLowerCase() === v.hex.toLowerCase() ? 'active' : ''}`} onClick={() => setVariant(v.hex)}>
                        <span className="dot" style={{ background: v.hex }} />
                        {v.name}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {sizes.length > 0 && (
                <>
                  <div className="divider" />
                  <div className="section-title">{t('pres.sizes')}</div>
                  <div className="chip-list">
                    {sizes.map((s) => (
                      <span className="chip" key={s}>
                        {s}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>

            {hasDims && (
              <div className="card">
                <div className="section-title row" style={{ gap: 6 }}>
                  <Icon name="ruler" size={14} /> {t('pres.dimensions')}
                </div>
                <dl className="spec-list">
                  <div className="spec">
                    <dt>{t('model.length')}</dt>
                    <dd>{d.length_mm ?? '—'}</dd>
                  </div>
                  <div className="spec">
                    <dt>{t('model.width')}</dt>
                    <dd>{d.width_mm ?? '—'}</dd>
                  </div>
                  <div className="spec">
                    <dt>{t('model.height')}</dt>
                    <dd>{d.height_mm ?? '—'}</dd>
                  </div>
                  <div className="spec">
                    <dt>{t('model.weight')}</dt>
                    <dd>{d.weight_g ?? '—'}</dd>
                  </div>
                </dl>
                {d.note && <p className="small mt">{d.note}</p>}
                <div className="alert warn small mt">
                  <Icon name="info" size={16} /> {t('pres.dimsNote')}
                </div>
              </div>
            )}

            {p.description && (
              <div className="card">
                <div className="section-title">{t('pres.description')}</div>
                <p style={{ whiteSpace: 'pre-wrap' }}>{p.description}</p>
              </div>
            )}

            <div className="card dark">
              <p className="small" style={{ color: '#f6e8da', fontWeight: 600 }}>
                {t('pres.contact')}
              </p>
              {data.brand.company_website && (
                <p className="small" style={{ color: '#f1d9c3', marginTop: 4 }}>
                  {data.brand.company_website}
                </p>
              )}
            </div>
          </div>
        </div>

        <footer className="present-footer">
          <div>
            © {new Date().getFullYear()} {data.brand.company_name} · {t('pres.footer')}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <Icon name="spark" size={14} /> {t('pres.poweredBy')} SoleVision AI
          </div>
        </footer>
      </div>
    </div>
  );
}
