import { db } from './db.js';
import { CATEGORIES } from './logic.js';

/** The API is served from the same address as the app (Cloudflare Worker), so only the key needs setting.
 *  A different server address can still be set, for local development. */
export async function getCloud() {
  const [url, key] = await Promise.all([db.settings.get('apiUrl'), db.settings.get('apiKey')]);
  const apiUrl = (url?.value || import.meta.env.VITE_API_URL || location.origin).replace(/\/+$/, '');
  return { apiUrl, apiKey: key?.value || '', ready: Boolean(apiUrl && key?.value) };
}

export async function saveCloud({ apiUrl, apiKey }) {
  await db.settings.bulkPut([{ key: 'apiUrl', value: apiUrl.trim() }, { key: 'apiKey', value: apiKey.trim() }]);
}

export class ApiError extends Error {
  constructor(message, status, title) { super(message); this.status = status; this.title = title; }
}

async function request(path, init, cloud) {
  const c = cloud ?? await getCloud();
  if (!c.ready) throw new ApiError('Cloud is not set up.', 0, 'not-configured');
  let res;
  try {
    res = await fetch(`${c.apiUrl}${path}`, { ...init, headers: { 'X-Api-Key': c.apiKey, ...init?.headers } });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError("Couldn't reach the server. Are you offline?", 0, 'offline');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.detail || body.title || `Server error ${res.status}`, res.status, body.title);
  }
  return res;
}
const call = async (path, init, cloud) => (await request(path, init, cloud)).json();

/** Usage at a glance: AI spend this month, Google credits left, backup storage. */
export const getStatus = (cloud) => call('/v1/status', { method: 'GET' }, cloud);
export const testCloud = getStatus;

/** Photos the pipeline accepts. */
export const canAnalyze = (mediaType) => ['image/jpeg', 'image/png', 'image/webp'].includes(mediaType);

/** Hard limit agreed for the app: a front and, optionally, a back. The server enforces it too. */
export const MAX_PHOTOS = 2;

/** Classify + enhance an item from its front (and optional back) photo. `hint`: shop description. */
export async function analyzeItem({ front, back = null, hint = '' }, signal) {
  const form = new FormData();
  form.append('front', front, `front.${front.type.split('/')[1] || 'jpg'}`);
  if (back) form.append('back', back, `back.${back.type.split('/')[1] || 'jpg'}`);
  if (hint) form.append('hint', hint.slice(0, 300));
  const qs = new URLSearchParams({ categories: CATEGORIES.join(',') });
  return call(`/v1/items/analyze?${qs}`, { method: 'POST', body: form, signal });
}

/** Store link -> { name, brand, price, currency, color, material, description, images[] } (no AI, free). */
export const importProduct = (url, signal) =>
  call('/v1/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }), signal });

/** One shop photo as a Blob (the phone can't read other sites' images directly). Asks for ~1280 px where the shop supports it. */
export async function fetchShopImage(url, signal, width = 1280) {
  const sized = /cdn\.shopify\.com/.test(url) ? `${url}${url.includes('?') ? '&' : '?'}width=${width}` : url;
  const res = await request(`/v1/image?url=${encodeURIComponent(sized)}`, { method: 'GET', signal });
  return res.blob();
}

export function base64ToBlob(data, type) {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
