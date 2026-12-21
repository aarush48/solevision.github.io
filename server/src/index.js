import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ALLOWED_MIME,
  CHECKLIST_ANGLES,
  COOKIE_NAME,
  DATA_DIR,
  DIST_DIR,
  IS_PROD,
  MAX_UPLOAD_BYTES,
  MODELS_DIR,
  PORT,
  ROOT,
  THUMBS_DIR,
  UPLOADS_DIR,
  ENGINE_DIR,
} from './config.js';
import { db, getSetting, setSetting, newId, parseJson, SEEDED_ADMIN } from './db.js';
import { attachUser, clearSessionCookie, publicUser, requireAdmin, requireAuth, setSessionCookie, signSession } from './auth.js';
import { analyseImage } from './quality.js';
import { engineStatus, invalidateEngineStatus } from './engine.js';
import { enqueueGeneration, failQueuedForModel, initWorker, jobPublic, latestJob, logTail, queuePrep, retryJob } from './worker.js';
import { CHECKLIST_ANGLES as ANGLES } from './config.js';

const app = express();
app.disable('x-powered-by');
// The app runs behind a local reverse proxy (Cloudflare tunnel, Caddy, Nginx): trust only loopback
// so req.ip / req.secure read the X-Forwarded-* headers from that proxy.
app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  // Customer presentation pages are private: never index them or pass the token onwards.
  if (req.path.startsWith('/present/') || req.path.startsWith('/api/present/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }
  next();
});
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use(attachUser);

const TMP_DIR = path.join(DATA_DIR, 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });

const upload = multer({
  dest: TMP_DIR,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) cb(null, true);
    else cb(new Error('Unsupported file type. Use JPG, PNG, WEBP or HEIC photos.'));
  },
});

const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function getModel(id) {
  return db.prepare('SELECT * FROM models WHERE id = ?').get(id);
}

function uploadPublic(u) {
  return {
    id: u.id,
    model_id: u.model_id,
    angle: u.angle,
    original_name: u.original_name,
    bytes: u.bytes,
    width: u.width,
    height: u.height,
    quality: parseJson(u.quality, {}),
    bg_status: u.bg_status,
    bg_error: u.bg_error || null,
    created_at: u.created_at,
    url: `/api/models/${u.model_id}/uploads/${u.id}/file`,
    bg_url: u.bg_status === 'done' ? `/api/models/${u.model_id}/uploads/${u.id}/bg` : null,
  };
}

function modelPublic(row, { detail = false } = {}) {
  if (!row) return null;
  const creator = row.created_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(row.created_by) : null;
  const job = latestJob(row.id);
  const uploadCount = db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE model_id = ?').get(row.id).c;
  const shareCount = db.prepare('SELECT COUNT(*) AS c FROM share_links WHERE model_id = ? AND revoked = 0').get(row.id).c;
  const v = encodeURIComponent(row.updated_at || '');
  const base = {
    id: row.id,
    model_number: row.model_number,
    product_name: row.product_name,
    material: row.material || '',
    colour: row.colour || '',
    size: row.size || '',
    category: row.category || '',
    description: row.description || '',
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    created_by_name: creator?.name || '',
    thumbnail_url: row.thumbnail_file ? `/api/models/${row.id}/thumbnail?v=${v}` : null,
    model_url: row.glb_file ? `/api/models/${row.id}/model.glb?v=${v}` : null,
    glb_bytes: row.glb_bytes || 0,
    tri_count: row.tri_count || 0,
    vert_count: row.vert_count || 0,
    texture_res: row.texture_res || 0,
    engine: row.engine || '',
    engine_meta: parseJson(row.engine_meta, {}),
    dimensions: {
      length_mm: row.dim_length_mm,
      width_mm: row.dim_width_mm,
      height_mm: row.dim_height_mm,
      weight_g: row.dim_weight_g,
      note: row.dims_note || '',
      calibrated: false,
    },
    colour_variants: parseJson(row.colour_variants, []),
    sizes: parseJson(row.sizes, []),
    last_error: row.last_error || null,
    upload_count: uploadCount,
    share_count: shareCount,
    latest_job: job ? { ...jobPublic(job), log_tail: job.status === 'failed' ? logTail(job, 12) : undefined } : null,
  };
  if (detail) {
    base.uploads = db.prepare('SELECT * FROM uploads WHERE model_id = ? ORDER BY created_at').all(row.id).map(uploadPublic);
    base.shares = db
      .prepare('SELECT * FROM share_links WHERE model_id = ? ORDER BY created_at DESC')
      .all(row.id)
      .map((s) => ({
        id: s.id,
        token: s.token,
        label: s.label,
        expires_at: s.expires_at,
        revoked: !!s.revoked,
        view_count: s.view_count,
        last_viewed_at: s.last_viewed_at,
        created_at: s.created_at,
        url: `/present/${s.token}`,
        active: !s.revoked && (!s.expires_at || s.expires_at > now()),
      }));
  }
  return base;
}

