// SoleVision AI - end-to-end test against a running server.
// Usage:  BASE_URL=http://localhost:3000 node server/test/e2e.mjs
// It creates a real model from real photos through the real reconstruction
// engine, then checks gallery, share links, permissions, failure + retry.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');
const results = [];
let failed = 0;

function check(name, cond, detail = '') {
  const ok = !!cond;
  if (!ok) failed++;
  results.push({ ok, name, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  return ok;
}

class Client {
  constructor(label) {
    this.label = label;
    this.cookie = '';
  }
  async req(method, url, { json, form, raw = false, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    let body;
    if (json !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) {
      body = form;
    }
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(BASE + url, { method, headers: h, body, redirect: 'manual' });
        break;
      } catch (e) {
        // the local server may close an idle keep-alive socket just as it is reused: retry safe requests
        if (attempt >= 3 || (method !== 'GET' && method !== 'HEAD')) throw e;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    const sc = res.headers.getSetCookie?.() || [];
    if (sc.length) this.cookie = sc[0].split(';')[0];
    if (raw) return res;
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json().catch(() => null) : null;
    return { status: res.status, data, headers: res.headers };
  }
  get(u, o) {
    return this.req('GET', u, o);
  }
  post(u, json, o = {}) {
    return this.req('POST', u, { json, ...o });
  }
  patch(u, json) {
    return this.req('PATCH', u, { json });
  }
  del(u) {
    return this.req('DELETE', u);
  }
  async upload(modelId, angle, filePath, filename, mime = 'image/jpeg') {
    const fd = new FormData();
    fd.append('angle', angle);
    fd.append('image', new Blob([fs.readFileSync(filePath)], { type: mime }), filename);
    return this.req('POST', `/api/models/${modelId}/uploads`, { form: fd });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJob(client, modelId, { timeoutMs = 15 * 60 * 1000, onPoll } = {}) {
  const t0 = Date.now();
  const seen = new Set();
  const progressPoints = [];
  for (;;) {
    const r = await client.get(`/api/models/${modelId}/job`);
    const job = r.data?.job;
    if (job) {
      if (onPoll) await onPoll(job);
      if (!seen.has(job.stage) && job.status !== 'failed') {
        seen.add(job.stage);
        console.log(`      stage ${job.stage} @ ${job.progress.toFixed(1)}% — ${job.message}`);
      }
      progressPoints.push(job.progress);
      if (job.status === 'ready' || job.status === 'failed' || job.status === 'cancelled') {
        return { job, seen: [...seen], progressPoints, seconds: (Date.now() - t0) / 1000 };
      }
    }
    if (Date.now() - t0 > timeoutMs) throw new Error('Timed out waiting for job');
    await sleep(1500);
  }
}

function glbInfo(buf) {
  const magic = buf.subarray(0, 4).toString('ascii');
  const version = buf.readUInt32LE(4);
  const total = buf.readUInt32LE(8);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.subarray(16, 20).toString('ascii');
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  return { magic, version, total, jsonType, json };
}

async function main() {
  console.log(`\n=== SoleVision AI E2E against ${BASE} ===\n`);

  // ---------- 1. Unauthenticated access is blocked ----------
  const anon = new Client('anon');
  check('anon: GET /api/models is 401', (await anon.get('/api/models')).status === 401);
  check('anon: GET /api/dashboard is 401', (await anon.get('/api/dashboard')).status === 401);
  check('anon: GET /api/settings is 401', (await anon.get('/api/settings')).status === 401);
  check('anon: GET /api/users is 401', (await anon.get('/api/users')).status === 401);
  check('anon: GET /api/engine/status is 401', (await anon.get('/api/engine/status')).status === 401);
  check('anon: POST /api/models is 401', (await anon.post('/api/models', { model_number: 'X', product_name: 'Y' })).status === 401);

  // ---------- 2. Login ----------
  const admin = new Client('admin');
  const badLogin = await admin.post('/api/auth/login', { email: 'admin@solevision.local', password: 'wrong-password' });
  check('login with wrong password is 401', badLogin.status === 401);
  const login = await admin.post('/api/auth/login', { email: 'admin@solevision.local', password: 'solevision123' });
  check('admin login works', login.status === 200 && login.data?.user?.role === 'admin', `role=${login.data?.user?.role}`);
  const me = await admin.get('/api/auth/me');
  check('session cookie keeps admin logged in', me.data?.user?.email === 'admin@solevision.local');

  // ---------- 3. Dashboard + engine status ----------
  const eng = await admin.get('/api/engine/status?refresh=1');
  check('engine reports installed', eng.data?.installed === true, `device=${eng.data?.device} missing=${JSON.stringify(eng.data?.missing)}`);
  const dash0 = await admin.get('/api/dashboard');
  check('dashboard returns counters', dash0.status === 200 && typeof dash0.data?.total_models === 'number', `total=${dash0.data?.total_models}`);

  // ---------- 4. Create product (validation + success) ----------
  const stamp = Date.now().toString().slice(-6);
  const modelNumber = `E2E-${stamp}`;
  const missing = await admin.post('/api/models', { model_number: '', product_name: '' });
  check('create model without mandatory fields is 400', missing.status === 400, missing.data?.error);
  const created = await admin.post('/api/models', {
    model_number: modelNumber,
    product_name: 'AirGrip Runner Sole (E2E)',
    material: 'Rubber',
    colour: 'Gum brown',
    category: 'Sports',
    size: 'UK 7–11',
    description: 'End-to-end test sole created from real photos.',
  });
  check('create model returns 201 draft', created.status === 201 && created.data?.model?.status === 'draft', created.data?.error || created.data?.model?.id);
  const model = created.data.model;
  const dupCreate = await admin.post('/api/models', { model_number: modelNumber, product_name: 'Duplicate number' });
  check('duplicate model number is rejected (409)', dupCreate.status === 409);

  // ---------- 5. Uploads + real quality checks ----------
  const up1 = await admin.upload(model.id, 'front_angled', path.join(FIXTURES, 'sole_angled.jpg'), 'sole_angled.jpg');
  check('upload front_angled photo', up1.status === 201 && up1.data?.upload?.quality?.ok === true, `score=${up1.data?.upload?.quality?.score} sharp=${up1.data?.upload?.quality?.sharpness}`);
  const up2 = await admin.upload(model.id, 'bottom', path.join(FIXTURES, 'sole_bottom.jpg'), 'sole_bottom.jpg');
  check('upload bottom photo', up2.status === 201 && up2.data?.upload?.quality?.ok === true, `score=${up2.data?.upload?.quality?.score}`);

  // bad file type
  const txt = path.join(ROOT, 'data', 'tmp', `e2e-${stamp}.txt`);
  fs.mkdirSync(path.dirname(txt), { recursive: true });
  fs.writeFileSync(txt, 'this is not an image');
  const badType = await admin.upload(model.id, 'top', txt, 'notes.txt', 'text/plain');
  check('non-image upload is rejected (415)', badType.status === 415, badType.data?.error);
  fs.rmSync(txt, { force: true });

  // tiny image fails the quality gate (422) and is not saved
  const tiny = path.join(ROOT, 'data', 'tmp', `e2e-tiny-${stamp}.png`);
  await sharp({ create: { width: 140, height: 140, channels: 3, background: { r: 120, g: 120, b: 120 } } }).png().toFile(tiny);
  const tinyUp = await admin.upload(model.id, 'top', tiny, 'tiny.png', 'image/png');
  check('too-small image rejected by quality check (422)', tinyUp.status === 422 && tinyUp.data?.quality?.issues?.includes('too_small'), JSON.stringify(tinyUp.data?.quality?.issues));
  fs.rmSync(tiny, { force: true });

  // flat / blurry image → uploaded but flagged as warning (not blocking)
  const flat = path.join(ROOT, 'data', 'tmp', `e2e-flat-${stamp}.png`);
  await sharp({ create: { width: 900, height: 900, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toFile(flat);
  const flatUp = await admin.upload(model.id, 'left', flat, 'flat.png', 'image/png');
  const flatQ = flatUp.data?.upload?.quality || flatUp.data?.quality;
  const flatFlagged = (flatUp.status === 422 || flatUp.status === 201) && flatQ?.issues?.some((i) => ['blurry', 'too_blurry', 'low_contrast'].includes(i));
  check('flat image is flagged blurry/low-contrast', flatFlagged, `status=${flatUp.status} issues=${JSON.stringify(flatQ?.issues)}`);
  if (flatUp.status === 201) {
    const delFlat = await admin.del(`/api/models/${model.id}/uploads/${flatUp.data.upload.id}`);
    check('remove uploaded photo works', delFlat.status === 200);
  } else {
    // rejected uploads are not saved; removing a real upload is covered next
    const upLeft = await admin.upload(model.id, 'left', path.join(FIXTURES, 'sole_angled.jpg'), 'left.jpg');
    const delLeft = upLeft.status === 201 ? await admin.del(`/api/models/${model.id}/uploads/${upLeft.data.upload.id}`) : { status: 0 };
    check('remove uploaded photo works', delLeft.status === 200);
  }
  fs.rmSync(flat, { force: true });

  // replace image on the same slot works (upload a third view as 'front' then replace it)
  const front1 = await admin.upload(model.id, 'front', path.join(FIXTURES, 'sole_bottom.jpg'), 'front-v1.jpg');
  const front2 = await admin.upload(model.id, 'front', path.join(FIXTURES, 'sole_angled.jpg'), 'front-v2.jpg');
  const afterReplace = await admin.get(`/api/models/${model.id}`);
  const fronts = afterReplace.data.model.uploads.filter((u) => u.angle === 'front');
  check('replacing a photo keeps exactly one image for the slot', front1.status === 201 && front2.status === 201 && fronts.length === 1 && fronts[0].original_name === 'front-v2.jpg');

  // background removal (real rembg) finishes for uploads
  let bgDone = false;
  for (let i = 0; i < 40; i++) {
    const m = await admin.get(`/api/models/${model.id}`);
    const ups = m.data.model.uploads;
    if (ups.length && ups.every((u) => u.bg_status !== 'pending')) {
      bgDone = ups.every((u) => u.bg_status === 'done');
      console.log('      bg statuses:', ups.map((u) => `${u.angle}:${u.bg_status}`).join(', '));
      break;
    }
    await sleep(1500);
  }
  check('background removed for every uploaded photo (rembg)', bgDone);

  // photo files are protected
  const photoUrl = up1.data.upload.url;
  check('anon cannot fetch uploaded photo', (await anon.get(photoUrl)).status === 401);
  check('anon cannot fetch thumbnail', (await anon.get(`/api/models/${model.id}/thumbnail`)).status === 401);
  check('anon cannot fetch model.glb', (await anon.get(`/api/models/${model.id}/model.glb`)).status === 401);

  // ---------- 6. Real generation ----------
  const noPhotosModel = await admin.post('/api/models', { model_number: `${modelNumber}-NP`, product_name: 'No photos' });
  const genNoPhotos = await admin.post(`/api/models/${noPhotosModel.data.model.id}/generate`);
  check('generate without photos is rejected (400)', genNoPhotos.status === 400, genNoPhotos.data?.error);
  await admin.del(`/api/models/${noPhotosModel.data.model.id}`);

  const gen = await admin.post(`/api/models/${model.id}/generate`);
  check('generate accepted (202 queued)', gen.status === 202 && gen.data?.job?.status === 'queued', gen.data?.error);
  const genAgain = await admin.post(`/api/models/${model.id}/generate`);
  check('second generate while running is rejected (409)', genAgain.status === 409);

  // Slow CPU-only hosts can need well over 15 minutes for one TripoSR job; the worker job timeout is 45 min.
  const jobWaitMs = Number(process.env.E2E_JOB_WAIT_MS || 40 * 60 * 1000);
  console.log('      waiting for real reconstruction (CPU; slow hosts can take 20+ min)...');
  const run1 = await waitJob(admin, model.id, { timeoutMs: jobWaitMs });
  console.log(`      job ${run1.job.status} in ${run1.seconds.toFixed(0)} s, stages seen: ${run1.seen.join(' -> ')}`);
  if (run1.job.status !== 'ready') console.log('      ERROR:', run1.job.error, '\n', run1.job.log_tail);

  const expectedStages = ['validating_images', 'processing_photographs', 'reconstructing_geometry', 'generating_textures', 'optimising_model', 'saving_to_gallery', 'ready'];
  check('job finished as ready', run1.job.status === 'ready' && run1.job.progress === 100);
  // short stages can finish between two polls: take the full stage order from the job log and
  // add the final 'ready' stage that only the job record has.
  const jobLog = fs.readFileSync(path.join(ROOT, 'data', 'jobs', run1.job.id, 'run.log'), 'utf8');
  const logStages = [];
  for (const m of jobLog.matchAll(/"stage"\s*:\s*"([a-z_]+)"/g)) {
    if (logStages[logStages.length - 1] !== m[1]) logStages.push(m[1]);
  }
  const allStages = [...new Set([...logStages, ...run1.seen])];
  const ordered = allStages.join(',').includes(expectedStages.join(','));
  check('all backend stages reported in order', ordered, allStages.join(' -> '));
  check('saving_to_gallery stage ran (job log)', logStages.includes('saving_to_gallery') || run1.seen.includes('saving_to_gallery'));
  check('progress never goes backwards', run1.progressPoints.every((p, i) => i === 0 || p >= run1.progressPoints[i - 1] - 0.01));

  const ready = (await admin.get(`/api/models/${model.id}`)).data.model;
  const meta = ready.engine_meta || {};
  check('model is ready in DB with engine stats', ready.status === 'ready' && ready.tri_count > 1000 && ready.vert_count > 500, `tris=${ready.tri_count} verts=${ready.vert_count} texture=${ready.texture_res}`);
  const isMultiview = meta.recon_method === 'multiview';
  check('engine is a real reconstruction method (silhouette or TripoSR)', /TripoSR|silhouette/i.test(meta.engine || '') && !!meta.device && meta.raw_faces > 0, `${meta.engine} on ${meta.device}, raw faces ${meta.raw_faces}, ${meta.seconds}s`);
  if (isMultiview) {
    check('photo colours projected as vertex colours', ready.texture_res === 0 && meta.texture_mode === 'vertex' && (meta.shape_views || []).length >= 2, `shape views=${(meta.shape_views || []).join('+')}`);
  } else {
    check('texture atlas was baked', ready.texture_res >= 512 && meta.uv_coverage > 0.05, `coverage=${meta.uv_coverage}`);
  }
  check('thumbnail rendered', !!ready.thumbnail_url);

  // ---------- 7. GLB checks ----------
  const glbRes = await admin.get(`/api/models/${model.id}/model.glb`, { raw: true });
  const glbBuf = Buffer.from(await glbRes.arrayBuffer());
  const info = glbInfo(glbBuf);
  const prim = info.json.meshes?.[0]?.primitives?.[0];
  check('model.glb is a valid binary glTF', glbRes.status === 200 && glbRes.headers.get('content-type') === 'model/gltf-binary' && info.magic === 'glTF' && info.version === 2 && info.total === glbBuf.length, `${glbBuf.length} bytes`);
  const binStart = 20 + glbBuf.readUInt32LE(12) + 8;
  if (isMultiview) {
    // colours are stored as glTF vertex colours (COLOR_0), no texture atlas
    const colAccIdx = prim?.attributes?.COLOR_0;
    const colAcc = colAccIdx !== undefined ? info.json.accessors[colAccIdx] : null;
    const colBv = colAcc ? info.json.bufferViews[colAcc.bufferView] : null;
    const colBytes = colBv ? glbBuf.subarray(binStart + (colBv.byteOffset || 0), binStart + (colBv.byteOffset || 0) + colBv.byteLength) : Buffer.alloc(0);
    let colSd = 0;
    if (colBytes.length >= 16) {
      const n = Math.floor(colBytes.length / 4);
      const ch = [0, 1, 2].map((k) => {
        let s = 0, s2 = 0;
        for (let i = 0; i < n; i++) { const v = colBytes[i * 4 + k]; s += v; s2 += v * v; }
        return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
      });
      colSd = Math.min(...ch);
    }
    check('photo colours are stored as vertex colours with real variation', colAcc?.type === 'VEC4' && colAcc?.count === ready.vert_count && colSd > 3, `sd=${colSd.toFixed(1)} count=${colAcc?.count} verts=${ready.vert_count}`);
  } else {
    // the embedded texture must carry real colour (not a flat / blank atlas)
    const imgBv = info.json.bufferViews[info.json.images[0].bufferView];
    const imgBytes = glbBuf.subarray(binStart + (imgBv.byteOffset || 0), binStart + (imgBv.byteOffset || 0) + imgBv.byteLength);
    const texStats = await sharp(Buffer.from(imgBytes)).stats();
    const rgbs = texStats.channels.slice(0, 3);
    check('baked texture has real colour variation', rgbs.every((c) => c.stdev > 8), rgbs.map((c) => `mean=${Math.round(c.mean)} sd=${Math.round(c.stdev)}`).join(' '));
  }
  const colourOk = isMultiview ? prim?.attributes?.COLOR_0 !== undefined : !!prim?.attributes?.TEXCOORD_0 && !!info.json.materials?.[0]?.pbrMetallicRoughness?.baseColorTexture;
  check('GLB contains a real coloured mesh (not a photo billboard)', info.json.meshes?.length >= 1 && !!prim?.attributes?.POSITION && colourOk, `meshes=${info.json.meshes?.length} images=${info.json.images?.length ?? 0} accessors=${info.json.accessors?.length}`);
  check('accessor count matches triangle count', info.json.accessors?.[prim.indices]?.count === ready.tri_count * 3, `indices=${info.json.accessors?.[prim.indices]?.count} tris=${ready.tri_count}`);

  // ---------- 8. Edit, variants, dimensions ----------
  const edited = await admin.patch(`/api/models/${model.id}`, {
    colour_variants: [
      { name: 'Ocean blue', hex: '#1d4ed8' },
      { name: 'Signal red', hex: '#dc2626' },
    ],
    sizes: ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
    dimensions: { length_mm: 285, width_mm: 98, height_mm: 31, weight_g: 310, note: 'Measured with caliper on sample #3 — not calibrated' },
  });
  const em = edited.data?.model;
  check('edit model saves variants, sizes and manual dimensions', edited.status === 200 && em.colour_variants.length === 2 && em.sizes.length === 4 && em.dimensions.length_mm === 285 && em.dimensions.calibrated === false, edited.data?.error);

  // ---------- 9. Gallery search / filter / sort ----------
  const search = await admin.get(`/api/models?q=${encodeURIComponent(modelNumber)}`);
  check('gallery search finds the new model', search.data.models.some((m) => m.id === model.id));
  const catFilter = await admin.get(`/api/models?category=Sports&status=ready&sort=name`);
  check('gallery category + status filter works', catFilter.data.models.every((m) => m.category === 'Sports' && m.status === 'ready') && catFilter.data.models.some((m) => m.id === model.id));

  // ---------- 10. Customer presentation link ----------
  const shareRes = await admin.post(`/api/models/${model.id}/shares`, { label: 'E2E customer', expires_days: 7 });
  check('create private share link', shareRes.status === 201 && !!shareRes.data?.share?.token, shareRes.data?.error);
  const token = shareRes.data.share.token;
  const pres = await anon.get(`/api/present/${token}`);
  const pp = pres.data?.product || {};
  check('customer view loads with token only', pres.status === 200 && pp.model_number === modelNumber && pp.colour_variants?.length === 2 && pp.sizes?.length === 4 && pp.dimensions?.calibrated === false);
  check('customer payload leaks no internal data', !('uploads' in pp) && !('id' in pp) && !('created_by' in pp) && !JSON.stringify(pres.data).includes('data/uploads') && !JSON.stringify(pres.data).includes('share_links'));
  const presGlb = await anon.get(`/api/present/${token}/model.glb`, { raw: true });
  const presBuf = Buffer.from(await presGlb.arrayBuffer());
  check('customer can load the GLB inline (no download prompt header)', presGlb.status === 200 && presGlb.headers.get('content-disposition') === 'inline' && presBuf.subarray(0, 4).toString('ascii') === 'glTF');
  const presBad = await anon.get('/api/present/not-a-real-token');
  check('invalid presentation token is 404', presBad.status === 404);
  const presPage = await anon.req('GET', `/present/${token}`, { raw: true });
  const presPageHtml = await presPage.text();
  check('customer presentation page is served without login', presPage.status === 200 && presPageHtml.includes('<div id="root">'), `status ${presPage.status}`);
  const badPage = await anon.req('GET', '/present/not-a-real-token', { raw: true });
  const badPageHtml = await badPage.text();
  check('unknown-token presentation page still loads the app shell', badPage.status === 200 && badPageHtml.includes('<div id="root">'), `status ${badPage.status}`);
  const shareList = await admin.get(`/api/models/${model.id}/shares`);
  check('view counter increments on presentation load', shareList.data.shares.find((s) => s.token === token)?.view_count >= 1);
  // customer token cannot be used on internal endpoints
  check('presentation token does not unlock internal APIs', (await anon.get(`/api/models/${model.id}`)).status === 401 && (await anon.get('/api/present/' + token + '/uploads')).status === 404);
  // revoke
  const revoke = await admin.del(`/api/shares/${shareRes.data.share.id}`);
  check('revoke share link', revoke.status === 200);
  check('revoked link is rejected (404)', (await anon.get(`/api/present/${token}`)).status === 404 && (await anon.get(`/api/present/${token}/model.glb`)).status === 404);
  // new link for later use
  const share2 = await admin.post(`/api/models/${model.id}/shares`, { label: 'Customer preview', expires_days: 30 });
  const token2 = share2.data.share.token;

  // ---------- 11. Duplicate ----------
  const dup = await admin.post(`/api/models/${model.id}/duplicate`);
  check('duplicate creates a ready copy with its own files', dup.status === 201 && dup.data.model.status === 'ready' && dup.data.model.id !== model.id && dup.data.model.model_number.startsWith(modelNumber), dup.data?.model?.model_number || dup.data?.error);
  const dupModel = dup.data.model;
  const dupGlb = await admin.get(`/api/models/${dupModel.id}/model.glb`, { raw: true });
  check('duplicated model has its own GLB', dupGlb.status === 200 && Buffer.from(await dupGlb.arrayBuffer()).length === glbBuf.length);

  // ---------- 12. Employee role permissions ----------
  const empEmail = `worker-${stamp}@solevision.local`;
  const newUser = await admin.post('/api/users', { name: 'Test Worker', email: empEmail, password: 'worker-pass-123', role: 'employee' });
  check('admin creates employee account', newUser.status === 201);
  const emp = new Client('employee');
  const empLogin = await emp.post('/api/auth/login', { email: empEmail, password: 'worker-pass-123' });
  check('employee can log in', empLogin.status === 200 && empLogin.data.user.role === 'employee');
  check('employee can list models', (await emp.get('/api/models')).status === 200);
  check('employee cannot list users (403)', (await emp.get('/api/users')).status === 403);
  check('employee cannot change branding (403)', (await emp.req('PUT', '/api/settings', { json: { company_name: 'Hacked' } })).status === 403);
  check('employee cannot create users (403)', (await emp.post('/api/users', { name: 'x', email: 'x@y.zz', password: '12345678' })).status === 403);
  await admin.del(`/api/users/${newUser.data.user.id}`);

  // ---------- 13. Real failure + retry ----------
  console.log('      simulating engine failure, then retrying after restoring the engine...');
  const pyPath = path.join(ROOT, 'engine', '.venv', 'bin', 'python');
  const pyBak = pyPath + '.e2e-bak';
  const modelBRes = await admin.post('/api/models', { model_number: `${modelNumber}-B`, product_name: 'Retry Test Sole' });
  const modelB = modelBRes.data.model;
  const upB = await admin.upload(modelB.id, 'front_angled', path.join(FIXTURES, 'sole_angled.jpg'), 'sole_angled.jpg');
  check('retry-test model has a valid photo', upB.status === 201);
  for (let i = 0; i < 30; i++) {
    const m = (await admin.get(`/api/models/${modelB.id}`)).data.model;
    if (m.uploads.every((u) => u.bg_status !== 'pending')) break;
    await sleep(1000);
  }
  let failureOk = false;
  let retryOk = false;
  if (fs.existsSync(pyPath)) {
    fs.renameSync(pyPath, pyBak);
    try {
      await sleep(11000); // let the engine status cache expire
      const genB = await admin.post(`/api/models/${modelB.id}/generate`);
      check('retry-test generation accepted', genB.status === 202, genB.data?.error);
      const runB = await waitJob(admin, modelB.id, { timeoutMs: 90_000 });
      const failedModel = (await admin.get(`/api/models/${modelB.id}`)).data.model;
      failureOk = runB.job.status === 'failed' && !!runB.job.error && failedModel.status === 'failed' && /engine/i.test(runB.job.error);
      check('missing engine produces a real failed job with error', failureOk, `status=${runB.job.status} error=${String(runB.job.error).slice(0, 120)}`);
      check('failed job exposes a log tail', typeof runB.job.log_tail === 'string' && runB.job.log_tail.length > 0);
    } finally {
      fs.renameSync(pyBak, pyPath);
    }
    await sleep(11000);
    const retry = await admin.post(`/api/models/${modelB.id}/retry`);
    check('retry re-queues the failed job', retry.status === 200 && (retry.data.job.status === 'queued' || retry.data.job.status === 'running'), retry.data?.error);
    console.log('      waiting for retried job (real reconstruction)...');
    const runB2 = await waitJob(admin, modelB.id, { timeoutMs: jobWaitMs });
    retryOk = runB2.job.status === 'ready' && runB2.job.attempts >= 2;
    check('retry succeeds and produces a ready model', retryOk, `status=${runB2.job.status} attempts=${runB2.job.attempts} ${runB2.job.error || ''}`);
  } else {
    check('engine python exists for failure simulation', false, pyPath);
  }

  // ---------- 14. Compare data ----------
  const readyList = await admin.get('/api/models?status=ready');
  check('two ready models available to compare', readyList.data.models.filter((m) => [model.id, dupModel.id, modelB.id].includes(m.id)).length >= 2);

  // ---------- summary ----------
  console.log(`\n=== SUMMARY: ${results.length - failed}/${results.length} checks passed, ${failed} failed ===`);
  const summary = {
    base: BASE,
    model_id: model.id,
    model_number: modelNumber,
    duplicate_id: dupModel.id,
    retry_model_id: modelB.id,
    present_token: token2,
    failed_checks: results.filter((r) => !r.ok),
    seconds: run1.seconds,
  };
  fs.writeFileSync(path.join(ROOT, 'data', 'e2e-summary.json'), JSON.stringify(summary, null, 2));
  console.log('Summary written to data/e2e-summary.json');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('\nE2E crashed:', err);
  process.exit(2);
});
