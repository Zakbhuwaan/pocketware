// Turns the enhanced product shot (item on a flat key colour) into a transparent PNG cut-out.
// Runs on the phone so the server never has to decode or encode images.

export function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const dist = (r, g, b, k) => Math.hypot(r - k[0], g - k[1], b - k[2]);

/**
 * The image model rarely paints the exact hex it was asked for, so key on the real background:
 * the median of the border pixels, if it is reasonably close to the requested key.
 */
export function estimateBackground(data, width, height, requested) {
  const samples = [];
  const take = (x, y) => { const i = (y * width + x) * 4; samples.push([data[i], data[i + 1], data[i + 2]]); };
  const step = Math.max(1, Math.floor(Math.min(width, height) / 64));
  for (let x = 0; x < width; x += step) { take(x, 0); take(x, height - 1); }
  for (let y = 0; y < height; y += step) { take(0, y); take(width - 1, y); }
  const median = [0, 1, 2].map((c) => samples.map((s) => s[c]).sort((a, b) => a - b)[samples.length >> 1]);
  return dist(...median, requested) < 140 ? median : requested;
}

/**
 * Keys out `key` in place (RGBA array). Pixels near the key become transparent, pixels far from it stay
 * opaque, and edge pixels in between are un-mixed from the key so no coloured fringe is left.
 * Returns the bounding box of what remains.
 */
export function keyOut(data, width, height, key, { inner = 70, outer = 150 } = {}) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const d = dist(data[i], data[i + 1], data[i + 2], key);
      const a = d <= inner ? 0 : d >= outer ? 1 : (d - inner) / (outer - inner);
      if (a < 1 && a > 0) {
        // observed = a*fg + (1-a)*key  =>  fg = (observed - (1-a)*key) / a
        for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, (data[i + c] - (1 - a) * key[c]) / a));
      }
      data[i + 3] = Math.round(a * data[i + 3]);
      if (data[i + 3] > 24) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Removes key colour that bled into the item's edge (e.g. a magenta rim on dark denim).
 * Only pixels within `radius` of the cut line change, so a genuinely purple item keeps its colour.
 * Spill shows as the key's strong channels rising above its weak ones; take that excess back off.
 */
export function despill(data, width, height, key, radius = 2) {
  const hi = [0, 1, 2].filter((c) => key[c] > 128), lo = [0, 1, 2].filter((c) => key[c] <= 128);
  if (!hi.length || !lo.length) return;
  // Pixels near transparency: dilate the "see-through" mask, rows then columns.
  const n = width * height, clear = new Uint8Array(n), near = new Uint8Array(n);
  for (let i = 0; i < n; i++) clear[i] = data[i * 4 + 3] < 128 ? 1 : 0;
  const rows = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let v = 0;
    for (let dx = -radius; dx <= radius && !v; dx++) { const xx = x + dx; if (xx >= 0 && xx < width && clear[y * width + xx]) v = 1; }
    rows[y * width + x] = v;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let v = 0;
    for (let dy = -radius; dy <= radius && !v; dy++) { const yy = y + dy; if (yy >= 0 && yy < height && rows[yy * width + x]) v = 1; }
    near[y * width + x] = v;
  }
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (!data[i + 3] || (!near[p] && data[i + 3] === 255)) continue;
    const spill = Math.min(...hi.map((c) => data[i + c])) - Math.max(...lo.map((c) => data[i + c]));
    if (spill > 0) for (const c of hi) data[i + c] -= spill;
  }
}

/**
 * Where each view sits in the enhanced image. With a front and a back the AI returns one image split
 * down the middle (front left, back right); a small gap either side of the middle is left out.
 */
export function panelRects(width, height, layout = 'front') {
  if (layout !== 'front-back') return [{ x: 0, y: 0, w: width, h: height }];
  const half = Math.floor(width / 2), gap = Math.round(width * 0.01);
  return [{ x: 0, y: 0, w: half - gap, h: height }, { x: half + gap, y: 0, w: width - half - gap, h: height }];
}

/** Enhanced image -> { front, back } cut-outs (back is null for a single view, or if it failed). */
export async function makeCutouts(blob, keyHex, layout = 'front') {
  const bitmap = await createImageBitmap(blob);
  try {
    const [f, b] = panelRects(bitmap.width, bitmap.height, layout);
    const front = await cutRegion(bitmap, f, keyHex);
    const back = b && front ? await cutRegion(bitmap, b, keyHex) : null;
    return { front, back };
  } finally { bitmap.close?.(); }
}

/** Enhanced image Blob + key colour -> trimmed transparent PNG Blob (or null if nothing was left). */
export async function makeCutout(blob, keyHex) {
  return (await makeCutouts(blob, keyHex)).front;
}

async function cutRegion(bitmap, rect, keyHex) {
  const { w: width, h: height } = rect;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, rect.x, rect.y, width, height, 0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  const key = estimateBackground(img.data, width, height, hexToRgb(keyHex));
  const box = keyOut(img.data, width, height, key);
  despill(img.data, width, height, key);
  if (!box || box.w * box.h < width * height * 0.02) return null; // keyed away almost everything: unusable
  ctx.putImageData(img, 0, 0);

  const pad = Math.round(Math.max(box.w, box.h) * 0.04);
  const out = document.createElement('canvas');
  out.width = box.w + pad * 2;
  out.height = box.h + pad * 2;
  out.getContext('2d').drawImage(canvas, box.x, box.y, box.w, box.h, pad, pad, box.w, box.h);
  return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
}
