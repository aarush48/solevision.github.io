// Server-side automatic image quality checks (run on every uploaded photo).
import sharp from 'sharp';

const ANALYSIS_SIZE = 384;

function laplacianVariance(gray, w, h) {
  // 3x3 Laplacian kernel over the interior pixels -> variance measures sharpness.
  let n = 0;
  let sum = 0;
  let sumSq = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v =
        4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/**
 * Inspect an image file and return real measured quality data.
 * `ok` is true when no blocking problem was found (warnings are allowed).
 */
export async function analyseImage(filePath) {
  let meta;
  try {
    meta = await sharp(filePath).metadata();
  } catch (err) {
    return {
      ok: false,
      score: 0,
      blocking: true,
      issues: ['unreadable'],
      error: `The file is not a readable image (${err.message})`,
    };
  }
  const width = meta.width || 0;
  const height = meta.height || 0;
  const format = meta.format || 'unknown';
  if (!width || !height) {
    return { ok: false, score: 0, blocking: true, issues: ['unreadable'], width, height, format };
  }

  let data, info;
  try {
    const res = await sharp(filePath)
      .rotate()
      .flatten({ background: '#808080' })
      .greyscale()
      .resize(ANALYSIS_SIZE, ANALYSIS_SIZE, { fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    data = res.data;
    info = res.info;
  } catch (err) {
    return { ok: false, score: 0, blocking: true, issues: ['unreadable'], width, height, format, error: err.message };
  }

  const w = info.width;
  const h = info.height;
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  const mean = sum / data.length;
  let varSum = 0;
  for (let i = 0; i < data.length; i++) {
    const d = data[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / data.length);
  const lapVar = laplacianVariance(data, w, h);
  // Normalise sharpness relative to image scale (analysis is always <= 384 px)
  const sharpness = Math.round(lapVar * 10) / 10;

  const issues = [];
  const blockingIssues = [];
  if (width < 640 || height < 640) issues.push('low_resolution');
  if (width < 300 || height < 300) blockingIssues.push('too_small');
  if (sharpness < 28) issues.push('blurry');
  if (sharpness < 6) blockingIssues.push('too_blurry');
  if (mean < 45) issues.push('too_dark');
  if (mean > 228) issues.push('too_bright');
  if (std < 18) issues.push('low_contrast');

  let score = 100;
  score -= Math.min(30, Math.max(0, (28 - sharpness) * 1.2));
  score -= Math.min(25, Math.max(0, (640 - Math.min(width, height)) / 14));
  score -= Math.min(15, Math.abs(mean - 135) / 8);
  score -= Math.min(10, Math.max(0, (18 - std) * 0.6));
  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    ok: blockingIssues.length === 0,
    score,
    blocking: blockingIssues.length > 0,
    issues: [...new Set([...blockingIssues, ...issues])],
    width,
    height,
    format,
    bytes: meta.size || 0,
    sharpness,
    brightness: Math.round(mean),
    contrast: Math.round(std * 10) / 10,
    measured_at: new Date().toISOString(),
  };
}
