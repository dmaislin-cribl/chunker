// River of time (1.3.112): the run as a 3D scene (three.js, MIT). The time range is a skyline of chunks
// along a ribbon, each as tall as the events it found, lit by its state at time t. While a chunk runs,
// particles rise from it into Cribl Search and stream on to the destination: their density follows the
// chunk's real events per second. Retries orbit their chunk, failures spark. Drag to turn, scroll to zoom,
// hover a chunk for its numbers. Reduced motion: one still frame, no particles.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { stateAt, type VizChunk, type VizState } from '../../../shared/run/runViz';
import { useReducedMotion, useVizColors, type VizColors } from './vizTheme';
import { fmtNum } from '../../lib/format';

/** The camera's vertical angle at the panel shape the scene is framed for (wide), 1.3.126. */
const RIVER_FOV = 42;
const RIVER_ASPECT = 2.6;

interface Props {
  chunks: VizChunk[];
  /** Wall-clock time the scene shows, epoch ms. */
  t: number;
  source: string;
  hub: string;
  destination: string;
  /** Formats a data time (epoch seconds) for the hover card. */
  fmtTime: (sec: number) => string;
  playing: boolean;
}

const W = 40;
const POOL = 3500;
const HUB = new THREE.Vector3(0, 8.5, -3);
const DEST = new THREE.Vector3(W / 2 + 4, 4.5, -1);
const STAGE_BG = '#0b0d12';

interface Tip { x: number; y: number; c: VizChunk; state: VizState }

function bez(a: THREE.Vector3, ctl: THREE.Vector3, b: THREE.Vector3, p: number, out: THREE.Vector3) {
  const q = 1 - p;
  out.set(q * q * a.x + 2 * q * p * ctl.x + p * p * b.x, q * q * a.y + 2 * q * p * ctl.y + p * p * b.y, q * q * a.z + 2 * q * p * ctl.z + p * p * b.z);
  return out;
}

const colorFor = (s: VizState, c: VizColors, attempts: number) =>
  s === 'done' ? c.ramp[4] ?? c.done : s === 'running' ? c.ramp[1] ?? c.running : s === 'failed' ? c.failed : s === 'canceled' ? c.subtle : attempts > 1 ? c.warning : '#2a3140';

