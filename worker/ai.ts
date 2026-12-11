// Gemini item pipeline: classify, then enhance. Pure helpers are exported for tests.

export interface ModelPrice { input: number; outputText: number; outputImage: number } // USD per 1M tokens

/** Paid-tier list prices (ai.google.dev/gemini-api/docs/pricing, Dec 2026). Unknown models are refused. */
export const PRICES: Record<string, ModelPrice> = {
  'gemini-3.1-flash-lite': { input: 0.25, outputText: 1.5, outputImage: 0 },
  'gemini-3.5-flash-lite': { input: 0.3, outputText: 2.5, outputImage: 0 },
  'gemini-3.1-flash-lite-image': { input: 0.25, outputText: 1.5, outputImage: 30 }, // Nano Banana 2 Lite
  'gemini-3.1-flash-image': { input: 0.5, outputText: 3, outputImage: 60 },         // Nano Banana 2
};

export function priceFor(model: string): ModelPrice {
  const p = PRICES[model];
  if (!p) throw new Error(`No price on file for Gemini model '${model}'. Add it to PRICES first.`);
  return p;
}

/** Cost of one call in millionths of a dollar (price per 1M tokens == micro-dollars per token). */
export function costMicroUsd(p: ModelPrice, usage: any): number {
  const n = (k: string) => Number(usage?.[k] ?? 0);
  let image = 0;
  for (const d of usage?.candidatesTokensDetails ?? []) if (d?.modality === 'IMAGE') image += Number(d.tokenCount ?? 0);
  const text = Math.max(0, n('candidatesTokenCount') - image) + n('thoughtsTokenCount');
  return Math.ceil(n('promptTokenCount') * p.input + text * p.outputText + image * p.outputImage);
}

export class GeminiError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
  get billingBlocked() { return this.status === 402; }
}

export async function generate(apiKey: string, model: string, body: unknown): Promise<{ json: any; cost: number }> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new GeminiError(`Gemini ${model} returned ${res.status}: ${text.slice(0, 300)}`, res.status);
  const json = JSON.parse(text);
  return { json, cost: costMicroUsd(priceFor(model), json.usageMetadata) };
}

/** Each category is shown the same way, so the wardrobe looks consistent. */
export function poseFor(category: string): string {
  switch (category.toLowerCase()) {
    case 't-shirt': case 'shirt': case 'vest': case 'jacket': case 'hoodie': case 'top':
      return 'on an invisible ghost mannequin, front view, filled out as if worn, sleeves relaxed at the sides';
    case 'pants': case 'jeans': case 'shorts': case 'trousers':
      return 'on an invisible ghost mannequin, front view, full length, legs straight and slightly apart';
    case 'socks': return 'as a pair standing upright side by side, as if on invisible feet, side view';
    case 'shoes': case 'sneakers': case 'boots': return 'as a pair, three-quarter side view, left shoe slightly in front of the right';
    case 'cap': case 'hat': return 'three-quarter front view, as if on an invisible head, brim facing the viewer';
    case 'sunglasses': case 'glasses': return 'front view, arms unfolded, slightly angled';
    default: return 'front view, upright, as a clean e-commerce product shot';
  }
}

export interface Classification { isWearable: boolean; category: string; name: string; colors: string[]; pattern: string; confidence: number }

const imagePart = (b64: string, mime: string) => ({ inline_data: { mime_type: mime, data: b64 } });

