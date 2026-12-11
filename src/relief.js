// Free 3D view: the enhanced cut-out is "inflated" into a soft relief (thick in the middle, thin at the
// edges, like the garment filled out on a mannequin) and drawn with real lighting. Everything here is
// pure maths so it can be tested; relief-gl.js draws it.

export const MAX_YAW = 35;   // beyond this the hidden sides would show, and they aren't in the photo
export const MAX_PITCH = 14;

/**
 * Builds a lit mesh from the cut-out's alpha channel (sampled on a small grid).
 * Coordinates: x right, y up, z towards the viewer; the longer side of the image spans 1 unit.
 */
export function buildRelief(alpha, w, h, { depth = 0.5, edge = 8 } = {}) {
  const n = w * h;
  // Chamfer (3-4) distance from every inside cell to the outside; outside the grid counts as outside.
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = alpha[i] > 127 ? 1e9 : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (d[i]) d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x - 1, y - 1) + 4, at(x, y - 1) + 3, at(x + 1, y - 1) + 4);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (d[i]) d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x + 1, y + 1) + 4, at(x, y + 1) + 3, at(x - 1, y + 1) + 4);
  }
  let r = 0;
  for (let i = 0; i < n; i++) { d[i] /= 3; if (d[i] > r) r = d[i]; }
  if (r === 0) return null;

  // Round profile: a circle of radius r across the thickest part, so thin sleeves stay thin.
  let z = new Float32Array(n);
  for (let i = 0; i < n; i++) z[i] = d[i] > 0 ? depth * Math.sqrt(Math.max(0, 2 * r * d[i] - d[i] * d[i])) : 0;
  for (let pass = 0; pass < 2; pass++) z = blur(z, w, h);
  for (let i = 0; i < n; i++) if (alpha[i] <= edge) z[i] = 0;

  const s = 1 / (Math.max(w, h) - 1);
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  let maxZ = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    positions.set([(x - (w - 1) / 2) * s, ((h - 1) / 2 - y) * s, z[i] * s], i * 3);
    uvs.set([x / (w - 1), y / (h - 1)], i * 2);
    const gx = (z[y * w + Math.min(w - 1, x + 1)] - z[y * w + Math.max(0, x - 1)]) / 2;
    const gy = -(z[Math.min(h - 1, y + 1) * w + x] - z[Math.max(0, y - 1) * w + x]) / 2;
    const len = Math.hypot(gx, gy, 1);
    normals.set([-gx / len, -gy / len, 1 / len], i * 3);
    if (z[i] * s > maxZ) maxZ = z[i] * s;
  }

  // Only cells touching the item; the texture's own alpha draws the exact (sharp) outline.
  const idx = [];
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const a = y * w + x, b = a + 1, c = a + w, e = c + 1;
    if (alpha[a] > edge || alpha[b] > edge || alpha[c] > edge || alpha[e] > edge) idx.push(a, c, b, b, c, e);
  }
  return { positions, normals, uvs, indices: new Uint16Array(idx), width: (w - 1) * s, height: (h - 1) * s, depth: maxZ };
}

function blur(src, w, h) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) { sum += src[yy * w + xx]; k++; }
    }
    out[y * w + x] = sum / k;
  }
  return out;
}

/** Grid size for an image, longest side `grid` cells (≤ 128, so indices fit in 16 bits). */
export function gridSize(width, height, grid = 112) {
  const L = Math.max(width, height);
  return [Math.max(2, Math.round((grid * width) / L)), Math.max(2, Math.round((grid * height) / L))];
}

/** Each category keeps its own character, now as a turn in 3D (degrees; lift in scene units). */
export function motion(kind, ms) {
  const t = ms / 1000, s = Math.sin;
  switch (kind) {
    case 'sway': return { yaw: 24 * s(t * 0.9), pitch: 2 * s(t * 1.8), roll: 1.5 * s(t * 0.9), lift: 0 };
    case 'swing': return { yaw: 22 * s(t * 0.8), pitch: 3 * s(t * 1.6), roll: 2 * s(t * 0.8), lift: 0 };
    case 'hop': return { yaw: 20 * s(t * 1.2), pitch: 4, roll: 0, lift: 0.05 * Math.abs(s(t * 2.6)) };
    case 'turn': return { yaw: 32 * s(t * 0.7), pitch: 8, roll: 0, lift: 0.01 * s(t * 1.4) };
    case 'tilt': return { yaw: 24 * s(t), pitch: 6 + 4 * s(t * 1.3), roll: 5 * s(t * 0.8), lift: 0 };
    case 'glint': return { yaw: 28 * s(t * 0.8), pitch: 4, roll: 0, lift: 0 };
    case 'outfit': return { yaw: 26 * s(t * 0.5), pitch: 3, roll: 0, lift: 0 };
    default: return { yaw: 18 * s(t * 0.8), pitch: 3, roll: 0, lift: 0.015 * s(t * 1.6) };
  }
}

/** Outfit slots, top to bottom, placed with rough human proportions (units ≈ metres). */
export const SLOTS = [
  { key: 'cap', label: 'Cap', categories: ['Cap'], width: 0.28, top: 1.79, z: 0.02 },
  { key: 'eyes', label: 'Sunglasses', categories: ['Sunglasses'], width: 0.16, center: 1.63, z: 0.16 },
  { key: 'top', label: 'Top', categories: ['T-shirt', 'Vest'], width: 0.64, top: 1.50, z: 0.05, widthFor: { Vest: 0.44 } },
  { key: 'bottom', label: 'Pants', categories: ['Pants'], height: 1.0, top: 1.07, z: 0 },
  { key: 'socks', label: 'Socks', categories: ['Socks'], height: 0.24, bottom: 0.02, z: 0.01 },
  { key: 'shoes', label: 'Shoes', categories: ['Shoes'], width: 0.34, bottom: 0, z: 0.06 },
];

/** Where each chosen piece goes: scale + centre, so they read as one person wearing them. */
export function layoutOutfit(pieces) {
  return pieces.map(({ slot, category, width, height }) => {
    const sl = SLOTS.find((x) => x.key === slot);
    const scale = sl.height ? sl.height / height : (sl.widthFor?.[category] ?? sl.width) / width;
    const hh = (height * scale) / 2;
    const cy = sl.center ?? (sl.top !== undefined ? sl.top - hh : sl.bottom + hh);
    return { scale, offset: [0, cy, sl.z] };
  });
}

// ---- tiny matrix helpers (column-major, as WebGL expects) ----
export function perspective(fovDeg, aspect, near, far) {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
export function multiply(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = v;
  }
  return o;
}
/** Rotation (yaw about y, pitch about x, roll about z, in degrees) then translation. */
export function transform({ yaw = 0, pitch = 0, roll = 0 }, [tx, ty, tz] = [0, 0, 0], scale = 1) {
  const rad = Math.PI / 180, [cy, sy] = [Math.cos(yaw * rad), Math.sin(yaw * rad)];
  const [cp, sp] = [Math.cos(pitch * rad), Math.sin(pitch * rad)], [cr, sr] = [Math.cos(roll * rad), Math.sin(roll * rad)];
  const Ry = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
  const Rx = [1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, 0, 0, 0, 1];
  const Rz = [cr, sr, 0, 0, -sr, cr, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const m = multiply(Rx, multiply(Ry, Rz));
  for (let i = 0; i < 12; i++) m[i] *= scale;
  m[12] = tx; m[13] = ty; m[14] = tz;
  return m;
}