export default function RiverOfTime({ chunks, t, source, hub, destination, fmtTime, playing }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const colors = useVizColors();
  const reduce = useReducedMotion();
  const [tip, setTip] = useState<Tip>();
  const [labels, setLabels] = useState<{ hub?: [number, number]; dest?: [number, number] }>({});
  const [failed, setFailed] = useState<string>();
  // The animation loop reads the latest props through this ref instead of being rebuilt every tick.
  const live = useRef({ chunks, t, playing, colors, reduce });
  live.current = { chunks, t, playing, colors, reduce };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'WebGL is not available');
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(STAGE_BG);
    scene.fog = new THREE.FogExp2(STAGE_BG, 0.012);
    const camera = new THREE.PerspectiveCamera(RIVER_FOV, 2, 0.1, 400);
    camera.position.set(-5, 11, 29);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(2, 3, 0);
    controls.enableDamping = true;
    controls.minDistance = 12;
    controls.maxDistance = 90;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.autoRotate = !live.current.reduce;
    controls.autoRotateSpeed = 0.25;

    scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(-10, 20, 14);
    scene.add(key);

    // The ribbon (the whole time range) and a faint grid floor.
    const ribbon = new THREE.Mesh(new THREE.BoxGeometry(W + 1, 0.12, 3.2), new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.6, metalness: 0.2, emissive: 0x06121a }));
    ribbon.position.y = -0.06;
    scene.add(ribbon);
    const grid = new THREE.GridHelper(120, 60, 0x1d2533, 0x141a24);
    grid.position.y = -0.2;
    scene.add(grid);

    // Chunks: one instanced box each.
    const all = live.current.chunks;
    const e0 = all.length ? Math.min(...all.map((c) => c.earliest)) : 0;
    const e1 = all.length ? Math.max(...all.map((c) => c.latest)) : 1;
    const span = Math.max(1, e1 - e0);
    const maxEv = Math.max(1, ...all.map((c) => c.events ?? 0));
    const height = (ev?: number) => 0.25 + 4.5 * (Math.log10(1 + (ev ?? 0)) / Math.log10(1 + maxEv));
    const xOf = (sec: number) => -W / 2 + ((sec - e0) / span) * W;
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1, emissive: 0xffffff, emissiveIntensity: 0.0, vertexColors: false });
    const bars = new THREE.InstancedMesh(box, mat, Math.max(1, all.length));
    bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(bars);
    const glowMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, toneMapped: false });
    const glow = new THREE.InstancedMesh(box, glowMat, Math.max(1, all.length));
    glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(glow);
    const centers = all.map((c) => (xOf(c.earliest) + xOf(c.latest)) / 2);
    const widths = all.map((c) => Math.max(0.04, xOf(c.latest) - xOf(c.earliest) - Math.min(0.12, (W / Math.max(1, all.length)) * 0.18)));

    // Hub (Cribl Search) and destination: glowing rings.
    const ringMat = (hex: string) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex), toneMapped: false });
    const hubRing = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.12, 16, 96), ringMat(live.current.colors.ramp[2] ?? '#87e8de'));
    hubRing.position.copy(HUB);
    scene.add(hubRing);
    const hubCore = new THREE.Mesh(new THREE.SphereGeometry(0.55, 32, 16), ringMat(live.current.colors.ramp[0] ?? '#e6fffb'));
    hubCore.position.copy(HUB);
    scene.add(hubCore);
    const destRing = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.1, 16, 96), ringMat(live.current.colors.series[2] ?? '#ff7c43'));
    destRing.position.copy(DEST);
    destRing.rotation.y = Math.PI / 2;
    scene.add(destRing);
    const destCore = new THREE.Mesh(new THREE.SphereGeometry(0.45, 32, 16), ringMat('#ffd8c2'));
    destCore.position.copy(DEST);
    scene.add(destCore);
    // The path from the hub to the destination, drawn faintly so the stream has a riverbed.
    const bedCtl = new THREE.Vector3((HUB.x + DEST.x) / 2, HUB.y + 4, -2);
    const bed = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => bez(HUB, bedCtl, DEST, i / 63, new THREE.Vector3()))), new THREE.LineBasicMaterial({ color: 0x2b3a4d, transparent: true, opacity: 0.7 }));
    scene.add(bed);

    // Particles: a fixed pool. Each carries the chunk it came from, its progress (0..1 rise to the hub,
    // 1..2 on to the destination) and its kind (0 flow, 1 retry orbit, 2 spark).
    const pos = new Float32Array(POOL * 3);
    const col = new Float32Array(POOL * 3);
    const owner = new Int32Array(POOL).fill(-1);
    const prog = new Float32Array(POOL);
    const speed = new Float32Array(POOL);
    const kind = new Uint8Array(POOL);
    const jitter = new Float32Array(POOL * 3);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const dot = (() => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const g = cv.getContext('2d')!;
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(cv);
    })();
    const points = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.55, map: dot, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    // Its bounding sphere is computed once, while every particle is parked out of sight: never cull.
    points.frustumCulled = false;
    scene.add(points);
    let free = 0;
    const spawn = (i: number, k: number) => {
      for (let n = 0; n < POOL; n++) {
        const j = (free + n) % POOL;
        if (owner[j] < 0) {
          owner[j] = i;
          prog[j] = 0;
          kind[j] = k;
          speed[j] = k === 2 ? 0.9 + Math.random() * 0.6 : 0.18 + Math.random() * 0.12;
          jitter[j * 3] = (Math.random() - 0.5) * widths[i]!;
          jitter[j * 3 + 1] = Math.random();
          jitter[j * 3 + 2] = (Math.random() - 0.5) * 1.6;
          free = (j + 1) % POOL;
          return;
        }
      }
    };

    let composer: EffectComposer | undefined;
    try {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 256), 0.85, 0.5, 0.2));
      composer.addPass(new OutputPass());
    } catch {
      composer = undefined;
    }

    const size = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.inlineSize = '100%';
      renderer.domElement.style.blockSize = '100%';
      composer?.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      // 1.3.126: keep the whole river in view at any width. The scene is framed for a wide panel
      // (RIVER_ASPECT); a narrower one widens the vertical angle so the sides aren't cut off, and the
      // scene shrinks instead.
      camera.fov = camera.aspect >= RIVER_ASPECT ? RIVER_FOV : (2 * Math.atan(Math.tan((RIVER_FOV * Math.PI) / 360) * (RIVER_ASPECT / camera.aspect)) * 180) / Math.PI;
      camera.updateProjectionMatrix();
    };
    size();
    // 1.3.124: the window the canvas is in (a pop-out has its own): its frames, observers and clock keep
    // going while the app's tab is hidden behind it; the app tab's requestAnimationFrame stops then.
    const view = (el.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    const ro = new view.ResizeObserver(size);
    ro.observe(el);

    let visible = true;
    const io = new view.IntersectionObserver(([en]) => (visible = !!en?.isIntersecting));
    io.observe(el);

    // Hover: which chunk is under the pointer.
    const ray = new THREE.Raycaster();
    const ptr = new THREE.Vector2();
    let hoverAt: { x: number; y: number } | undefined;
    const onMove = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      hoverAt = { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    const onLeave = () => {
      hoverAt = undefined;
      setTip(undefined);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);

    const m4 = new THREE.Matrix4();
    const tmpC = new THREE.Color();
    const a = new THREE.Vector3();
    const ctl = new THREE.Vector3();
    const out = new THREE.Vector3();
    const proj = new THREE.Vector3();
    const credit = new Float32Array(Math.max(1, all.length));
    let last = performance.now();
    let frame = 0;
    let raf = 0;
    let lastHover = -2;
    let burst = new Set<number>();

    const tick = () => {
      raf = view.requestAnimationFrame(tick);
      if (!visible) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      frame++;
      const { chunks: cs, t: at, colors: cl, reduce: still, playing: play } = live.current;
      controls.autoRotate = !still;
      const pulse = 0.5 + 0.5 * Math.sin(now / 260);
      const states: VizState[] = Array.from({ length: cs.length });
      for (let i = 0; i < cs.length && i < all.length; i++) {
        const c = cs[i]!;
        const s = stateAt(c, at);
        states[i] = s;
        const running = s === 'running';
        const h = s === 'waiting' ? 0.12 : running ? Math.max(0.3, height(c.events) * (0.35 + 0.65 * Math.min(1, (at - (c.start ?? at)) / Math.max(1, (c.end ?? at + 60_000) - (c.start ?? at))))) : height(c.events);
        m4.makeScale(widths[i]!, h, 1.6);
        m4.setPosition(centers[i]!, 0, 0);
        bars.setMatrixAt(i, m4);
        tmpC.set(colorFor(s, cl, c.attempts));
        bars.setColorAt(i, tmpC);
        // A thin glowing cap: bright on running chunks, faint on done ones, red on failed.
        m4.makeScale(widths[i]!, 0.06, 1.62);
        m4.setPosition(centers[i]!, h, 0);
        glow.setMatrixAt(i, m4);
        tmpC.set(running ? cl.ramp[0] ?? '#ffffff' : s === 'failed' ? cl.failed : s === 'done' ? cl.ramp[3] ?? cl.done : '#202836');
        if (running) tmpC.multiplyScalar(0.7 + 0.6 * pulse);
        glow.setColorAt(i, tmpC);
        if (!still && play !== false) {
          // Flow particles: about 2 a second per chunk, more for busy ones (log of events per second).
          if (running) {
            const dur = Math.max(1, ((c.end ?? at) - (c.start ?? at)) / 1000);
            const rate = c.events ? c.events / dur : 50;
            credit[i] += dt * (2 + 6 * Math.log10(1 + rate));
            while (credit[i] >= 1) {
              spawn(i, 0);
              credit[i] -= 1;
            }
            if (c.attempts > 1 && frame % 20 === 0) spawn(i, 1);
          }
          if (s === 'failed' && !burst.has(i)) {
            burst.add(i);
            for (let k = 0; k < 40; k++) spawn(i, 2);
          }
        }
        if (s !== 'failed') burst.delete(i);
      }
      bars.instanceMatrix.needsUpdate = true;
      glow.instanceMatrix.needsUpdate = true;
      if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
      if (glow.instanceColor) glow.instanceColor.needsUpdate = true;

      // Move the particles.
      const cFlow = new THREE.Color(cl.ramp[1] ?? '#b5f5ec').multiplyScalar(0.9);
      const cDest = new THREE.Color(cl.series[2] ?? '#ff7c43').multiplyScalar(1.4);
      const cRetry = new THREE.Color(cl.warning);
      const cSpark = new THREE.Color(cl.failed);
      for (let j = 0; j < POOL; j++) {
        const i = owner[j];
        if (i < 0) {
          pos[j * 3 + 1] = -999;
          continue;
        }
        const k = kind[j];
        prog[j] += dt * speed[j];
        const hx = centers[i]! + jitter[j * 3];
        const top = height(cs[i]?.events);
        if (k === 0) {
          if (prog[j] < 1) {
            a.set(hx, top, jitter[j * 3 + 2]);
            ctl.set(hx * 0.55, top + 5 + jitter[j * 3 + 1] * 3, 3);
            bez(a, ctl, HUB, prog[j], out);
            tmpC.copy(cFlow);
          } else if (prog[j] < 2) {
            const p = prog[j] - 1;
            ctl.copy(bedCtl).add(a.set(0, (jitter[j * 3 + 1] - 0.5) * 2.2, jitter[j * 3 + 2]));
            bez(HUB, ctl, DEST, p, out);
            tmpC.copy(cFlow).lerp(cDest, p);
          } else {
            owner[j] = -1;
            continue;
          }
        } else if (k === 1) {
          const ang = prog[j] * 6 + jitter[j * 3 + 1] * 6.28;
          out.set(centers[i]! + Math.cos(ang) * (widths[i]! / 2 + 0.5), top + 0.4 + Math.sin(ang * 0.5) * 0.3, Math.sin(ang) * 1.3);
          tmpC.copy(cRetry);
          if (prog[j] > 1.6) owner[j] = -1;
        } else {
          const p = prog[j];
          out.set(hx + jitter[j * 3] * 4 * p, top + p * 4 * jitter[j * 3 + 1] - p * p * 2.5, jitter[j * 3 + 2] * 3 * p);
          tmpC.copy(cSpark).multiplyScalar(Math.max(0, 1 - p));
          if (p > 1) owner[j] = -1;
        }
        pos[j * 3] = out.x;
        pos[j * 3 + 1] = out.y;
        pos[j * 3 + 2] = out.z;
        col[j * 3] = tmpC.r;
        col[j * 3 + 1] = tmpC.g;
        col[j * 3 + 2] = tmpC.b;
      }
      pg.attributes.position!.needsUpdate = true;
      pg.attributes.color!.needsUpdate = true;
      hubRing.rotation.x = now / 3000;
      hubRing.rotation.y = now / 4100;
      destRing.rotation.x = now / 3500;

      controls.update();
      if (composer) composer.render();
      else renderer.render(scene, camera);

      // Labels follow the hub and the destination on screen (every few frames).
      if (frame % 6 === 0) {
        const w = el.clientWidth;
        const h = el.clientHeight;
        const sp = (v: THREE.Vector3): [number, number] => {
          proj.copy(v).project(camera);
          return [((proj.x + 1) / 2) * w, ((1 - proj.y) / 2) * h];
        };
        setLabels({ hub: sp(HUB), dest: sp(DEST) });
      }
      if (hoverAt && frame % 3 === 0) {
        ray.setFromCamera(ptr, camera);
        const hit = ray.intersectObject(bars, false)[0];
        const i = hit?.instanceId ?? -1;
        if (i !== lastHover || i >= 0) {
          lastHover = i;
          setTip(i >= 0 && cs[i] ? { x: hoverAt.x, y: hoverAt.y, c: cs[i]!, state: states[i]! } : undefined);
        }
      }
    };
    tick();

    return () => {
      view.cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const ms = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const x of ms) x.dispose();
      });
      dot.dispose();
      composer?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      burst = new Set();
    };
    // Rebuilt when the chunk layout changes (a split adds chunks); states and colours update every frame.
  }, [chunks.length, chunks[0]?.earliest, chunks[chunks.length - 1]?.latest]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <div className="viz-stage viz-river" role="img" aria-label="3D view not available">{`The 3D view needs WebGL, which this browser has turned off (${failed}). The charts below show the same run.`}</div>;
  const label = (pt: [number, number] | undefined, text: string, align: 'start' | 'end' = 'start') =>
    pt && (
      <div className="viz-river-label" style={{ insetInlineStart: pt[0] + (align === 'start' ? 18 : -18), insetBlockStart: pt[1] - 10, transform: align === 'end' ? 'translateX(-100%)' : undefined }}>{text}</div>
    );
  return (
    <div className="viz-stage viz-river viz-river-dark" ref={host} role="img" aria-label={`3D view of the run: ${chunks.length} chunks from ${source}, through ${hub}, to ${destination}`}>
      <div className="viz-overlay">
        <span className="viz-river-label static">{source}</span>
      </div>
      {label(labels.hub, hub)}
      {label(labels.dest, destination, 'end')}
      {tip && (
        <div className="viz-tip" style={{ insetInlineStart: Math.min(tip.x + 14, (host.current?.clientWidth ?? 600) - 260), insetBlockStart: tip.y + 14 }}>
          <strong>{`${fmtTime(tip.c.earliest)} to ${fmtTime(tip.c.latest)}`}</strong>
          <div>{tip.state === 'done' ? 'Done' : tip.state === 'running' ? 'Running' : tip.state === 'failed' ? 'Failed' : tip.state === 'canceled' ? 'Canceled' : 'Waiting'}{tip.c.attempts > 1 ? ` · attempt ${tip.c.attempts}` : ''}{tip.c.split ? ' · split' : ''}</div>
          {tip.c.events !== undefined && <div>{`${fmtNum(tip.c.events)} events`}</div>}
          {tip.c.start !== undefined && tip.c.end !== undefined && <div>{`Searched in ${Math.max(1, Math.round((tip.c.end - tip.c.start) / 1000))} s`}</div>}
          {tip.c.error && <div>{tip.c.error.slice(0, 140)}</div>}
        </div>
      )}
    </div>
  );
}