export function classifyRequest(b64: string, mime: string, categories: string[], hint = '') {
  const prompt =
    'You are cataloguing one item for a personal wardrobe app. Identify the single main piece of clothing or ' +
    'accessory in the photo (ignore the background, hangers, hands and other objects).\n' +
    `- category: one of ${categories.join(', ')}. Use "Other" only if none fits.\n` +
    '- name: 2 to 4 words a person would use, colour first, e.g. "Navy striped polo", "White court sneakers".\n' +
    '- colors: the 1 to 3 dominant colours of the item itself as #RRGGBB, most dominant first.\n' +
    '- pattern: one of solid, striped, checked, printed, graphic, textured, other.\n' +
    '- isWearable: false if the photo shows no clothing or accessory.\n' +
    '- confidence: 0 to 1, how sure you are of the category.' +
    (hint ? `
The shop describes it as: ${hint.slice(0, 300)}` : '');
  return {
    contents: [{ role: 'user', parts: [imagePart(b64, mime), { text: prompt }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          isWearable: { type: 'BOOLEAN' },
          category: { type: 'STRING', enum: [...categories, 'Other'] },
          name: { type: 'STRING' },
          colors: { type: 'ARRAY', items: { type: 'STRING' } },
          pattern: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['isWearable', 'category', 'name', 'colors', 'pattern', 'confidence'],
      },
    },
  };
}

export interface KeyColor { name: string; hex: string; rgb: [number, number, number] }
const KEY_COLORS: KeyColor[] = [
  { name: 'chroma green', hex: '#00FF00', rgb: [0, 255, 0] },
  { name: 'magenta', hex: '#FF00FF', rgb: [255, 0, 255] },
  { name: 'pure blue', hex: '#0000FF', rgb: [0, 0, 255] },
];

export function parseHex(s: unknown): [number, number, number] | null {
  if (typeof s !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(s.trim())) return null;
  const v = parseInt(s.trim().slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** Background the phone keys out: the candidate furthest from every item colour. */
export function pickKeyColor(itemColors: string[]): KeyColor {
  const rgbs = itemColors.map(parseHex).filter((x): x is [number, number, number] => x !== null);
  if (!rgbs.length) return KEY_COLORS[0];
  const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return KEY_COLORS.reduce((best, k) =>
    Math.min(...rgbs.map((c) => d(k.rgb, c))) > Math.min(...rgbs.map((c) => d(best.rgb, c))) ? k : best);
}

export interface Photo { b64: string; mime: string }

/** At most two photos per item, the front and (optionally) the back. Never more: one image call per item. */
export const MAX_PHOTOS = 2;

/**
 * Front only: one studio shot. Front + back: one image with the front on the left half and the back on
 * the right half (same cost: still a single image), which the phone splits and cuts out.
 */
export function enhanceRequest(front: Photo, back: Photo | null, c: Classification, key: KeyColor) {
  const keep = 'Keep it exactly the same item: same colours, print, logos, stitching, texture and proportions. Do not redesign, ' +
    'add or remove anything, and show no person, hands, hanger, tags or other objects. Soft, even studio lighting. ';
  const bg = `The background must be one completely flat, uniform ${key.name} colour, exactly ${key.hex}: no gradient, no floor, ` +
    'no shadow, no reflection, no texture, no dividing line.';
  if (!back) {
    const prompt = `Create a clean product photo of the ${c.name} (${c.category}) from this picture, shown ${poseFor(c.category)}. ` +
      keep + 'Centre it and fill about 85% of the frame height with an even margin. ' + bg;
    return {
      contents: [{ role: 'user', parts: [imagePart(front.b64, front.mime), { text: prompt }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '3:4' } },
    };
  }
  const prompt = `The first picture is the FRONT and the second is the BACK of the same ${c.name} (${c.category}). ` +
    `Create one wide product image split into two equal halves: the left half shows the FRONT, the right half shows the BACK, ` +
    `both shown ${poseFor(c.category)}, the back as if the same garment was turned around 180 degrees. ` +
    'Both views must have the same size, the same height and the same vertical position, each centred in its own half with an even margin, ' +
    'filling about 85% of the image height, and must not touch the middle of the image. ' + keep + bg;
  return {
    contents: [{ role: 'user', parts: [imagePart(front.b64, front.mime), imagePart(back.b64, back.mime), { text: prompt }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '3:2' } },
  };
}

export function parseClassification(res: any, categories: string[]): Classification {
  const text = (res?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text).find((t: any) => typeof t === 'string');
  if (!text) throw new GeminiError('Classifier returned no text');
  let j: any;
  try { j = JSON.parse(text); } catch { throw new GeminiError('Classifier returned invalid JSON'); }
  const raw = String(j.category ?? 'Other');
  const category = categories.find((x) => x.toLowerCase() === raw.toLowerCase()) ?? 'Other';
  return {
    isWearable: j.isWearable !== false,
    category,
    name: String(j.name ?? '').trim().slice(0, 60),
    colors: (Array.isArray(j.colors) ? j.colors : []).map((x: unknown) => String(x).trim()).filter((x: string) => parseHex(x)).slice(0, 3),
    pattern: String(j.pattern ?? 'solid'),
    confidence: Math.min(1, Math.max(0, Number(j.confidence) || 0)),
  };
}

export function firstImage(res: any): { mimeType: string; data: string } | null {
  for (const p of res?.candidates?.[0]?.content?.parts ?? []) {
    const d = p?.inlineData ?? p?.inline_data;
    if (d?.data) return { mimeType: d.mimeType ?? d.mime_type ?? 'image/png', data: d.data };
  }
  return null;
}

/** Bytes -> base64 without building one giant string per byte (keeps Worker CPU low). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