function cleanText(v, max = 200) {
  return String(v ?? '').trim().slice(0, max);
}
function toNumberOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseColourVariants(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((c) => ({ name: cleanText(c?.name, 60), hex: String(c?.hex || '').slice(0, 9) }))
    .filter((c) => c.name && /^#[0-9a-fA-F]{3,8}$/.test(c.hex))
    .slice(0, 12);
}
function parseSizes(input) {
  if (!Array.isArray(input)) return [];
  return input.map((s) => cleanText(s, 30)).filter(Boolean).slice(0, 20);
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
// Simple in-memory brake on password guessing: 10 wrong tries per account/IP per 10 minutes.
const loginFails = new Map();
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
function loginKey(req, email) {
  return `${req.ip || 'unknown'}|${email}`;
}
function loginBlocked(key) {
  const rec = loginFails.get(key);
  if (!rec) return 0;
  if (Date.now() - rec.first > LOGIN_WINDOW_MS) {
    loginFails.delete(key);
    return 0;
  }
  return rec.count >= LOGIN_MAX_FAILS ? Math.ceil((rec.first + LOGIN_WINDOW_MS - Date.now()) / 1000) : 0;
}

app.post('/api/auth/login', (req, res) => {
  const email = cleanText(req.body?.email, 200).toLowerCase();
  const password = String(req.body?.password || '');
  const key = loginKey(req, email);
  const waitS = loginBlocked(key);
  if (waitS > 0) {
    res.setHeader('Retry-After', String(waitS));
    return res.status(429).json({ error: `Too many wrong attempts. Try again in ${Math.ceil(waitS / 60)} minute(s).` });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    const rec = loginFails.get(key);
    if (!rec || Date.now() - rec.first > LOGIN_WINDOW_MS) loginFails.set(key, { count: 1, first: Date.now() });
    else rec.count++;
    if (loginFails.size > 5000) loginFails.clear(); // bound memory
    return res.status(401).json({ error: 'Wrong email or password' });
  }
  loginFails.delete(key);
  setSessionCookie(res, signSession(user), req);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  res.json({
    user: req.user,
    seed_admin: SEEDED_ADMIN && !req.user,
    defaults: { company_name: getSetting('company_name'), company_tagline: getSetting('company_tagline') },
  });
});

app.post('/api/auth/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(currentPassword || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Current password is wrong' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(newPassword), 10), user.id);
  res.json({ ok: true });
});

// Users (admin only)
app.get('/api/users', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT id, email, name, role, created_at FROM users ORDER BY created_at').all();
  res.json({ users: rows });
});

app.post('/api/users', requireAdmin, (req, res) => {
  const name = cleanText(req.body?.name, 80);
  const email = cleanText(req.body?.email, 200).toLowerCase();
  const password = String(req.body?.password || '');
  const role = req.body?.role === 'admin' ? 'admin' : 'employee';
  if (!name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Name and a valid email are required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return res.status(409).json({ error: 'A user with this email already exists' });
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?,?,?,?,?,?)').run(
    id,
    email,
    name,
    bcrypt.hashSync(password, 10),
    role,
    now()
  );
  res.status(201).json({ user: db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(id) });
});

