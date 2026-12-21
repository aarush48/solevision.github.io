import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, Job, Model, Upload, uploadImage } from '../api';
import { useI18n } from '../i18n';
import { Icon, IconName } from '../components/Icons';
import { AngleGuide } from '../components/AngleGuide';
import { useToast } from '../components/Toast';

export const CHECKLIST = ['top', 'bottom', 'front', 'back', 'left', 'right', 'front_angled', 'rear_angled'] as const;
export const STAGE_ORDER = [
  'uploading_photographs',
  'validating_images',
  'processing_photographs',
  'reconstructing_geometry',
  'generating_textures',
  'optimising_model',
  'saving_to_gallery',
  'ready',
] as const;

const MATERIALS = ['Rubber', 'EVA', 'PU', 'TPR', 'PVC', 'Gum rubber', 'Leather', 'TPU'];
const CATEGORIES = ['Sports', 'Casual', 'Formal', 'Safety', 'Sandal', 'Slipper', 'Kids', 'Industrial'];

interface SlotState {
  phase: 'idle' | 'uploading' | 'error';
  progress: number;
  error?: string;
  issues?: string[];
}

function Stepper({ step }: { step: number }) {
  const { t } = useI18n();
  const steps = [
    { n: 1, label: t('wiz.step1') },
    { n: 2, label: t('wiz.step2') },
    { n: 3, label: t('wiz.step3') },
  ];
  return (
    <div className="stepper" aria-label="Progress">
      {steps.map((s, i) => (
        <React.Fragment key={s.n}>
          {i > 0 && <div className="step-line" />}
          <div className={`step-chip ${step === s.n ? 'active' : ''} ${step > s.n ? 'done' : ''}`} aria-current={step === s.n ? 'step' : undefined}>
            <span className="num">{step > s.n ? <Icon name="check" size={14} strokeWidth={3} /> : s.n}</span>
            {s.label}
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

export function Wizard() {
  const { t, lang } = useI18n();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { toast } = useToast();

  const [model, setModel] = useState<Model | null>(null);
  const [loading, setLoading] = useState(!!id);
  const [step, setStep] = useState<number>(Number(params.get('step')) === 3 ? 3 : Number(params.get('step')) === 2 ? 2 : 1);
  const [form, setForm] = useState({ model_number: '', product_name: '', material: '', colour: '', size: '', category: '', description: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [savingInfo, setSavingInfo] = useState(false);

  const [uploads, setUploads] = useState<Upload[]>([]);
  const [slots, setSlots] = useState<Record<string, SlotState>>({});
  const [extrasBusy, setExtrasBusy] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [starting, setStarting] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const extraInputRef = useRef<HTMLInputElement | null>(null);

  const modelId = model?.id || id;

  const applyModel = useCallback((m: Model) => {
    setModel(m);
    setUploads(m.uploads || []);
    setForm({
      model_number: m.model_number,
      product_name: m.product_name,
      material: m.material || '',
      colour: m.colour || '',
      size: m.size || '',
      category: m.category || '',
      description: m.description || '',
    });
  }, []);

  const refreshModel = useCallback(async () => {
    if (!modelId) return null;
    try {
      const res = await api<{ model: Model }>(`/api/models/${modelId}`);
      applyModel(res.model);
      return res.model;
    } catch {
      return null;
    }
  }, [modelId, applyModel]);

  // Initial load
  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await api<{ model: Model }>(`/api/models/${id}`);
        if (cancelled) return;
        const m = res.model;
        if (m.status === 'ready' && !params.get('step')) {
          nav(`/models/${m.id}`, { replace: true });
          return;
        }
        applyModel(m);
        const wantStep = Number(params.get('step'));
        if (wantStep === 3 || m.status === 'processing' || m.status === 'failed') setStep(3);
        else if (wantStep === 2 || (m.uploads && m.uploads.length > 0)) setStep(2);
        else setStep(1);
        if (m.status === 'processing' || m.status === 'failed') {
          const j = await api<{ job: Job | null }>(`/api/models/${m.id}/job`);
          if (!cancelled) setJob(j.job);
        }
      } catch (e: any) {
        toast(e.message || t('common.error'), 'error');
        nav('/gallery', { replace: true });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Poll while background removal is pending
  useEffect(() => {
    if (step !== 2) return;
    if (!uploads.some((u) => u.bg_status === 'pending')) return;
    const timer = window.setInterval(() => refreshModel(), 1500);
    return () => window.clearInterval(timer);
  }, [step, uploads, refreshModel]);

  // Poll the real job status while generating
  useEffect(() => {
    if (step !== 3 || !modelId) return;
    let stop = false;
    const poll = async () => {
      try {
        const res = await api<{ job: Job | null }>(`/api/models/${modelId}/job`);
        if (stop) return;
        setJob(res.job);
        if (res.job && res.job.status !== 'queued' && res.job.status !== 'running') {
          if (res.job.status === 'ready') {
            await refreshModel();
          }
        }
      } catch {
        /* keep polling */
      }
    };
    poll();
    const timer = window.setInterval(poll, 1500);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [step, modelId, refreshModel]);

  useEffect(() => {
    if (step !== 3) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const goStep = (n: number) => {
    setStep(n);
    const next = new URLSearchParams(params);
    next.set('step', String(n));
    setParams(next, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const setField = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // ---------------- Step 1 ----------------
  const submitInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.model_number.trim() || !form.product_name.trim()) {
      setFormError(t('wiz.info.error'));
      return;
    }
    setSavingInfo(true);
    try {
      if (!model) {
        const res = await api<{ model: Model }>('/api/models', { method: 'POST', json: form });
        applyModel(res.model);
        nav(`/wizard/${res.model.id}?step=2`, { replace: true });
        setStep(2);
      } else {
        const res = await api<{ model: Model }>(`/api/models/${model.id}`, { method: 'PATCH', json: form });
        applyModel(res.model);
        goStep(2);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setFormError(err.message || t('common.error'));
    } finally {
      setSavingInfo(false);
    }
  };

  // ---------------- Step 2 ----------------
  const setSlot = (angle: string, s: SlotState) => setSlots((prev) => ({ ...prev, [angle]: s }));

  const uploadForSlot = async (angle: string, file: File, replaceId?: string) => {
    if (!modelId) return;
    setSlot(angle, { phase: 'uploading', progress: 0 });
    try {
      const res = await uploadImage(modelId, angle, file, {
        replaceUploadId: replaceId,
        onProgress: (p) => setSlot(angle, { phase: 'uploading', progress: p }),
      });
      setUploads((prev) => {
        let list = prev.filter((u) => u.id !== res.upload.id);
        if (angle !== 'extra') list = list.filter((u) => u.angle !== angle);
        if (replaceId) list = list.filter((u) => u.id !== replaceId);
        // keep server order: checklist order
        return [...list, res.upload].sort((a, b) => a.created_at.localeCompare(b.created_at));
      });
      setSlot(angle, { phase: 'idle', progress: 100 });
    } catch (err: any) {
      setSlot(angle, { phase: 'error', progress: 0, error: err.message || t('common.error'), issues: err.data?.quality?.issues || [] });
    }
  };

  const onPick = (angle: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) uploadForSlot(angle, file);
  };

  const onPickExtra = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !modelId) return;
    setExtrasBusy(true);
    setSlot('extra', { phase: 'uploading', progress: 0 });
    for (let i = 0; i < files.length; i++) {
      await uploadForSlot('extra', files[i]);
    }
    setSlot('extra', { phase: 'idle', progress: 100 });
    setExtrasBusy(false);
  };

  const removeUpload = async (u: Upload) => {
    try {
      await api(`/api/models/${u.model_id}/uploads/${u.id}`, { method: 'DELETE' });
      setUploads((prev) => prev.filter((x) => x.id !== u.id));
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const slotUpload = (angle: string) => uploads.find((u) => u.angle === angle);
  const extras = uploads.filter((u) => u.angle === 'extra');
  const usableCount = uploads.filter((u) => u.quality?.ok !== false).length;

  const startGeneration = async () => {
    if (!modelId) return;
    setGenError(null);
    if (usableCount === 0) {
      setGenError(t('wiz.photos.required'));
      return;
    }
    setStarting(true);
    try {
      await api(`/api/models/${modelId}/generate`, { method: 'POST' });
      const j = await api<{ job: Job | null }>(`/api/models/${modelId}/job`);
      setJob(j.job);
      goStep(3);
    } catch (err: any) {
      setGenError(err.message || t('common.error'));
    } finally {
      setStarting(false);
    }
  };

  const retry = async () => {
    if (!modelId) return;
    try {
      const res = await api<{ job: Job }>(`/api/models/${modelId}/retry`, { method: 'POST' });
      setJob(res.job);
      setNow(Date.now());
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  if (loading) {
    return (
      <div className="center-page">
        <div className="spinner" style={{ width: 40, height: 40, borderRadius: '50%', border: '4px solid #f6e8da', borderTopColor: '#c25a2b', animation: 'spin 0.9s linear infinite' }} />
        {t('common.loading')}
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t('wiz.title')}</h1>
          {model && (
            <p>
              <strong>{model.model_number}</strong> · {model.product_name}
            </p>
          )}
        </div>
      </div>
      <Stepper step={step} />

      {/* ---------------- STEP 1 ---------------- */}
      {step === 1 && (
        <form className="card" onSubmit={submitInfo}>
          <div className="card-title">
            <div className="ico">
              <Icon name="edit" />
            </div>
            <div>
              <h2>{t('wiz.info.heading')}</h2>
              <p className="muted small">{t('wiz.info.sub')}</p>
            </div>
          </div>
          {formError && (
            <div className="alert error mb" role="alert">
              <Icon name="alert" size={18} /> {formError}
            </div>
          )}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="f-number">
                {t('wiz.modelNumber')} <span className="req">{t('common.required')}</span>
              </label>
              <input id="f-number" className="input" value={form.model_number} onChange={(e) => setField('model_number', e.target.value)} placeholder={t('wiz.modelNumber.ph')} required autoFocus />
            </div>
            <div className="field">
              <label htmlFor="f-name">
                {t('wiz.productName')} <span className="req">{t('common.required')}</span>
              </label>
              <input id="f-name" className="input" value={form.product_name} onChange={(e) => setField('product_name', e.target.value)} placeholder={t('wiz.productName.ph')} required />
            </div>
            <div className="field">
              <label htmlFor="f-material">
                {t('wiz.material')} <span className="opt">{t('common.optional')}</span>
              </label>
              <input id="f-material" className="input" list="material-list" value={form.material} onChange={(e) => setField('material', e.target.value)} placeholder={t('wiz.material.pick')} />
              <datalist id="material-list">
                {MATERIALS.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <label htmlFor="f-colour">
                {t('wiz.colour')} <span className="opt">{t('common.optional')}</span>
              </label>
              <input id="f-colour" className="input" value={form.colour} onChange={(e) => setField('colour', e.target.value)} placeholder={t('wiz.colour.ph')} />
            </div>
            <div className="field">
              <label htmlFor="f-size">
                {t('wiz.size')} <span className="opt">{t('common.optional')}</span>
              </label>
              <input id="f-size" className="input" value={form.size} onChange={(e) => setField('size', e.target.value)} placeholder={t('wiz.size.ph')} />
            </div>
            <div className="field">
              <label htmlFor="f-category">
                {t('wiz.category')} <span className="opt">{t('common.optional')}</span>
              </label>
              <input id="f-category" className="input" list="category-list" value={form.category} onChange={(e) => setField('category', e.target.value)} placeholder={t('wiz.category.pick')} />
              <datalist id="category-list">
                {CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="field full">
              <label htmlFor="f-desc">
                {t('wiz.description')} <span className="opt">{t('common.optional')}</span>
              </label>
              <textarea id="f-desc" className="textarea" value={form.description} onChange={(e) => setField('description', e.target.value)} placeholder={t('wiz.description.ph')} maxLength={2000} />
            </div>
          </div>
          <div className="sticky-bar">
            <Link to="/" className="btn btn-ghost">
              <Icon name="arrowLeft" size={17} /> {t('common.cancel')}
            </Link>
            <button type="submit" className="btn btn-primary btn-lg" disabled={savingInfo}>
              {savingInfo ? t('common.saving') : t('wiz.continuePhotos')} {!savingInfo && <Icon name="chevronRight" size={18} />}
            </button>
          </div>
        </form>
      )}

      {/* ---------------- STEP 2 ---------------- */}
      {step === 2 && model && (
        <div>
          <div className="alert info mb">
            <Icon name="camera" size={20} />
            <div className="small">{t('wiz.photos.tip')}</div>
          </div>
          <div className="row between wrap mb">
            <div>
              <h2>{t('wiz.photos.heading')}</h2>
              <p className="muted small">{t('wiz.photos.sub')}</p>
            </div>
            <span className="pill">
              <Icon name="image" size={13} /> {uploads.length} {t('wiz.photos.count')}
            </span>
          </div>

          <div className="photo-grid">
            {CHECKLIST.map((angle, idx) => {
              const u = slotUpload(angle);
              const st = slots[angle];
              const uploading = st?.phase === 'uploading';
              const q = u?.quality;
              return (
                <div key={angle} className={`photo-slot ${u ? 'has-photo' : ''} ${uploading ? 'uploading' : ''}`}>
                  <div className="slot-visual">
                    {u ? (
                      <img src={u.bg_status === 'done' && u.bg_url ? u.bg_url : u.url} alt={t(`wiz.angle.${angle}`)} />
                    ) : (
                      <AngleGuide angle={angle} />
                    )}
                    <span className="slot-tag">
                      {idx + 1}. {t(`wiz.angle.${angle}`)}
                    </span>
                    {u && !uploading && st?.phase !== 'error' && (
                      <span className="slot-check" title={t('wiz.upload.qualityGood')}>
                        <Icon name="check" size={17} strokeWidth={3} />
                      </span>
                    )}
                    {uploading && (
                      <div className="slot-progress">
                        <span>
                          {st.progress >= 100 ? t('wiz.upload.checking') : `${t('wiz.upload.uploading')} ${st.progress}%`}
                        </span>
                        <div className="progress on-dark">
                          <span style={{ width: `${Math.max(4, st.progress)}%` }} />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="slot-body">
                    <div className="slot-hint">{t(`wiz.hint.${angle}`)}</div>

                    {st?.phase === 'error' && (
                      <div className="card-error" role="alert">
                        <Icon name="alert" size={15} />
                        <div>
                          {st.error}
                          {st.issues && st.issues.length > 0 && (
                            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                              {st.issues.map((i) => (
                                <li key={i}>{t(`wiz.upload.issue.${i}`)}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    )}

                    {u && q && (
                      <div className="col gap-sm" style={{ gap: 5 }}>
                        <div className={`status-note ${q.ok ? (q.issues?.length ? 'warn' : 'good') : 'bad'}`}>
                          <Icon name={q.ok ? (q.issues?.length ? 'info' : 'check') : 'alert'} size={16} strokeWidth={2.6} />
                          {q.ok ? (q.issues?.length ? t('wiz.upload.qualityWarn') : t('wiz.upload.qualityGood')) : t('wiz.upload.qualityBad')}
                        </div>
                        {q.issues?.length > 0 && (
                          <div className="tiny" style={{ color: q.ok ? 'var(--amber-600)' : 'var(--red-600)', fontWeight: 600 }}>
                            {q.issues.map((i) => t(`wiz.upload.issue.${i}`)).join(' · ')}
                          </div>
                        )}
                        <details className="slot-details">
                          <summary>{t('wiz.upload.details')}</summary>
                          <div className="slot-details-body">
                            <span>{u.width}×{u.height}</span>
                            {u.bg_status === 'done' && <span>{t('wiz.upload.bgDone')}</span>}
                            {u.bg_status === 'pending' && <span>{t('wiz.upload.removingBg')}</span>}
                            {u.bg_status === 'failed' && <span>{t('wiz.upload.bgWillRun')}</span>}
                          </div>
                        </details>
                      </div>
                    )}

                    <div className="slot-actions">
                      <input
                        ref={(el) => {
                          inputRefs.current[angle] = el;
                        }}
                        className="upload-input"
                        type="file"
                        accept="image/*"
                        id={`file-${angle}`}
                        onChange={(e) => onPick(angle, e)}
                      />
                      <label htmlFor={`file-${angle}`} className={`btn ${u ? 'btn-sm' : 'btn-primary btn-take'}`} style={{ pointerEvents: uploading ? 'none' : 'auto', opacity: uploading ? 0.6 : 1 }}>
                        <Icon name={u ? 'refresh' : 'camera'} size={u ? 15 : 20} /> {u ? t('wiz.upload.replace') : t('wiz.upload.takePhoto')}
                      </label>
                      {u && (
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => removeUpload(u)} disabled={uploading}>
                          <Icon name="trash" size={15} /> {t('wiz.upload.remove')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="extra-box mt">
            <div className="row between wrap">
              <div>
                <h3>{t('wiz.photos.extraTitle')}</h3>
                <p className="muted small">{t('wiz.photos.extraSub')}</p>
              </div>
              <input ref={extraInputRef} className="upload-input" type="file" accept="image/*" multiple id="file-extra" onChange={onPickExtra} />
              <label htmlFor="file-extra" className={`btn ${extrasBusy ? '' : 'btn-dark'}`} style={{ pointerEvents: extrasBusy ? 'none' : 'auto' }}>
                <Icon name="plus" size={16} /> {extrasBusy ? t('wiz.upload.uploading') : t('wiz.photos.more')}
              </label>
            </div>
            {slots['extra']?.phase === 'error' && <div className="card-error mt">{slots['extra'].error}</div>}
            {extras.length > 0 && (
              <div className="extra-thumbs">
                {extras.map((u) => (
                  <div className="extra-thumb" key={u.id}>
                    <img src={u.bg_status === 'done' && u.bg_url ? u.bg_url : u.url} alt={u.original_name} />
                    <button type="button" onClick={() => removeUpload(u)}>
                      {t('wiz.upload.remove')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sticky-bar">
            <button type="button" className="btn btn-ghost" onClick={() => goStep(1)}>
              <Icon name="arrowLeft" size={17} /> {t('wiz.photos.back')}
            </button>
            <div className="row wrap" style={{ gap: 10, justifyContent: 'flex-end', flex: 1 }}>
              {usableCount === 0 && <span className="pill amber">{t('wiz.photos.required')}</span>}
              <button type="button" className="btn btn-primary btn-lg" onClick={startGeneration} disabled={starting || usableCount === 0 || uploadingAny(slots)}>
                <Icon name="spark" size={18} /> {starting ? t('wiz.gen.queued') : t('wiz.photos.generate')}
              </button>
            </div>
          </div>
          {genError && (
            <div className="alert error mt" role="alert">
              <Icon name="alert" size={18} /> {genError}
            </div>
          )}
          <p className="small muted mt">{t('wiz.photos.recommended')}</p>
          <p className="small muted" style={{ marginTop: 6 }}>
            {t('wiz.gen.reconNote')}
          </p>
        </div>
      )}

      {/* ---------------- STEP 3 ---------------- */}
      {step === 3 && model && (
        <GeneratePanel
          model={model}
          job={job}
          lang={lang}
          now={now}
          onRetry={retry}
          onBackToPhotos={() => {
            refreshModel();
            goStep(2);
          }}
        />
      )}
    </div>
  );
}

function uploadingAny(slots: Record<string, SlotState>) {
  return Object.values(slots).some((s) => s.phase === 'uploading');
}

function GeneratePanel({
  model,
  job,
  lang,
  now,
  onRetry,
  onBackToPhotos,
}: {
  model: Model;
  job: Job | null;
  lang: string;
  now: number;
  onRetry: () => void;
  onBackToPhotos: () => void;
}) {
  const { t } = useI18n();
  const [retrying, setRetrying] = useState(false);
  const status = job?.status || (model.status === 'processing' ? 'queued' : model.status === 'failed' ? 'failed' : 'queued');
  const ready = status === 'ready' || model.status === 'ready';
  const failed = status === 'failed' && !ready;
  const running = !ready && !failed;
  const currentIdx = useMemo(() => {
    if (ready) return STAGE_ORDER.length - 1;
    const idx = STAGE_ORDER.indexOf((job?.stage || 'validating_images') as any);
    return idx < 0 ? 1 : idx;
  }, [job?.stage, ready]);

  const elapsed = job?.started_at ? Math.max(0, Math.floor(((job.finished_at ? new Date(job.finished_at).getTime() : now) - new Date(job.started_at).getTime()) / 1000)) : 0;
  const mm = Math.floor(elapsed / 60);
  const ss = String(elapsed % 60).padStart(2, '0');
  const progress = ready ? 100 : job?.progress || 0;

  const doRetry = async () => {
    setRetrying(true);
    await onRetry();
    setRetrying(false);
  };

  return (
    <div className="detail-grid">
      <div className="card">
        <div className="card-title">
          <div className="ico" style={{ background: ready ? 'var(--green-100)' : failed ? 'var(--red-100)' : 'var(--blue-100)', color: ready ? 'var(--green-600)' : failed ? 'var(--red-600)' : 'var(--navy-700)' }}>
            <Icon name={ready ? 'check' : failed ? 'alert' : 'spark'} />
          </div>
          <div>
            <h2>{ready ? t('stage.ready') : failed ? t('wiz.gen.failed') : t('wiz.gen.heading')}</h2>
            <p className="muted small">{t('wiz.gen.sub')}</p>
          </div>
        </div>

        <div className="row between mb">
          <span className={`pill ${ready ? 'ready' : failed ? 'failed' : 'processing'}`} style={{ fontSize: '0.9rem', padding: '6px 12px' }}>
            <Icon name={ready ? 'check' : failed ? 'alert' : 'rotate'} size={15} strokeWidth={2.6} />
            {ready ? t('stage.ready') : status === 'queued' ? t('wiz.gen.queued') : t(`stage.${job?.stage || 'validating_images'}`)}
          </span>
          <span className="small muted">
            {job?.started_at && (
              <>
                {t('wiz.gen.elapsed')}: {mm}:{ss}
              </>
            )}
          </span>
        </div>
        <div className="progress" style={{ height: 14 }}>
          <span style={{ width: `${Math.max(progress > 0 ? 2 : 0, progress)}%`, background: failed ? 'var(--red-500)' : ready ? 'var(--green-500)' : undefined }} />
        </div>
        <div className="row between small muted" style={{ marginTop: 6 }}>
          <span>{running ? job?.message || t('wiz.gen.queued') : ready ? t('stage.ready') : t('wiz.gen.failed')}</span>
          <strong>{progress.toFixed(0)}%</strong>
        </div>
        {running && (
          <p className="gen-time-note">
            <Icon name="info" size={15} /> {t('wiz.gen.timeNote')}
          </p>
        )}

        <div className="divider" />
        <div className="stage-list">
          {STAGE_ORDER.map((s, i) => {
            const done = ready ? true : i < currentIdx;
            const active = !ready && !failed && i === currentIdx;
            const isFailed = failed && i === (currentIdx < 1 ? 1 : currentIdx);
            return (
              <div key={s} className={`stage-item ${done ? 'done' : ''} ${active ? 'active' : ''} ${isFailed ? 'failed' : ''}`}>
                <span className="stage-dot">{done ? <Icon name="check" size={14} strokeWidth={3} /> : isFailed ? <Icon name="close" size={14} strokeWidth={3} /> : i + 1}</span>
                <span className="grow">{t(`stage.${s}`)}</span>
                {active && <span className="small muted">{((job?.stage_progress || 0) * 100).toFixed(0)}%</span>}
              </div>
            );
          })}
        </div>

        {failed && (
          <>
            <div className="alert error mt" role="alert">
              <Icon name="alert" size={20} />
              <div>
                <strong>{t('wiz.gen.failed')}</strong>
                <div>{job?.error || model.last_error || t('common.error')}</div>
                {job?.attempts ? (
                  <div className="small">
                    {t('wiz.gen.attempt')}: {job.attempts}
                  </div>
                ) : null}
              </div>
            </div>
            {job?.log_tail && (
              <details className="mt">
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t('wiz.gen.details')}</summary>
                <div className="log-box mt">{job.log_tail}</div>
              </details>
            )}
            <div className="row wrap mt">
              <button className="btn btn-primary btn-lg" onClick={doRetry} disabled={retrying}>
                <Icon name="refresh" size={18} /> {retrying ? t('wiz.gen.queued') : t('wiz.gen.retry')}
              </button>
              <button className="btn btn-lg" onClick={onBackToPhotos}>
                <Icon name="camera" size={18} /> {t('wiz.photos.heading')}
              </button>
            </div>
          </>
        )}

        {ready && (
          <div className="row wrap mt">
            <Link to={`/models/${model.id}`} className="btn btn-primary btn-lg">
              <Icon name="cube" size={18} /> {t('wiz.gen.openModel')}
            </Link>
            <Link to="/gallery" className="btn btn-lg">
              <Icon name="gallery" size={18} /> {t('wiz.gen.openGallery')}
            </Link>
            <button className="btn btn-lg" onClick={onBackToPhotos}>
              <Icon name="camera" size={18} /> {t('wiz.photos.more')}
            </button>
          </div>
        )}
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
              <dt>{t('model.created')}</dt>
              <dd>{fmtDate(model.created_at, lang)}</dd>
            </div>
            <div className="spec">
              <dt>{t('wiz.photos.count')}</dt>
              <dd>{model.upload_count}</dd>
            </div>
          </dl>
          {job?.finished_at && ready && (
            <>
              <div className="divider" />
              <dl className="spec-list">
                <div className="spec">
                  <dt>{t('model.triangles')}</dt>
                  <dd>{model.tri_count.toLocaleString()}</dd>
                </div>
                <div className="spec">
                  <dt>{t('model.texture')}</dt>
                  <dd>
                    {model.texture_res > 0 ? `${model.texture_res}×${model.texture_res}` : t('model.vertexColours')}
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
        <div className="alert info small">
          <Icon name="info" size={18} />
          <div>
            {t('wiz.gen.note')}
            <div style={{ marginTop: 6 }}>{t('wiz.gen.reconNote')}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
