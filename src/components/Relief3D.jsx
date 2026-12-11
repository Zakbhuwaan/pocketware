import { useEffect, useRef, useState } from 'react';
import { loadRelief, ReliefRenderer } from '../relief-gl.js';
import { MAX_PITCH, MAX_YAW, motion } from '../relief.js';

const blobIds = new WeakMap();
let nextBlobId = 1;
const blobId = (b) => { if (!blobIds.has(b)) blobIds.set(b, nextBlobId++); return blobIds.get(b); };

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * 3D view of one item or a whole outfit. `layers`: [{ blob, back?, scale?, offset?, dim? }].
 * When every layer has a back view it turns all the way round (drag it, or it shows its back now and then).
 * Draws only while on screen (and frees the GPU when it leaves), follows the category's motion,
 * `arrange(loaded)` may place layers once their shapes are known (outfits),
 * and when `interactive` it can be dragged to turn it (±35°); it eases back to its motion on release.
 */
export function Relief3D({ layers, kind = 'float', interactive = false, arrange, onFail, className = '' }) {
  const wrap = useRef(null);
  const kick = useRef(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(null);
  const key = layers.map((l) => `${blobId(l.blob)}:${l.back ? blobId(l.back) : 0}:${l.dim ? 1 : 0}:${l.scale ?? 1}:${(l.offset ?? []).join(',')}`).join('|');
  const round = layers.length > 0 && layers.every((l) => l.back);

  useEffect(() => {
    const el = wrap.current;
    if (!el || !('IntersectionObserver' in window)) { setVisible(true); return; }
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '80px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all(layers.map(async (l) => ({ ...l, ...(await loadRelief(l.blob)), back: l.back ? await loadRelief(l.back) : null })))
      .then((ls) => live && setLoaded(arrange ? arrange(ls.filter((l) => l.mesh)) : ls))
      .catch((e) => { console.warn('3D view unavailable', e); onFail?.(); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drag state lives in a ref so the draw loop reads it without re-rendering.
  const drag = useRef({ active: false, yaw: 0, pitch: 0, blend: 0, x: 0, y: 0, face: 0 });

  useEffect(() => {
    if (!visible || !loaded?.length) return;
    // A fresh canvas per run: its GPU context is released completely when the view stops
    // (off screen or unmounted), so scrolling through many items never runs out of contexts.
    const canvas = document.createElement('canvas');
    wrap.current.append(canvas);
    let r;
    try { r = new ReliefRenderer(canvas); r.setLayers(loaded); }
    catch (e) { canvas.remove(); console.warn('3D view unavailable', e); onFail?.(); return; }
    const still = reducedMotion();
    let raf, last = performance.now(), clock = 0;
    const frame = (now) => {
      const dt = Math.min(64, now - last); last = now;
      const d = drag.current;
      if (!still && !d.active) clock += dt;
      d.blend += ((d.active ? 1 : 0) - d.blend) * Math.min(1, dt / (d.active ? 60 : 450));
      const m = still ? { yaw: 16, pitch: 4, roll: 0, lift: 0 } : motion(kind, clock);
      // Turnable items rest facing whichever side was last dragged to (front 0°, back 180°).
      // The face eases rather than jumps, so letting go mid-turn swings round smoothly.
      if (round) { d.shown = (d.shown ?? d.face) + (d.face - (d.shown ?? d.face)) * Math.min(1, dt / 350); m.yaw += d.shown; }
      const pose = {
        yaw: m.yaw + (d.yaw - m.yaw) * d.blend, pitch: m.pitch + (d.pitch - m.pitch) * d.blend,
        roll: m.roll * (1 - d.blend), lift: m.lift * (1 - d.blend),
      };
      const glint = kind === 'glint' ? Math.max(0, Math.sin(clock / 700)) ** 6 : 0;
      d.pose = pose;
      r.draw(pose, { glint, fill: kind === 'outfit' ? 0.9 : 0.88 });
      if (!still || d.active || d.blend > 0.001) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    kick.current = () => { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); };
    return () => { cancelAnimationFrame(raf); kick.current = null; r.dispose(); canvas.remove(); };
  }, [visible, loaded, kind, round]); // eslint-disable-line react-hooks/exhaustive-deps

  const handlers = interactive ? {
    onPointerDown: (e) => {
      const d = drag.current;
      Object.assign(d, { active: true, moved: 0, x: e.clientX, y: e.clientY, yaw: d.pose?.yaw ?? 0, pitch: d.pose?.pitch ?? 0 });
      e.currentTarget.setPointerCapture(e.pointerId);
      kick.current?.();
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d.active) return;
      d.yaw = round ? d.yaw + (e.clientX - d.x) * 0.6 : Math.max(-MAX_YAW, Math.min(MAX_YAW, d.yaw + (e.clientX - d.x) * 0.45));
      d.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, d.pitch + (e.clientY - d.y) * 0.3));
      d.moved += Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y);
      d.x = e.clientX; d.y = e.clientY;
    },
    onPointerUp: () => {
      const d = drag.current;
      d.active = false;
      if (round) { d.face = Math.round(d.yaw / 180) * 180; d.shown = d.face; } // the release blend eases from the dragged angle to this face
      kick.current?.();
    },
    onPointerCancel: () => { drag.current.active = false; },
    // A drag isn't a tap: don't let it trigger what's around the view (e.g. the photo picker).
    onClick: (e) => { if (drag.current.moved > 6) { e.preventDefault(); e.stopPropagation(); } },
  } : {};

  return (
    <div
      ref={wrap}
      className={`relief ${interactive ? 'interactive' : ''} ${loaded ? 'ready' : ''} ${className}`}
      role={interactive ? 'img' : undefined}
      aria-label={interactive ? (round ? 'Drag to turn it round' : 'Drag to turn') : undefined}
      data-vaul-no-drag="" 
      {...handlers}
    />
  );
}
