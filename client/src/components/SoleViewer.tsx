import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Icon } from './Icons';
import { useI18n } from '../i18n';

type Preset = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';
const PRESETS: Preset[] = ['top', 'bottom', 'front', 'back', 'left', 'right'];
const PRESET_DIRS: Record<Preset, [number, number, number]> = {
  top: [0, 1, 0.0001],
  bottom: [0, -1, 0.0001],
  front: [0, 0.05, 1],
  back: [0, 0.05, -1],
  left: [-1, 0.05, 0],
  right: [1, 0.05, 0],
};
const BACKGROUNDS = [
  { id: 'navy', css: '#1d130e' },
  { id: 'black', css: '#060606' },
  { id: 'steel', css: '#39465a' },
  { id: 'light', css: '#e9eef6' },
  { id: 'white', css: '#ffffff' },
];

interface Engine {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  renderer: THREE.WebGLRenderer;
  root: THREE.Object3D;
  materials: { mat: THREE.MeshStandardMaterial; map: THREE.Texture | null; vertexColors: boolean }[];
  home: { pos: THREE.Vector3; target: THREE.Vector3; dist: number };
  tween: { fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; t0: number; dur: number } | null;
  keyLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  ambient: THREE.AmbientLight;
}

interface Props {
  src: string;
  variantHex?: string | null;
  className?: string;
  mode?: 'internal' | 'presentation';
  onStats?: (stats: { triangles: number; vertices: number; size: [number, number, number] }) => void;
  compact?: boolean;
}