app.delete('/api/users/:id', requireAdmin, (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.role === 'admin') {
    const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
    if (admins <= 1) return res.status(400).json({ error: 'At least one admin account is required' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
app.get('/api/dashboard', requireAuth, (req, res) => {
  const counts = db
    .prepare("SELECT status, COUNT(*) AS c FROM models GROUP BY status")
    .all()
    .reduce((acc, r) => ({ ...acc, [r.status]: r.c }), {});
  const total = db.prepare('SELECT COUNT(*) AS c FROM models').get().c;
  const recent = db.prepare('SELECT * FROM models ORDER BY created_at DESC LIMIT 6').all().map((m) => modelPublic(m));
  const activeJobs = db
    .prepare(
      `SELECT j.*, m.model_number, m.product_name FROM jobs j JOIN models m ON m.id = j.model_id
       WHERE j.status IN ('queued', 'running') ORDER BY j.created_at ASC LIMIT 5`
    )
    .all()
    .map((j) => ({ ...jobPublic(j), model_number: j.model_number, product_name: j.product_name }));
  const recentFailures = db
    .prepare(
      `SELECT j.*, m.model_number, m.product_name FROM jobs j JOIN models m ON m.id = j.model_id
       WHERE j.status = 'failed' ORDER BY j.finished_at DESC LIMIT 3`
    )
    .all()
    .map((j) => ({ ...jobPublic(j), model_number: j.model_number, product_name: j.product_name }));
  const totalViews = db.prepare('SELECT COALESCE(SUM(view_count), 0) AS c FROM share_links').get().c;
  const activeShares = db.prepare('SELECT COUNT(*) AS c FROM share_links WHERE revoked = 0').get().c;
  const values = db.prepare('SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM models').get();
  res.json({
    total_models: total,
    ready_models: counts.ready || 0,
    generating_models: (counts.processing || 0) + (counts.queued || 0),
    failed_models: counts.failed || 0,
    draft_models: counts.draft || 0,
    total_views: totalViews,
    active_shares: activeShares,
    active_jobs: activeJobs,
    recent_failures: recentFailures,
    recent_models: recent,
    first_created: values.first,
  });
});

// ---------------------------------------------------------------------------
// Models (CRUD)
// ---------------------------------------------------------------------------
app.get('/api/models', requireAuth, (req, res) => {
  const q = cleanText(req.query.q, 100).toLowerCase();
  const category = cleanText(req.query.category, 60);
  const material = cleanText(req.query.material, 60);
  const status = cleanText(req.query.status, 30);
  const sort = cleanText(req.query.sort, 30) || 'newest';
  const orderMap = {
    newest: 'created_at DESC',
    oldest: 'created_at ASC',
    name: 'product_name COLLATE NOCASE ASC',
    number: 'model_number COLLATE NOCASE ASC',
    updated: 'updated_at DESC',
  };
  const order = orderMap[sort] || orderMap.newest;
  const where = [];
  const params = {};
  if (q) {
    where.push(`(LOWER(model_number) LIKE @q OR LOWER(product_name) LIKE @q OR LOWER(material) LIKE @q OR LOWER(colour) LIKE @q OR LOWER(category) LIKE @q OR LOWER(description) LIKE @q)`);
    params.q = `%${q}%`;
  }
  if (category) {
    where.push('category = @category');
    params.category = category;
  }
  if (material) {
    where.push('material = @material');
    params.material = material;
  }
  if (status) {
    where.push('status = @status');
    params.status = status;
  }
  const sql = `SELECT * FROM models ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order}`;
  const rows = db.prepare(sql).all(params);
  const facets = {
    categories: db.prepare("SELECT DISTINCT category FROM models WHERE category != '' ORDER BY category").all().map((r) => r.category),
    materials: db.prepare("SELECT DISTINCT material FROM models WHERE material != '' ORDER BY material").all().map((r) => r.material),
  };
  res.json({ models: rows.map((m) => modelPublic(m)), facets });
});

app.get('/api/models/:id', requireAuth, (req, res) => {
  const row = getModel(req.params.id);
  if (!row) return res.status(404).json({ error: 'Model not found' });
  res.json({ model: modelPublic(row, { detail: true }) });
});

function readModelInput(body, existing = {}) {
  const model_number = body.model_number !== undefined ? cleanText(body.model_number, 60) : existing.model_number;
  const product_name = body.product_name !== undefined ? cleanText(body.product_name, 120) : existing.product_name;
  const errors = [];
  if (!model_number) errors.push('Sole model number is required');
  if (!product_name) errors.push('Product name is required');
  const dims = body.dimensions || {};
  const data = {
    model_number,
    product_name,
    material: body.material !== undefined ? cleanText(body.material, 80) : existing.material || '',
    colour: body.colour !== undefined ? cleanText(body.colour, 60) : existing.colour || '',
    size: body.size !== undefined ? cleanText(body.size, 60) : existing.size || '',
    category: body.category !== undefined ? cleanText(body.category, 60) : existing.category || '',
    description: body.description !== undefined ? cleanText(body.description, 2000) : existing.description || '',
    dim_length_mm: body.dimensions !== undefined ? toNumberOrNull(dims.length_mm) : existing.dim_length_mm,
    dim_width_mm: body.dimensions !== undefined ? toNumberOrNull(dims.width_mm) : existing.dim_width_mm,
    dim_height_mm: body.dimensions !== undefined ? toNumberOrNull(dims.height_mm) : existing.dim_height_mm,
    dim_weight_g: body.dimensions !== undefined ? toNumberOrNull(dims.weight_g) : existing.dim_weight_g,
    dims_note: body.dimensions !== undefined ? cleanText(dims.note, 300) : existing.dims_note || '',
    colour_variants: body.colour_variants !== undefined ? parseColourVariants(body.colour_variants) : existing.colour_variants || '[]',
    sizes: body.sizes !== undefined ? parseSizes(body.sizes) : existing.sizes || '[]',
  };
  return { data, errors };
}

app.post('/api/models', requireAuth, (req, res) => {
  const { data, errors } = readModelInput(req.body || {}, {});
  if (errors.length) return res.status(400).json({ error: errors.join('. ') });
  if (db.prepare('SELECT 1 FROM models WHERE LOWER(model_number) = LOWER(?)').get(data.model_number)) {
    return res.status(409).json({ error: `Model number "${data.model_number}" already exists` });
  }
  const id = newId();
  const ts = now();
  db.prepare(
    `INSERT INTO models (id, model_number, product_name, material, colour, size, category, description, status, created_by, created_at, updated_at,
       dim_length_mm, dim_width_mm, dim_height_mm, dim_weight_g, dims_note, colour_variants, sizes)
     VALUES (@id, @model_number, @product_name, @material, @colour, @size, @category, @description, 'draft', @created_by, @ts, @ts,
       @dim_length_mm, @dim_width_mm, @dim_height_mm, @dim_weight_g, @dims_note, @colour_variants, @sizes)`
  ).run({
    id,
    ...data,
    colour_variants: typeof data.colour_variants === 'string' ? data.colour_variants : JSON.stringify(data.colour_variants),
    sizes: typeof data.sizes === 'string' ? data.sizes : JSON.stringify(data.sizes),
    created_by: req.user.id,
    ts,
  });
  res.status(201).json({ model: modelPublic(getModel(id), { detail: true }) });
});

app.patch('/api/models/:id', requireAuth, (req, res) => {
  const existing = getModel(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Model not found' });
  const { data, errors } = readModelInput(req.body || {}, existing);
  if (errors.length) return res.status(400).json({ error: errors.join('. ') });
  const clash = db.prepare('SELECT id FROM models WHERE LOWER(model_number) = LOWER(?) AND id != ?').get(data.model_number, existing.id);
  if (clash) return res.status(409).json({ error: `Model number "${data.model_number}" already exists` });
  const colour_variants = typeof data.colour_variants === 'string' ? data.colour_variants : JSON.stringify(data.colour_variants);
  const sizes = typeof data.sizes === 'string' ? data.sizes : JSON.stringify(data.sizes);
  db.prepare(
    `UPDATE models SET model_number = @model_number, product_name = @product_name, material = @material, colour = @colour, size = @size,
       category = @category, description = @description, dim_length_mm = @dim_length_mm, dim_width_mm = @dim_width_mm, dim_height_mm = @dim_height_mm,
       dim_weight_g = @dim_weight_g, dims_note = @dims_note, colour_variants = @colour_variants, sizes = @sizes, updated_at = @updated_at
     WHERE id = @id`
  ).run({ ...data, colour_variants, sizes, updated_at: now(), id: existing.id });
  res.json({ model: modelPublic(getModel(existing.id), { detail: true }) });
});

function removeModelFiles(id) {
  for (const dir of [path.join(UPLOADS_DIR, id), path.join(MODELS_DIR, id)]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  for (const file of [path.join(THUMBS_DIR, `${id}.png`)]) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
  }
}

app.delete('/api/models/:id', requireAuth, (req, res) => {
  const existing = getModel(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Model not found' });
  failQueuedForModel(existing.id, 'Model was deleted');
  db.prepare('DELETE FROM models WHERE id = ?').run(existing.id);
  removeModelFiles(existing.id);
  res.json({ ok: true });
});

app.post('/api/models/:id/duplicate', requireAuth, (req, res) => {
  const existing = getModel(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Model not found' });
  if (existing.status !== 'ready' || !existing.glb_file || !fs.existsSync(existing.glb_file)) {
    return res.status(400).json({ error: 'Only a model that is ready can be duplicated' });
  }
  // unique copy number
  let n = 1;
  let number;
  do {
    number = `${existing.model_number}-C${n}`.slice(0, 60);
    n++;
  } while (db.prepare('SELECT 1 FROM models WHERE LOWER(model_number) = LOWER(?)').get(number));
  const id = newId();
  const ts = now();
  const newGlb = path.join(MODELS_DIR, id, 'model.glb');
  fs.mkdirSync(path.dirname(newGlb), { recursive: true });
  fs.copyFileSync(existing.glb_file, newGlb);
  let newThumb = null;
  if (existing.thumbnail_file && fs.existsSync(existing.thumbnail_file)) {
    newThumb = path.join(THUMBS_DIR, `${id}.png`);
    fs.copyFileSync(existing.thumbnail_file, newThumb);
  }
  db.prepare(
    `INSERT INTO models (id, model_number, product_name, material, colour, size, category, description, status, created_by, created_at, updated_at,
       thumbnail_file, glb_file, glb_bytes, tri_count, vert_count, texture_res, engine, engine_meta,
       dim_length_mm, dim_width_mm, dim_height_mm, dim_weight_g, dims_note, colour_variants, sizes)
     VALUES (@id, @number, @product_name, @material, @colour, @size, @category, @description, 'ready', @created_by, @ts, @ts,
       @thumbnail_file, @glb_file, @glb_bytes, @tri_count, @vert_count, @texture_res, @engine, @engine_meta,
       @dim_length_mm, @dim_width_mm, @dim_height_mm, @dim_weight_g, @dims_note, @colour_variants, @sizes)`
  ).run({
    id,
    number,
    product_name: existing.product_name,
    material: existing.material,
    colour: existing.colour,
    size: existing.size,
    category: existing.category,
    description: existing.description,
    created_by: req.user.id,
    ts,
    thumbnail_file: newThumb,
    glb_file: newGlb,
    glb_bytes: fs.statSync(newGlb).size,
    tri_count: existing.tri_count,
    vert_count: existing.vert_count,
    texture_res: existing.texture_res,
    engine: existing.engine,
    engine_meta: existing.engine_meta,
    dim_length_mm: existing.dim_length_mm,
    dim_width_mm: existing.dim_width_mm,
    dim_height_mm: existing.dim_height_mm,
    dim_weight_g: existing.dim_weight_g,
    dims_note: existing.dims_note,
    colour_variants: existing.colour_variants,
    sizes: existing.sizes,
  });
  res.status(201).json({ model: modelPublic(getModel(id), { detail: true }) });
});

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------
app.post(
  '/api/models/:id/uploads',
  requireAuth,
  (req, res, next) => {
    if (!getModel(req.params.id)) return res.status(404).json({ error: 'Model not found' });
    next();
  },
  upload.single('image'),
  asyncH(async (req, res) => {
    const model = getModel(req.params.id);
    if (!req.file) return res.status(400).json({ error: 'No image received' });
    try {
      let angle = cleanText(req.body?.angle, 30) || 'extra';
      if (angle !== 'extra' && !ANGLES.includes(angle)) {
        fs.rmSync(req.file.path, { force: true });
        return res.status(400).json({ error: `Unknown angle "${angle}"` });
      }
      const replaceId = cleanText(req.body?.replace_upload_id, 40);
      const extByMime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' };
      const ext = extByMime[req.file.mimetype] || 'jpg';
      const dir = path.join(UPLOADS_DIR, model.id);
      fs.mkdirSync(dir, { recursive: true });

      // real quality check on the stored file
      const quality = await analyseImage(req.file.path);
      if (quality.blocking || quality.issues.includes('unreadable')) {
        fs.rmSync(req.file.path, { force: true });
        return res.status(422).json({
          error: 'This image failed the quality check and was not saved.',
          quality,
        });
      }
      if (angle !== 'extra') {
        // One photo per checklist angle: a new upload replaces the old one for that angle
        const old = db.prepare('SELECT * FROM uploads WHERE model_id = ? AND angle = ?').all(model.id, angle);
        for (const o of old) {
          if (o.bg_file && fs.existsSync(o.bg_file)) fs.rmSync(o.bg_file, { force: true });
          fs.rmSync(path.join(dir, o.stored_name), { force: true });
          db.prepare('DELETE FROM uploads WHERE id = ?').run(o.id);
        }
      }
      if (replaceId) {
        const old = db.prepare('SELECT * FROM uploads WHERE id = ? AND model_id = ?').get(replaceId, model.id);
        if (old) {
          if (old.bg_file && fs.existsSync(old.bg_file)) fs.rmSync(old.bg_file, { force: true });
          fs.rmSync(path.join(dir, old.stored_name), { force: true });
          db.prepare('DELETE FROM uploads WHERE id = ?').run(old.id);
        }
      }
      const storedName = `${angle}-${newId()}.${ext}`;
      const dest = path.join(dir, storedName);
      fs.renameSync(req.file.path, dest);
      const id = newId();
      db.prepare(
        `INSERT INTO uploads (id, model_id, angle, original_name, stored_name, mime, bytes, width, height, quality, bg_status, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?, 'pending', ?)`
      ).run(
        id,
        model.id,
        angle,
        cleanText(req.file.originalname, 200) || storedName,
        storedName,
        req.file.mimetype,
        fs.statSync(dest).size,
        quality.width || 0,
        quality.height || 0,
        JSON.stringify(quality),
        now()
      );
      db.prepare('UPDATE models SET updated_at = ? WHERE id = ?').run(now(), model.id);
      queuePrep(id);
      const row = db.prepare('SELECT * FROM uploads WHERE id = ?').get(id);
      res.status(201).json({ upload: uploadPublic(row) });
    } catch (err) {
      try {
        if (req.file?.path) fs.rmSync(req.file.path, { force: true });
      } catch {
        /* ignore */
      }
      throw err;
    }
  })
);

function sendUploadFile(res, filePath) {
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.sendFile(path.resolve(filePath));
}

app.get('/api/models/:id/uploads/:uploadId/file', requireAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM uploads WHERE id = ? AND model_id = ?').get(req.params.uploadId, req.params.id);
  if (!u) return res.status(404).json({ error: 'Upload not found' });
  sendUploadFile(res, path.join(UPLOADS_DIR, u.model_id, u.stored_name));
});

app.get('/api/models/:id/uploads/:uploadId/bg', requireAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM uploads WHERE id = ? AND model_id = ?').get(req.params.uploadId, req.params.id);
  if (!u || !u.bg_file) return res.status(404).json({ error: 'Background-removed image not ready' });
  sendUploadFile(res, u.bg_file);
});

app.delete('/api/models/:id/uploads/:uploadId', requireAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM uploads WHERE id = ? AND model_id = ?').get(req.params.uploadId, req.params.id);
  if (!u) return res.status(404).json({ error: 'Upload not found' });
  try {
    fs.rmSync(path.join(UPLOADS_DIR, u.model_id, u.stored_name), { force: true });
    if (u.bg_file) fs.rmSync(u.bg_file, { force: true });
  } catch {
    /* ignore */
  }
  db.prepare('DELETE FROM uploads WHERE id = ?').run(u.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------
app.post('/api/models/:id/generate', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model) return res.status(404).json({ error: 'Model not found' });
  if (!model.model_number?.trim() || !model.product_name?.trim()) {
    return res.status(400).json({ error: 'Sole model number and product name are required before generation' });
  }
  const uploads = db.prepare('SELECT * FROM uploads WHERE model_id = ?').all(model.id);
  if (uploads.length === 0) return res.status(400).json({ error: 'Upload at least one photograph before generating' });
  const usable = uploads.filter((u) => {
    const q = parseJson(u.quality, {});
    return q.ok !== false;
  });
  if (usable.length === 0) return res.status(400).json({ error: 'None of the uploaded photos passed the quality check. Replace them and try again.' });
  const active = db.prepare("SELECT 1 FROM jobs WHERE model_id = ? AND status IN ('queued', 'running')").get(model.id);
  if (active) return res.status(409).json({ error: 'A generation job for this model is already running' });
  const job = enqueueGeneration(model.id);
  res.status(202).json({ job: jobPublic(job) });
});

app.get('/api/models/:id/job', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model) return res.status(404).json({ error: 'Model not found' });
  const job = latestJob(model.id);
  if (!job) return res.json({ job: null });
  res.json({ job: { ...jobPublic(job), log_tail: job.status === 'failed' ? logTail(job, 14) : undefined } });
});

app.post('/api/models/:id/retry', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model) return res.status(404).json({ error: 'Model not found' });
  const job = latestJob(model.id);
  if (!job) return res.status(400).json({ error: 'There is no job to retry' });
  if (job.status === 'ready') return res.status(400).json({ error: 'This model is already generated' });
  const out = retryJob(job.id);
  res.status(out.status).json({ job: jobPublic(out.job), error: out.error });
});

app.get('/api/models/:id/model.glb', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model || !model.glb_file || !fs.existsSync(model.glb_file)) return res.status(404).json({ error: '3D model not found' });
  res.setHeader('Content-Type', 'model/gltf-binary');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(path.resolve(model.glb_file));
});

