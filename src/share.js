// Outfit share card: drawn on the phone from the cut-outs (no server, no AI), then shared with the
// system share sheet (Instagram, WhatsApp…) or saved.
import { SLOTS, layoutOutfit } from './relief.js';

const W = 1080, H = 1350;

/** Where a placed piece lands on the card (pure, for tests). Figure: ~1.9 m tall, feet on `ground`. */
export function cardRect({ scale, offset }, width, height, { ppm = 440, ground = 1060, cx = W / 2 } = {}) {
  const w = width * scale * ppm, h = height * scale * ppm;
  return { x: cx + offset[0] * ppm - w / 2, y: ground - offset[1] * ppm - h / 2, w, h };
}

/** pieces: [{ blob (cut-out), slot, category, name, brand? }] -> PNG Blob */
export async function renderOutfitCard(unordered, { title = "Today's fit", subtitle = '' } = {}) {
  const pieces = [...unordered].sort((a, b) => SLOTS.findIndex((s) => s.key === a.slot) - SLOTS.findIndex((s) => s.key === b.slot)); // head to toe
  const bitmaps = await Promise.all(pieces.map((p) => createImageBitmap(p.blob)));
  const dims = bitmaps.map((b) => { const L = Math.max(b.width, b.height); return { width: b.width / L, height: b.height / L }; });
  const placed = layoutOutfit(pieces.map((p, i) => ({ slot: p.slot, category: p.category, ...dims[i] })));

  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#f6f4ef'); bg.addColorStop(1, '#e4ece7');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // soft floor shadow
  const sh = g.createRadialGradient(W / 2, 1066, 10, W / 2, 1066, 230);
  sh.addColorStop(0, 'rgba(0,0,0,.18)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  g.save(); g.translate(0, 1066); g.scale(1, 0.12); g.translate(0, -1066); g.fillStyle = sh; g.fillRect(0, 1066 - 300, W, 600); g.restore();

  const order = placed.map((p, i) => i).sort((a, b) => placed[a].offset[2] - placed[b].offset[2]);
  g.shadowColor = 'rgba(0,0,0,.18)'; g.shadowBlur = 24; g.shadowOffsetY = 10;
  for (const i of order) {
    const r = cardRect(placed[i], dims[i].width, dims[i].height);
    g.drawImage(bitmaps[i], r.x, r.y, r.w, r.h);
  }
  g.shadowColor = 'transparent';
  bitmaps.forEach((b) => b.close?.());

  g.fillStyle = '#1d1d1f';
  g.font = '800 64px ui-rounded, -apple-system, system-ui, sans-serif';
  g.fillText(title, 72, 128);
  g.fillStyle = '#6b6a66';
  g.font = '500 32px -apple-system, system-ui, sans-serif';
  if (subtitle) g.fillText(subtitle, 72, 180);
  g.font = '600 28px -apple-system, system-ui, sans-serif';
  // Up to six pieces, two columns of three lines under the figure.
  const lines = pieces.map((p) => [p.name, p.brand].filter(Boolean).join(' · ')).slice(0, 6);
  g.fillStyle = '#1d1d1f';
  lines.forEach((l, k) => {
    const col = lines.length > 3 ? Math.floor(k / 3) : 0, row = lines.length > 3 ? k % 3 : k;
    const max = lines.length > 3 ? 26 : 52;
    g.fillText(l.length > max ? `${l.slice(0, max - 1)}…` : l, 72 + col * 480, 1140 + row * 42);
  });
  g.fillStyle = '#2f5d50';
  g.font = '800 30px ui-rounded, -apple-system, system-ui, sans-serif';
  g.textAlign = 'right';
  g.fillText('pocketware', W - 72, H - 60);
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

/** System share sheet when the phone supports sharing files, else a download. */
export async function shareImage(blob, name = 'outfit.png', title = 'My outfit') {
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'saved';
}
