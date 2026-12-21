// Background job worker: one generation job at a time, real progress from the
// Python pipeline, real errors, retry support and crash recovery on restart.
import fs from 'node:fs';
import path from 'node:path';
import { db, newId } from './db.js';
import {
  DATA_DIR,
  ENGINE_DIR,
  JOBS_DIR,
  MODELS_DIR,
  THUMBS_DIR,
  UPLOADS_DIR,
  JOB_TIMEOUT_MS,
} from './config.js';
import { overallProgress, STAGE_INDEX, STAGE_LABELS } from './stages.js';
import { engineStatus, runEngineScript } from './engine.js';

let jobRunning = false;
let prepRunning = false;
let activeChildId = null;

export function isJobRunning() {
  return jobRunning;
}

export function jobPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    model_id: row.model_id,
    status: row.status,
    stage: row.stage,
    stage_label: STAGE_LABELS[row.stage] || row.stage,
    stage_progress: row.stage_progress,
    progress: row.progress,
    message: row.message,
    error: row.error,
    attempts: row.attempts,
    started_at: row.started_at,
    finished_at: row.finished_at,
    created_at: row.created_at,
  };
}

export function latestJob(modelId) {
  return db.prepare('SELECT * FROM jobs WHERE model_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(modelId);
}

export function logTail(job, lines = 25) {
  try {
    const text = fs.readFileSync(job.log_file, 'utf8');
    return text.split('\n').slice(-lines).join('\n');
  } catch {
    return '';
  }
}

function updateJob(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE jobs SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`;
  db.prepare(sql).run({ ...fields, id });
}

function setModelStatus(modelId, status, extra = {}) {
  const keys = Object.keys(extra);
  const sql = `UPDATE models SET status = @status, updated_at = @updated_at${keys.map((k) => `, ${k} = @${k}`).join('')} WHERE id = @id`;
  db.prepare(sql).run({ status, updated_at: new Date().toISOString(), ...extra, id: modelId });
}

/** Create a queued job for a model and start the worker. */
export function enqueueGeneration(modelId) {
  const now = new Date().toISOString();
  const id = newId();
  const logFile = path.join(JOBS_DIR, id, 'run.log');
  db.prepare(
    `INSERT INTO jobs (id, model_id, status, stage, stage_progress, progress, message, attempts, created_at, log_file)
     VALUES (?, ?, 'queued', 'validating_images', 0, 0, 'Queued', 0, ?, ?)`
  ).run(id, modelId, now, logFile);
  setModelStatus(modelId, 'processing', { last_error: null });
  setImmediate(schedule);
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
}

function cleanupWorkDir(jobId) {
  const dir = path.join(JOBS_DIR, jobId);
  try {
    // keep run.log + job.json, drop the large intermediates
    for (const name of fs.readdirSync(dir)) {
      if (name === 'run.log' || name === 'job.json') continue;
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    }
  } catch {
    /* ignore */
  }
}

function buildJobFile(job) {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(job.model_id);
  const uploads = db.prepare('SELECT * FROM uploads WHERE model_id = ? ORDER BY created_at').all(job.model_id);
  const jobDir = path.join(JOBS_DIR, job.id);
  fs.mkdirSync(jobDir, { recursive: true });

  // Deterministic canonical ordering: checklist order first, extras after
  const order = ['front_angled', 'rear_angled', 'top', 'front', 'back', 'left', 'right', 'bottom'];
  uploads.sort((a, b) => {
    const ia = order.indexOf(a.angle);
    const ib = order.indexOf(b.angle);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.created_at.localeCompare(b.created_at);
  });
  const views = uploads.map((u) => {
    let bgPath = null;
    if (u.bg_status === 'done' && u.bg_file) {
      const abs = path.join(u.bg_file);
      if (fs.existsSync(abs)) bgPath = abs;
    }
    return {
      angle: u.angle,
      path: path.join(UPLOADS_DIR, job.model_id, u.stored_name),
      bg_path: bgPath,
    };
  });

  const dashes = db.prepare("SELECT value FROM settings WHERE key = 'engine_options'").get();
  let opt = {};
  try {
    opt = dashes ? JSON.parse(dashes.value) : {};
  } catch {
    opt = {};
  }
  const jobJson = {
    job_id: job.id,
    model_id: job.model_id,
    views,
    work_dir: path.join(jobDir, 'work'),
    output_dir: path.join(jobDir, 'out'),
    options: {
      mc_resolution: 256,
      target_faces: 80000,
      texture_size: 1024,
      foreground_ratio: 0.85,
      chunk_size: 4096,
      ...opt,
    },
    meta: {
      product_name: model.product_name,
      model_number: model.model_number,
      material: model.material,
      colour: model.colour,
      physical_length_mm: model.dim_length_mm || null,
    },
  };
  const jobFile = path.join(jobDir, 'job.json');
  fs.writeFileSync(jobFile, JSON.stringify(jobJson, null, 2));
  return { jobFile, model, views };
}

async function runJob(jobId) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job || job.status !== 'queued') return;
  jobRunning = true;
  activeChildId = job.id;
  const startedAt = new Date().toISOString();

  try {
    const status = await engineStatus();
    if (!status.installed) {
      const detail = [
        'Reconstruction engine is not ready: ' + (status.missing?.join('; ') || 'unknown reason'),
        'Install it once with:  npm run engine:setup',
        'Then press Retry.',
      ].join('\n');
      fs.mkdirSync(path.dirname(job.log_file), { recursive: true });
      fs.appendFileSync(job.log_file, detail + '\n');
      updateJob(job.id, {
        status: 'failed',
        error: detail,
        message: 'Engine not installed',
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        attempts: job.attempts + 1,
      });
      setModelStatus(job.model_id, 'failed', { last_error: detail });
      return;
    }

    const { jobFile, model, views } = buildJobFile(job);
    if (views.length === 0) {
      const msg = 'No photographs were uploaded for this model.';
      updateJob(job.id, { status: 'failed', error: msg, message: msg, finished_at: new Date().toISOString() });
      setModelStatus(job.model_id, 'failed', { last_error: msg });
      return;
    }

    updateJob(job.id, {
      status: 'running',
      stage: 'validating_images',
      stage_progress: 0,
      progress: overallProgress('validating_images', 0),
      message: 'Starting reconstruction',
      error: null,
      started_at: startedAt,
      attempts: job.attempts + 1,
    });
    fs.mkdirSync(path.dirname(job.log_file), { recursive: true });
    fs.appendFileSync(job.log_file, `\n===== Attempt ${job.attempts + 1} started ${startedAt} =====\n`);

    let result = null;
    let reportedError = null;
    let lastMessage = '';

    const { code, signal, timedOut, spawnError, stderrTail } = await runEngineScript(
      'pipeline.py',
      ['--job', jobFile],
      {
        logFile: job.log_file,
        timeoutMs: JOB_TIMEOUT_MS,
        onLine: (line) => {
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            return;
          }
          if (ev.event === 'stage' && STAGE_INDEX[ev.stage] !== undefined) {
            const progress = overallProgress(ev.stage, 0);
            updateJob(job.id, { stage: ev.stage, stage_progress: 0, progress, message: STAGE_LABELS[ev.stage] });
          } else if (ev.event === 'progress' && STAGE_INDEX[ev.stage] !== undefined) {
            const sp = Math.max(0, Math.min(1, Number(ev.progress) || 0));
            const progress = overallProgress(ev.stage, sp);
            lastMessage = ev.message || lastMessage;
            updateJob(job.id, { stage: ev.stage, stage_progress: sp, progress, message: ev.message || STAGE_LABELS[ev.stage] });
          } else if (ev.event === 'result') {
            result = ev;
          } else if (ev.event === 'error') {
            reportedError = ev.message || 'Reconstruction failed';
          } else if (ev.event === 'message') {
            lastMessage = ev.text || lastMessage;
            updateJob(job.id, { message: ev.text || lastMessage });
          }
        },
      }
    );

    if (code === 0 && result && result.glb && fs.existsSync(result.glb)) {
      // Stage: saving to gallery (real file copies + DB update)
      updateJob(job.id, { stage: 'saving_to_gallery', stage_progress: 0.1, progress: overallProgress('saving_to_gallery', 0.1), message: 'Saving to gallery', error: null });
      fs.appendFileSync(job.log_file, '> {"event":"stage","stage":"saving_to_gallery"}\n');
      const modelDir = path.join(MODELS_DIR, job.model_id);
      fs.mkdirSync(modelDir, { recursive: true });
      fs.mkdirSync(THUMBS_DIR, { recursive: true });
      const glbFile = path.join(modelDir, 'model.glb');
      fs.copyFileSync(result.glb, glbFile);

      let thumbFile = null;
      if (result.thumbnail && fs.existsSync(result.thumbnail)) {
        thumbFile = path.join(THUMBS_DIR, `${job.model_id}.png`);
        fs.copyFileSync(result.thumbnail, thumbFile);
      }
      const stats = result.stats || {};
      updateJob(job.id, { stage: 'saving_to_gallery', stage_progress: 0.6, progress: overallProgress('saving_to_gallery', 0.6) });

      db.prepare(
        `UPDATE models SET status = 'ready', glb_file = ?, thumbnail_file = ?, glb_bytes = ?, tri_count = ?, vert_count = ?,
           texture_res = ?, engine = ?, engine_meta = ?, last_error = NULL, updated_at = ? WHERE id = ?`
      ).run(
        glbFile,
        thumbFile,
        fs.statSync(glbFile).size,
        stats.tri_count || 0,
        stats.vert_count || 0,
        stats.texture_res || 0,
        stats.engine || 'TripoSR',
        JSON.stringify(stats),
        new Date().toISOString(),
        job.model_id
      );
      updateJob(job.id, {
        status: 'ready',
        stage: 'ready',
        stage_progress: 1,
        progress: 100,
        message: 'Model ready',
        error: null,
        finished_at: new Date().toISOString(),
      });
      fs.appendFileSync(job.log_file, `===== Job finished: ready (${stats.seconds || '?'} s) =====\n`);
      cleanupWorkDir(job.id);
    } else {
      let message;
      if (timedOut) message = `Reconstruction timed out after ${Math.round(JOB_TIMEOUT_MS / 60000)} minutes.`;
      else if (spawnError) message = spawnError;
      else if (reportedError) message = reportedError;
      else if (signal === 'SIGKILL') message = 'The reconstruction process was stopped by the system (usually out of memory). Close other programs or use a machine with more RAM, then press Retry.';
      else message = `Reconstruction engine stopped unexpectedly (exit code ${code}).`;
      const tail = stderrTail.trim().split('\n').slice(-6).join('\n');
      if (tail) fs.appendFileSync(job.log_file, `----- stderr tail -----\n${tail}\n`);
      updateJob(job.id, {
        status: 'failed',
        error: message,
        message: 'Failed',
        finished_at: new Date().toISOString(),
      });
      setModelStatus(job.model_id, 'failed', { last_error: message });
      cleanupWorkDir(job.id);
    }
  } catch (err) {
    const msg = `Worker error: ${err.message}`;
    try {
      updateJob(job.id, { status: 'failed', error: msg, message: 'Failed', finished_at: new Date().toISOString() });
      setModelStatus(job.model_id, 'failed', { last_error: msg });
    } catch {
      /* ignore */
    }
  } finally {
    jobRunning = false;
    activeChildId = null;
    setImmediate(schedule);
    setImmediate(prepTick);
  }
}

/** Queue processing: run the next queued job if the worker is idle. */
export function schedule() {
  if (jobRunning) return;
  const next = db.prepare("SELECT id FROM jobs WHERE status = 'queued' ORDER BY created_at ASC, rowid ASC LIMIT 1").get();
  if (!next) return;
  runJob(next.id);
}

/** Retry a failed job (or the latest failed job of a model). */
export function retryJob(jobId) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) return { error: 'Job not found', status: 404 };
  if (job.status === 'queued' || job.status === 'running') return { job, status: 200 };
  updateJob(job.id, {
    status: 'queued',
    stage: 'validating_images',
    stage_progress: 0,
    progress: 0,
    message: 'Queued for retry',
    error: null,
    finished_at: null,
    started_at: null,
  });
  setModelStatus(job.model_id, 'processing', { last_error: null });
  setImmediate(schedule);
  return { job: db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id), status: 200 };
}

// ---------------------------------------------------------------------------
// Background-removal prep queue (runs right after each upload)
// ---------------------------------------------------------------------------
export function queuePrep(uploadId) {
  db.prepare("UPDATE uploads SET bg_status = 'pending', bg_error = NULL WHERE id = ?").run(uploadId);
  setImmediate(prepTick);
}

async function runPrep(uploadId) {
  const upload = db.prepare('SELECT * FROM uploads WHERE id = ?').get(uploadId);
  if (!upload) return;
  const status = await engineStatus();
  if (!status.installed) {
    db.prepare("UPDATE uploads SET bg_status = 'failed', bg_error = ? WHERE id = ?").run(
      'Background removal engine is not installed. Run: npm run engine:setup',
      uploadId
    );
    return;
  }
  const src = path.join(UPLOADS_DIR, upload.model_id, upload.stored_name);
  const dstDir = path.join(MODELS_DIR, upload.model_id, 'prep');
  fs.mkdirSync(dstDir, { recursive: true });
  const dst = path.join(dstDir, `${upload.id}.png`);
  let info = null;
  const res = await runEngineScript('prep_image.py', [src, dst], {
    timeoutMs: 5 * 60 * 1000,
    onLine: (line) => {
      try {
        info = JSON.parse(line);
      } catch {
        /* ignore */
      }
    },
  });
  if (res.code === 0 && info?.ok && fs.existsSync(dst)) {
    db.prepare("UPDATE uploads SET bg_status = 'done', bg_file = ?, bg_error = NULL WHERE id = ?").run(dst, uploadId);
  } else {
    db.prepare("UPDATE uploads SET bg_status = 'failed', bg_error = ? WHERE id = ?").run(
      res.spawnError || res.stderrTail?.trim().split('\n').slice(-1)[0] || `exit code ${res.code}`,
      uploadId
    );
  }
}

async function prepTick() {
  if (prepRunning || jobRunning) return;
  const next = db.prepare("SELECT id FROM uploads WHERE bg_status = 'pending' ORDER BY created_at ASC LIMIT 1").get();
  if (!next) return;
  prepRunning = true;
  try {
    await runPrep(next.id);
  } catch (err) {
    db.prepare("UPDATE uploads SET bg_status = 'failed', bg_error = ? WHERE id = ?").run(err.message, next.id);
  } finally {
    prepRunning = false;
    setImmediate(async () => {
      // small delay so we do not spin when the engine keeps failing
      await new Promise((r) => setTimeout(r, 50));
      prepTick();
    });
  }
}

/** Called once at server start. */
export function initWorker() {
  // Jobs that were running when the server stopped cannot be resumed.
  const interrupted = db.prepare("SELECT * FROM jobs WHERE status = 'running'").all();
  for (const job of interrupted) {
    const msg = 'The server stopped while this job was running. Press Retry to run it again.';
    updateJob(job.id, { status: 'failed', error: msg, message: 'Interrupted', finished_at: new Date().toISOString() });
    setModelStatus(job.model_id, 'failed', { last_error: msg });
  }
  // Uploads stuck in 'pending' (e.g. server restarted) go back into the prep queue.
  setImmediate(schedule);
  setImmediate(prepTick);
  const timer = setInterval(() => {
    if (!jobRunning) schedule();
  }, 3000);
  timer.unref?.();
}

export function failQueuedForModel(modelId, message) {
  db.prepare("UPDATE jobs SET status = 'cancelled', error = ?, finished_at = ? WHERE model_id = ? AND status = 'queued'").run(
    message,
    new Date().toISOString(),
    modelId
  );
}