app.get('/api/models/:id/thumbnail', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model || !model.thumbnail_file || !fs.existsSync(model.thumbnail_file)) return res.status(404).json({ error: 'No thumbnail' });
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.sendFile(path.resolve(model.thumbnail_file));
});

// ---------------------------------------------------------------------------
// Share links (private customer presentation)
// ---------------------------------------------------------------------------
app.get('/api/models/:id/shares', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model) return res.status(404).json({ error: 'Model not found' });
  res.json({ shares: modelPublic(model, { detail: true }).shares });
});

app.post('/api/models/:id/shares', requireAuth, (req, res) => {
  const model = getModel(req.params.id);
  if (!model) return res.status(404).json({ error: 'Model not found' });
  if (model.status !== 'ready' || !model.glb_file) return res.status(400).json({ error: 'Only a ready model can be shared with a customer' });
  const label = cleanText(req.body?.label, 80) || 'Customer presentation';
  const days = Number(req.body?.expires_days);
  const expires_at = Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 86400_000).toISOString() : null;
  const id = newId();
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO share_links (id, token, model_id, label, expires_at, created_at) VALUES (?,?,?,?,?,?)').run(
    id,
    token,
    model.id,
    label,
    expires_at,
    now()
  );
  res.status(201).json({ share: { id, token, label, expires_at, url: `/present/${token}`, created_at: now(), active: true, revoked: false, view_count: 0 } });
});

