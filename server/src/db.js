import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { DB_PATH, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } from './config.js';

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  model_number TEXT NOT NULL UNIQUE,
  product_name TEXT NOT NULL,
  material TEXT DEFAULT '',
  colour TEXT DEFAULT '',
  size TEXT DEFAULT '',
  category TEXT DEFAULT '',
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  thumbnail_file TEXT,
  glb_file TEXT,
  glb_bytes INTEGER DEFAULT 0,
  tri_count INTEGER DEFAULT 0,
  vert_count INTEGER DEFAULT 0,
  texture_res INTEGER DEFAULT 0,
  engine TEXT,
  engine_meta TEXT DEFAULT '{}',
  dim_length_mm REAL,
  dim_width_mm REAL,
  dim_height_mm REAL,
  dim_weight_g REAL,
  dims_note TEXT DEFAULT '',
  colour_variants TEXT DEFAULT '[]',
  sizes TEXT DEFAULT '[]',
  last_error TEXT,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  angle TEXT NOT NULL,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT,
  bytes INTEGER,
  width INTEGER,
  height INTEGER,
  quality TEXT DEFAULT '{}',
  bg_status TEXT DEFAULT 'pending',
  bg_file TEXT,
  bg_error TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'uploading_photographs',
  stage_progress REAL DEFAULT 0,
  progress REAL DEFAULT 0,
  message TEXT DEFAULT '',
  error TEXT,
  attempts INTEGER DEFAULT 0,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  log_file TEXT,
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  model_id TEXT NOT NULL,
  label TEXT DEFAULT '',
  expires_at TEXT,
  revoked INTEGER DEFAULT 0,
  view_count INTEGER DEFAULT 0,
  last_viewed_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE INDEX IF NOT EXISTS idx_uploads_model ON uploads(model_id);
CREATE INDEX IF NOT EXISTS idx_jobs_model ON jobs(model_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_shares_model ON share_links(model_id);
`);

const DEFAULT_SETTINGS = {
  company_name: 'SoleVision AI',
  company_tagline: 'Precision soles, presented in 3D',
  company_website: '',
};

export const getSetting = (key) => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : DEFAULT_SETTINGS[key] ?? '';
};
export const setSetting = (key, value) => {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value ?? ''));
};

// Seed defaults once
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  if (!db.prepare('SELECT 1 FROM settings WHERE key = ?').get(k)) setSetting(k, v);
}

export const SEEDED_ADMIN = !db.prepare('SELECT 1 FROM users LIMIT 1').get();
if (SEEDED_ADMIN) {
  db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?,?,?,?,?,?)').run(
    crypto.randomUUID(),
    SEED_ADMIN_EMAIL.toLowerCase(),
    'Factory Admin',
    bcrypt.hashSync(SEED_ADMIN_PASSWORD, 10),
    'admin',
    new Date().toISOString()
  );
}

export function newId() {
  return crypto.randomBytes(8).toString('hex');
}

export function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