export function SoleViewer({ src, variantHex = null, className = '', mode = 'internal', onStats, compact = false }: Props) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noWebgl, setNoWebgl] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [cssFull, setCssFull] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [textureOn, setTextureOn] = useState(true);
  const [panelOpen, setPanelOpen] = useState(false);
  const [bg, setBg] = useState('navy');
  const [lights, setLights] = useState({ key: 2.1, fill: 0.7, ambient: 0.5 });
  const [stats, setStats] = useState<{ triangles: number; vertices: number } | null>(null);

  const applyLook = useCallback(
    (hex: string | null, texOn: boolean) => {
      const eng = engineRef.current;
      if (!eng) return;
      for (const m of eng.materials) {
        if (texOn) {
          // texture on: show the baked texture, or the photo vertex colours (hull method)
          m.mat.map = m.map;
          m.mat.vertexColors = m.vertexColors;
          m.mat.color.set(hex || '#ffffff');
        } else {
          // texture off: shape only — no texture and no vertex colours
          m.mat.map = null;
          m.mat.vertexColors = false;
          m.mat.color.set(hex || '#b6c0ce');
        }
        m.mat.roughness = 0.68;
        m.mat.metalness = 0.02;
        m.mat.needsUpdate = true;
      }
    },
    []
  );

  const applyLights = useCallback((l: { key: number; fill: number; ambient: number }) => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.keyLight.intensity = l.key;
    eng.fillLight.intensity = l.fill;
    eng.ambient.intensity = l.ambient;
  }, []);

  // Create renderer + scene once
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      setNoWebgl(true);
      setLoading(false);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D model viewer');
    stage.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#1d130e');

    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
    camera.position.set(0.9, 0.75, 1.7);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.9;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.85;
    controls.screenSpacePanning = true;
    controls.enablePan = true;
    controls.enableZoom = true;
    controls.enableRotate = true;
    controls.autoRotateSpeed = 2.4;
    controls.minPolarAngle = 0; // full vertical rotation
    controls.maxPolarAngle = Math.PI;
    controls.minDistance = 0.05;
    controls.maxDistance = 50;

    // Soft studio reflections
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironment();
      scene.environment = pmrem.fromScene(envScene, 0.04).texture;
      (scene as any).environmentIntensity = 0.65;
      pmrem.dispose();
    } catch {
      /* environment is optional */
    }

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
    keyLight.position.set(2.5, 4, 3);
    const fillLight = new THREE.DirectionalLight(0xcfe0ff, 0.7);
    fillLight.position.set(-3, 1.5, -2.5);
    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(keyLight, fillLight, ambient);

    const resize = () => {
      const w = stage.clientWidth || 1;
      const h = stage.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    engineRef.current = {
      scene,
      camera,
      controls,
      renderer,
      root: new THREE.Group(),
      materials: [],
      home: { pos: camera.position.clone(), target: new THREE.Vector3(), dist: 2 },
      tween: null,
      keyLight,
      fillLight,
      ambient,
    };

    let raf = 0;
    const clock = new THREE.Clock();
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const eng = engineRef.current;
      if (!eng) return;
      const tw = eng.tween;
      if (tw) {
        const k = Math.min(1, (performance.now() - tw.t0) / tw.dur);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        eng.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
        eng.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
        if (k >= 1) eng.tween = null;
      }
      eng.controls.update(clock.getDelta());
      eng.renderer.render(eng.scene, eng.camera);
    };
    tick();

    const onFsChange = () => {
      setFullscreen(!!document.fullscreenElement && document.fullscreenElement === rootRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCssFull(false);
    };
    window.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKey);
      controls.dispose();
      const eng = engineRef.current;
      if (eng) {
        eng.scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat) mat.dispose();
        });
        const env = eng.scene.environment as THREE.Texture | null;
        env?.dispose?.();
      }
      renderer.dispose();
      if (renderer.domElement.parentElement === stage) stage.removeChild(renderer.domElement);
      engineRef.current = null;
    };
  }, []);

  // Load the GLB
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const loader = new GLTFLoader();
    loader.load(
      src,
      (gltf) => {
        if (cancelled || !engineRef.current) return;
        const e = engineRef.current;
        // remove and release the previous model
        e.scene.remove(e.root);
        e.root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry?.dispose();
          const oldMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const raw of oldMats) {
            const om = raw as THREE.MeshStandardMaterial | undefined;
            om?.map?.dispose();
            om?.dispose();
          }
        });
        e.materials = [];
        e.root = gltf.scene;
        let triangles = 0;
        let vertices = 0;
        gltf.scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const raw of mats) {
            const mat = raw as THREE.MeshStandardMaterial;
            const map = mat.map || null;
            const vertexColors = !!mat.vertexColors;
            mat.side = THREE.FrontSide;
            mat.metalness = 0.02;
            mat.roughness = 0.68;
            e.materials.push({ mat, map, vertexColors });
          }
          const g = mesh.geometry;
          vertices += g.attributes.position ? g.attributes.position.count : 0;
          triangles += g.index ? g.index.count / 3 : g.attributes.position ? g.attributes.position.count / 3 : 0;
        });
        e.scene.add(e.root);
        e.root.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(e.root);
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const size = box.getSize(new THREE.Vector3());
        const target = sphere.center.clone();
        const dist = Math.max(0.1, (sphere.radius / Math.sin((e.camera.fov * Math.PI) / 360)) * 1.28);
        const dir = new THREE.Vector3(0.62, 0.42, 1).normalize();
        e.home = { pos: target.clone().add(dir.multiplyScalar(dist)), target, dist };
        e.camera.near = Math.max(0.001, dist / 100);
        e.camera.far = dist * 30;
        e.camera.position.copy(e.home.pos);
        e.camera.updateProjectionMatrix();
        e.controls.target.copy(target);
        e.controls.minDistance = dist * 0.25;
        e.controls.maxDistance = dist * 4.5;
        e.controls.update();
        setStats({ triangles: Math.round(triangles), vertices });
        onStats?.({ triangles: Math.round(triangles), vertices, size: [size.x, size.y, size.z] });
        setLoading(false);
      },
      undefined,
      (err) => {
        if (cancelled) return;
        console.error('GLB load failed', err);
        setError(t('viewer.error'));
        setLoading(false);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [src, onStats, t]);

  // Apply look when texture / variant changes, and lights when sliders change
  useEffect(() => {
    applyLook(variantHex, textureOn);
  }, [variantHex, textureOn, applyLook, loading]);

  useEffect(() => {
    applyLights(lights);
  }, [lights, applyLights, loading]);

  // Background
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const found = BACKGROUNDS.find((b) => b.id === bg);
    eng.scene.background = new THREE.Color(found?.css || '#1d130e');
  }, [bg, loading]);

  // Auto rotate
  useEffect(() => {
    const eng = engineRef.current;
    if (eng) eng.controls.autoRotate = autoRotate && !loading;
  }, [autoRotate, loading]);

  const goPreset = (p: Preset) => {
    const eng = engineRef.current;
    if (!eng) return;
    const d = PRESET_DIRS[p];
    const dir = new THREE.Vector3(d[0], d[1], d[2]).normalize();
    const toPos = eng.home.target.clone().add(dir.multiplyScalar(eng.home.dist));
    eng.tween = {
      fromPos: eng.camera.position.clone(),
      toPos,
      fromTarget: eng.controls.target.clone(),
      toTarget: eng.home.target.clone(),
      t0: performance.now(),
      dur: 520,
    };
  };

  const resetCamera = () => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.tween = {
      fromPos: eng.camera.position.clone(),
      toPos: eng.home.pos.clone(),
      fromTarget: eng.controls.target.clone(),
      toTarget: eng.home.target.clone(),
      t0: performance.now(),
      dur: 520,
    };
  };

  const toggleFullscreen = async () => {
    const el = rootRef.current;
    if (!el) return;
    if (cssFull) {
      setCssFull(false);
      return;
    }
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        /* ignore */
      }
      return;
    }
    try {
      if (el.requestFullscreen) {
        await el.requestFullscreen();
        return;
      }
      throw new Error('no fullscreen api');
    } catch {
      setCssFull(true);
    }
  };

  const isFull = fullscreen || cssFull;

  return (
    <div ref={rootRef} className={`viewer ${isFull ? 'viewer-fullscreen' : ''} ${className}`}>
      <div className="viewer-stage" ref={stageRef} />

      {!loading && !error && !noWebgl && (
        <div className="viewer-topbar">
          <span className="pill">
            <Icon name="cube" size={13} /> 360°
          </span>
          {stats && !compact && (
            <span className="pill hide-mobile">{stats.triangles.toLocaleString()} triangles</span>
          )}
        </div>
      )}

      {(loading || error || noWebgl) && (
        <div className="viewer-overlay">
          <div>
            {loading && !error && !noWebgl && (
              <>
                <div className="spinner" />
                <div style={{ fontWeight: 600 }}>{t('viewer.loading')}</div>
              </>
            )}
            {noWebgl && (
              <>
                <Icon name="alert" size={34} />
                <p style={{ marginTop: 8 }}>{t('viewer.noWebgl')}</p>
              </>
            )}
            {error && !noWebgl && (
              <>
                <Icon name="alert" size={34} />
                <p style={{ marginTop: 8 }}>{error}</p>
              </>
            )}
          </div>
        </div>
      )}

      <div className="viewer-bottom">
        {PRESETS.map((p) => (
          <button key={p} className="btn on-dark btn-sm" onClick={() => goPreset(p)} title={t(`viewer.${p}`)}>
            {t(`viewer.${p}`)}
          </button>
        ))}
        <span className="spacer" />
        <button
          className={`btn on-dark btn-sm ${autoRotate ? 'active' : ''}`}
          onClick={() => setAutoRotate((v) => !v)}
          title={t('viewer.autoRotate')}
          aria-pressed={autoRotate}
        >
          <Icon name="rotate" size={16} />
          <span className="label">{t('viewer.btn.auto')}</span>
        </button>
        <button className="btn on-dark btn-sm" onClick={resetCamera} title={t('viewer.reset')}>
          <Icon name="reset" size={16} />
          <span className="label">{t('viewer.btn.reset')}</span>
        </button>
        <button
          className={`btn on-dark btn-sm ${panelOpen ? 'active' : ''}`}
          onClick={() => setPanelOpen((v) => !v)}
          title={t('viewer.btn.panel')}
          aria-expanded={panelOpen}
        >
          <Icon name="sliders" size={16} />
          <span className="label">{t('viewer.btn.panel')}</span>
        </button>
        <button className="btn on-dark btn-sm" onClick={toggleFullscreen} title={isFull ? t('viewer.exitFullscreen') : t('viewer.fullscreen')}>
          <Icon name="fullscreen" size={16} />
          <span className="label">{isFull ? t('viewer.exitFullscreen') : t('viewer.btn.full')}</span>
        </button>
      </div>

      {panelOpen && (
        <div className="viewer-panel">
          <div>
            <h4>{t('viewer.lighting')}</h4>
            <div className="slider-row">
              <span>{t('viewer.key')}</span>
              <span>{lights.key.toFixed(1)}</span>
              <input
                type="range"
                min={0}
                max={4}
                step={0.1}
                value={lights.key}
                onChange={(e) => setLights((l) => ({ ...l, key: Number(e.target.value) }))}
                aria-label={t('viewer.key')}
              />
            </div>
            <div className="slider-row">
              <span>{t('viewer.fill')}</span>
              <span>{lights.fill.toFixed(1)}</span>
              <input
                type="range"
                min={0}
                max={3}
                step={0.1}
                value={lights.fill}
                onChange={(e) => setLights((l) => ({ ...l, fill: Number(e.target.value) }))}
                aria-label={t('viewer.fill')}
              />
            </div>
            <div className="slider-row">
              <span>{t('viewer.ambient')}</span>
              <span>{lights.ambient.toFixed(1)}</span>
              <input
                type="range"
                min={0}
                max={2.5}
                step={0.1}
                value={lights.ambient}
                onChange={(e) => setLights((l) => ({ ...l, ambient: Number(e.target.value) }))}
                aria-label={t('viewer.ambient')}
              />
            </div>
          </div>
          <div>
            <h4>{t('viewer.background')}</h4>
            <div className="swatches">
              {BACKGROUNDS.map((b) => (
                <button
                  key={b.id}
                  className={`swatch ${bg === b.id ? 'active' : ''}`}
                  style={{ background: b.css }}
                  onClick={() => setBg(b.id)}
                  title={b.id}
                  aria-label={`${t('viewer.background')}: ${b.id}`}
                  aria-pressed={bg === b.id}
                />
              ))}
            </div>
            <h4 style={{ marginTop: 14 }}>{t('viewer.texture')}</h4>
            <button
              className={`btn btn-sm ${textureOn ? 'btn-primary' : ''}`}
              onClick={() => setTextureOn((v) => !v)}
              aria-pressed={textureOn}
              style={{ width: '100%' }}
            >
              <Icon name="image" size={15} />
              {textureOn ? t('viewer.textureOff') : t('viewer.textureOn')}
            </button>
          </div>
          <div>
            <h4>{t('viewer.views')}</h4>
            <div className="row wrap" style={{ gap: 6 }}>
              {PRESETS.map((p) => (
                <button key={p} className="btn on-dark btn-sm" onClick={() => goPreset(p)}>
                  {t(`viewer.${p}`)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {!compact && <div className="viewer-hint">{t('viewer.rotateHint')}</div>}
    </div>
  );
}