app.delete('/api/shares/:id', requireAuth, (req, res) => {
  const share = db.prepare('SELECT * FROM share_links WHERE id = ?').get(req.params.id);
  if (!share) return res.status(404).json({ error: 'Link not found' });
  db.prepare('UPDATE share_links SET revoked = 1 WHERE id = ?').run(share.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Customer presentation API (token-scoped, read-only, no internal paths/photos)
// ---------------------------------------------------------------------------
function resolveShare(token) {
  const share = db.prepare('SELECT * FROM share_links WHERE token = ?').get(String(token || ''));
  if (!share || share.revoked) return { error: 'This presentation link is not valid.', status: 404 };
  if (share.expires_at && share.expires_at <= now()) return { error: 'This presentation link has expired.', status: 410 };
  const model = getModel(share.model_id);
  if (!model || model.status !== 'ready' || !model.glb_file || !fs.existsSync(model.glb_file)) {
    return { error: 'This model is not available right now.', status: 404 };
  }
  return { share, model };
}

app.get('/api/present/:token', (req, res) => {
  const r = resolveShare(req.params.token);
  if (r.error) return res.status(r.status).json({ error: r.error });
  const { share, model } = r;
  db.prepare('UPDATE share_links SET view_count = view_count + 1, last_viewed_at = ? WHERE id = ?').run(now(), share.id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    brand: {
      company_name: getSetting('company_name'),
      company_tagline: getSetting('company_tagline'),
      company_website: getSetting('company_website'),
    },
    product: {
      model_number: model.model_number,
      product_name: model.product_name,
      material: model.material,
      colour: model.colour,
      size: model.size,
      category: model.category,
      description: model.description,
      colour_variants: parseJson(model.colour_variants, []),
      sizes: parseJson(model.sizes, []),
      dimensions: {
        length_mm: model.dim_length_mm,
        width_mm: model.dim_width_mm,
        height_mm: model.dim_height_mm,
        weight_g: model.dim_weight_g,
        note: model.dims_note || '',
        calibrated: false,
      },
      tri_count: model.tri_count,
    },
    urls: {
      model: `/api/present/${encodeURIComponent(share.token)}/model.glb`,
      thumbnail: model.thumbnail_file ? `/api/present/${encodeURIComponent(share.token)}/thumbnail` : null,
    },
    expires_at: share.expires_at,
  });
});

app.get('/api/present/:token/model.glb', (req, res) => {
  const r = resolveShare(req.params.token);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.setHeader('Content-Type', 'model/gltf-binary');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(path.resolve(r.model.glb_file));
});

app.get('/api/present/:token/thumbnail', (req, res) => {
  const r = resolveShare(req.params.token);
  if (r.error) return res.status(r.status).json({ error: r.error });
  if (!r.model.thumbnail_file || !fs.existsSync(r.model.thumbnail_file)) return res.status(404).json({ error: 'No thumbnail' });
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(path.resolve(r.model.thumbnail_file));
});

// ---------------------------------------------------------------------------
// Settings / engine / public info
// ---------------------------------------------------------------------------
app.get('/api/public-info', (_req, res) => {
  res.json({ company_name: getSetting('company_name'), company_tagline: getSetting('company_tagline') });
});

app.get('/api/settings', requireAuth, (_req, res) => {
  res.json({
    company_name: getSetting('company_name'),
    company_tagline: getSetting('company_tagline'),
    company_website: getSetting('company_website'),
  });
});

app.put('/api/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (b.company_name !== undefined) {
    const v = cleanText(b.company_name, 80);
    if (!v) return res.status(400).json({ error: 'Company name cannot be empty' });
    setSetting('company_name', v);
  }
  if (b.company_tagline !== undefined) setSetting('company_tagline', cleanText(b.company_tagline, 140));
  if (b.company_website !== undefined) setSetting('company_website', cleanText(b.company_website, 160));
  res.json({
    company_name: getSetting('company_name'),
    company_tagline: getSetting('company_tagline'),
    company_website: getSetting('company_website'),
  });
});

