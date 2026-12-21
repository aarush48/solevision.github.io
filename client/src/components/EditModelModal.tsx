import React, { useState } from 'react';
import { api, ColourVariant, Model } from '../api';
import { useI18n } from '../i18n';
import { Modal } from './Modal';
import { Icon } from './Icons';

export function EditModelModal({ model, onClose, onSaved }: { model: Model; onClose: () => void; onSaved: (m: Model) => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    model_number: model.model_number,
    product_name: model.product_name,
    material: model.material || '',
    colour: model.colour || '',
    size: model.size || '',
    category: model.category || '',
    description: model.description || '',
  });
  const [dims, setDims] = useState({
    length_mm: model.dimensions.length_mm?.toString() ?? '',
    width_mm: model.dimensions.width_mm?.toString() ?? '',
    height_mm: model.dimensions.height_mm?.toString() ?? '',
    weight_g: model.dimensions.weight_g?.toString() ?? '',
    note: model.dimensions.note || '',
  });
  const [variants, setVariants] = useState<ColourVariant[]>(model.colour_variants || []);
  const [vName, setVName] = useState('');
  const [vHex, setVHex] = useState('#1f2937');
  const [sizes, setSizes] = useState<string[]>(model.sizes || []);
  const [sizeInput, setSizeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const addVariant = () => {
    if (!vName.trim()) return;
    setVariants((v) => [...v, { name: vName.trim(), hex: vHex }]);
    setVName('');
  };
  const addSize = () => {
    const s = sizeInput.trim();
    if (!s || sizes.includes(s)) return;
    setSizes((list) => [...list, s]);
    setSizeInput('');
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api<{ model: Model }>(`/api/models/${model.id}`, {
        method: 'PATCH',
        json: {
          ...form,
          dimensions: {
            length_mm: dims.length_mm === '' ? null : Number(dims.length_mm),
            width_mm: dims.width_mm === '' ? null : Number(dims.width_mm),
            height_mm: dims.height_mm === '' ? null : Number(dims.height_mm),
            weight_g: dims.weight_g === '' ? null : Number(dims.weight_g),
            note: dims.note,
          },
          colour_variants: variants,
          sizes,
        },
      });
      onSaved(res.model);
    } catch (err: any) {
      setError(err.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('model.editInfo')}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" form="edit-model-form" className="btn btn-primary" disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      <form id="edit-model-form" className="col gap-lg" onSubmit={save}>
        {error && (
          <div className="alert error" role="alert">
            <Icon name="alert" size={18} /> {error}
          </div>
        )}
        <div className="form-grid">
          <div className="field">
            <label>
              {t('wiz.modelNumber')} <span className="req">{t('common.required')}</span>
            </label>
            <input className="input" value={form.model_number} onChange={(e) => set('model_number', e.target.value)} required />
          </div>
          <div className="field">
            <label>
              {t('wiz.productName')} <span className="req">{t('common.required')}</span>
            </label>
            <input className="input" value={form.product_name} onChange={(e) => set('product_name', e.target.value)} required />
          </div>
          <div className="field">
            <label>{t('wiz.material')}</label>
            <input className="input" value={form.material} onChange={(e) => set('material', e.target.value)} placeholder={t('wiz.material.ph')} />
          </div>
          <div className="field">
            <label>{t('wiz.colour')}</label>
            <input className="input" value={form.colour} onChange={(e) => set('colour', e.target.value)} placeholder={t('wiz.colour.ph')} />
          </div>
          <div className="field">
            <label>{t('wiz.size')}</label>
            <input className="input" value={form.size} onChange={(e) => set('size', e.target.value)} placeholder={t('wiz.size.ph')} />
          </div>
          <div className="field">
            <label>{t('wiz.category')}</label>
            <input className="input" value={form.category} onChange={(e) => set('category', e.target.value)} placeholder={t('wiz.category.ph')} />
          </div>
          <div className="field full">
            <label>{t('wiz.description')}</label>
            <textarea className="textarea" value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('wiz.description.ph')} />
          </div>
        </div>

        <div>
          <div className="section-title row" style={{ gap: 6 }}>
            <Icon name="ruler" size={14} /> {t('model.dimensions')}
          </div>
          <div className="form-grid-4">
            {(
              [
                ['length_mm', 'model.length'],
                ['width_mm', 'model.width'],
                ['height_mm', 'model.height'],
                ['weight_g', 'model.weight'],
              ] as const
            ).map(([k, label]) => (
              <div className="field" key={k}>
                <label>{t(label)}</label>
                <input className="input" type="number" min={0} step="0.1" inputMode="decimal" value={dims[k]} onChange={(e) => setDims((d) => ({ ...d, [k]: e.target.value }))} />
              </div>
            ))}
          </div>
          <div className="field mt">
            <label>{t('model.dimsNote')}</label>
            <input className="input" value={dims.note} onChange={(e) => setDims((d) => ({ ...d, note: e.target.value }))} placeholder={t('model.describeNote')} />
          </div>
          <div className="alert warn small mt">
            <Icon name="info" size={16} /> {t('model.dimensions.note')}
          </div>
        </div>

        <div>
          <div className="section-title row" style={{ gap: 6 }}>
            <Icon name="palette" size={14} /> {t('model.variants')}
          </div>
          {variants.length > 0 && (
            <div className="chip-list mb">
              {variants.map((v, i) => (
                <span className="chip" key={`${v.name}-${i}`}>
                  <span className="colour-dot" style={{ background: v.hex }} />
                  {v.name}
                  <button type="button" onClick={() => setVariants((list) => list.filter((_, idx) => idx !== i))} aria-label={t('common.delete')}>
                    <Icon name="close" size={14} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field grow" style={{ minWidth: 160 }}>
              <label>{t('model.variants.name')}</label>
              <input className="input" value={vName} onChange={(e) => setVName(e.target.value)} placeholder={t('model.variants.namePh')} maxLength={60} />
            </div>
            <div className="field">
              <label>{t('model.variants.pick')}</label>
              <input type="color" value={vHex} onChange={(e) => setVHex(e.target.value)} style={{ width: 56, height: 46, border: '1.5px solid var(--slate-300)', borderRadius: 12, padding: 3, background: '#fff' }} aria-label={t('model.variants.pick')} />
            </div>
            <button type="button" className="btn" onClick={addVariant} disabled={!vName.trim()}>
              <Icon name="plus" size={16} /> {t('model.variants.add')}
            </button>
          </div>
        </div>

        <div>
          <div className="section-title">{t('model.sizes')}</div>
          {sizes.length > 0 && (
            <div className="chip-list mb">
              {sizes.map((s, i) => (
                <span className="chip" key={`${s}-${i}`}>
                  {s}
                  <button type="button" onClick={() => setSizes((list) => list.filter((_, idx) => idx !== i))} aria-label={t('common.delete')}>
                    <Icon name="close" size={14} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field grow" style={{ minWidth: 160 }}>
              <label>{t('model.sizes')}</label>
              <input
                className="input"
                value={sizeInput}
                onChange={(e) => setSizeInput(e.target.value)}
                placeholder={t('model.sizes.ph')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSize();
                  }
                }}
              />
            </div>
            <button type="button" className="btn" onClick={addSize} disabled={!sizeInput.trim()}>
              <Icon name="plus" size={16} /> {t('model.sizes.add')}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
