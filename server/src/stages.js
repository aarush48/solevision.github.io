// Real backend stages of a generation job, in order.
// These are the ONLY statuses the UI shows. Progress comes from the worker
// (actual files / inference / export steps), never from a timer.
export const STAGES = [
  { key: 'uploading_photographs', weight: 0.0, label: 'Uploading photographs' },
  { key: 'validating_images', weight: 0.06, label: 'Validating images' },
  { key: 'processing_photographs', weight: 0.16, label: 'Processing photographs' },
  { key: 'reconstructing_geometry', weight: 0.42, label: 'Reconstructing geometry' },
  { key: 'generating_textures', weight: 0.22, label: 'Generating textures' },
  { key: 'optimising_model', weight: 0.10, label: 'Optimising the model' },
  { key: 'saving_to_gallery', weight: 0.04, label: 'Saving to gallery' },
  { key: 'ready', weight: 0.0, label: 'Model ready' },
];

export const STAGE_INDEX = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
export const STAGE_LABELS = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));

/** Convert (stage, stageProgress 0..1) into overall progress 0..100. */
export function overallProgress(stage, stageProgress = 0) {
  const idx = STAGE_INDEX[stage];
  if (idx === undefined) return 0;
  if (stage === 'ready') return 100;
  const p = Math.max(0, Math.min(1, Number(stageProgress) || 0));
  let total = 0;
  for (let i = 0; i < idx; i++) total += STAGES[i].weight;
  total += STAGES[idx].weight * p;
  return Math.round(total * 1000) / 10;
}

export function nextStage(stage) {
  const idx = STAGE_INDEX[stage];
  if (idx === undefined || idx >= STAGES.length - 1) return null;
  return STAGES[idx + 1].key;
}
