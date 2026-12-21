// Helpers that talk to the Python reconstruction engine (engine/).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_DIR, ENGINE_PYTHON, DATA_DIR } from './config.js';

export function pythonExists() {
  return fs.existsSync(ENGINE_PYTHON);
}

let cached = null;
let cachedAt = 0;
let inflight = null;
const STATUS_TTL_MS = 30_000;

/**
 * Run engine/check_engine.py and return its JSON report (cached for 30 s).
 * Async: the check imports torch, which takes a few seconds, so it must never block the event loop.
 */
export function engineStatus(force = false) {
  if (!force && cached && Date.now() - cachedAt < STATUS_TTL_MS) return Promise.resolve(cached);
  if (inflight) return inflight;
  const base = {
    installed: false,
    python_path: ENGINE_PYTHON,
    python_exists: pythonExists(),
    weights_dir: path.join(ENGINE_DIR, 'weights'),
    model_cached: false,
    rembg_cached: false,
    device: 'cpu',
    devices: ['cpu'],
    missing: [],
  };
  if (!base.python_exists) {
    base.missing.push('Python virtual environment (engine/.venv). Run: npm run engine:setup');
    cached = base;
    cachedAt = Date.now();
    return Promise.resolve(base);
  }
  inflight = new Promise((resolve) => {
    const child = spawn(ENGINE_PYTHON, ['check_engine.py'], {
      cwd: ENGINE_DIR,
      env: engineEnv(),
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => (stderr += '\n' + e.message));
    child.on('close', () => {
      clearTimeout(timer);
      const lines = stdout.trim().split('\n').filter(Boolean);
      let report = null;
      for (let i = lines.length - 1; i >= 0 && !report; i--) {
        try {
          report = JSON.parse(lines[i]);
        } catch {
          /* not json */
        }
      }
      cached = report ? { ...base, ...report } : { ...base, missing: ['Engine check failed: ' + (stderr || 'unknown error').slice(-300)] };
      cachedAt = Date.now();
      inflight = null;
      resolve(cached);
    });
  });
  return inflight;
}

export function invalidateEngineStatus() {
  cached = null;
}

export function engineEnv(extra = {}) {
  const weights = path.join(ENGINE_DIR, 'weights');
  return {
    ...process.env,
    HF_HOME: path.join(weights, 'hf'),
    U2NET_HOME: weights,
    HF_HUB_DISABLE_TELEMETRY: '1',
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    OMP_NUM_THREADS: process.env.OMP_NUM_THREADS || String(Math.min(4, Math.max(1, os.availableParallelism?.() ?? os.cpus().length))),
    ...extra,
  };
}

/**
 * Spawn a python script from the engine. `onLine` receives every stdout line.
 * Returns { child, done: Promise<{code, signal, timedOut, stderrTail}> }.
 */
export function runEngineScript(script, args, { onLine, logFile, timeoutMs = 0, extraEnv = {} } = {}) {
  return new Promise((resolve) => {
    if (!pythonExists()) {
      resolve({ code: 127, signal: null, timedOut: false, spawnError: `Python engine not found at ${ENGINE_PYTHON}. Run: npm run engine:setup`, stderrTail: '' });
      return;
    }
    const child = spawn(ENGINE_PYTHON, [script, ...args], { cwd: ENGINE_DIR, env: engineEnv(extraEnv) });
    let stdoutBuf = '';
    let stderrTail = '';
    let timedOut = false;
    let logStream = null;
    if (logFile) {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      logStream = fs.createWriteStream(logFile, { flags: 'a' });
    }
    const log = (prefix, text) => {
      if (logStream) logStream.write(`${prefix}${text}\n`);
    };
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          log('!! ', `Timed out after ${Math.round(timeoutMs / 1000)} s, stopping engine`);
          child.kill('SIGKILL');
        }, timeoutMs)
      : null;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      let idx;
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (!line) continue;
        log('> ', line);
        if (onLine) {
          try {
            onLine(line);
          } catch {
            /* listener errors must not kill the worker */
          }
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-6000);
      log('! ', chunk.trimEnd());
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      logStream?.end();
      resolve({ code: 127, signal: null, timedOut, spawnError: err.message, stderrTail });
    });
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer);
      logStream?.end();
      resolve({ code, signal, timedOut, stderrTail });
    });
  });
}

export const ENGINE_DATA_DIR = DATA_DIR;