app.get('/api/engine/status', requireAuth, async (req, res) => {
  const status = await engineStatus(req.query.refresh === '1');
  res.json({
    ...status,
    engine_dir: ENGINE_DIR,
    setup_command: 'npm run engine:setup',
    notes: [
      'Reconstruction runs locally and uses no paid API. With the standard checklist photos (top/bottom plus side views) the shape is built from the photo outlines (multi-photo silhouette) and the photo colours are projected onto it.',
      'With angled photos only, the engine uses TripoSR (open pretrained image-to-3D model, MIT licence). On Apple Silicon it runs on the Metal (MPS) GPU; on CPU-only machines it uses a low-memory mode.',
    ],
  });
});

// ---------------------------------------------------------------------------
// Static client + SPA fallback
// ---------------------------------------------------------------------------
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));
  // SPA fallback: every non-API GET returns the app shell (including /present/:token)
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }));

// Error handler (multer errors, bad JSON, thrown errors)
app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Image is too large (max ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB)` });
  if (err?.message?.startsWith('Unsupported file type')) return res.status(415).json({ error: err.message });
  console.error('[error]', err);
  // Do not expose internal error text to clients in production.
  res.status(500).json({ error: IS_PROD ? 'Server error. Please try again.' : err?.message || 'Server error' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  initWorker();
  console.log(`SoleVision AI server listening on http://localhost:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  if (SEEDED_ADMIN) console.log('Seeded admin account: admin@solevision.local (change the password in Settings)');
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
