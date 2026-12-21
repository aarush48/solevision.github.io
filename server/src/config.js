import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
export const DATA_DIR = process.env.SOLEVISION_DATA_DIR || path.join(ROOT, 'data');
export const ENGINE_DIR = path.join(ROOT, 'engine');
export const DIST_DIR = path.join(ROOT, 'dist');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const MODELS_DIR = path.join(DATA_DIR, 'models');
export const JOBS_DIR = path.join(DATA_DIR, 'jobs');
export const THUMBS_DIR = path.join(DATA_DIR, 'thumbnails');
export const DB_PATH = path.join(DATA_DIR, 'solevision.db');

for (const dir of [DATA_DIR, UPLOADS_DIR, MODELS_DIR, JOBS_DIR, THUMBS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const PORT = Number(process.env.PORT || 3001);
export const IS_PROD = process.env.NODE_ENV === 'production';

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, 'jwt.secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
import crypto from 'node:crypto';
export const JWT_SECRET = loadSecret();
export const COOKIE_NAME = 'sv_session';

export const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@solevision.local';
export const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'solevision123';

// Python interpreter for the reconstruction engine
export const ENGINE_PYTHON =
  process.env.SOLEVISION_PYTHON ||
  (process.platform === 'win32'
    ? path.join(ENGINE_DIR, '.venv', 'Scripts', 'python.exe')
    : path.join(ENGINE_DIR, '.venv', 'bin', 'python'));

export const JOB_TIMEOUT_MS = Number(process.env.SOLEVISION_JOB_TIMEOUT_MS || 45 * 60 * 1000);

// Angles accepted for upload. First 8 are the checklist views, extras are free-form.
export const CHECKLIST_ANGLES = [
  'top',
  'bottom',
  'front',
  'back',
  'left',
  'right',
  'front_angled',
  'rear_angled',
];

export const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
