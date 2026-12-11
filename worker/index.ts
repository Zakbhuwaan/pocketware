// pocketware on Cloudflare (Workers Free plan): serves the app's static files and a small API.
//   /v1/items/analyze      photo -> category, name, colours + enhanced product shot (Gemini)
//   /v1/backup/<name>      photo backups in Workers KV (PUT / GET / DELETE)
//   /v1/import             store link -> product details + photo gallery (no AI)
//   /v1/image?url=         one shop photo, fetched for the phone
//   /v1/status             usage at a glance
//   /admin/usage           same, for the owner (admin token)
// Everything else is the app (static assets, not counted against Worker limits).

import {
  GeminiError, MAX_PHOTOS, classifyRequest, enhanceRequest, firstImage, generate, parseClassification, pickKeyColor, priceFor, toBase64,
  type Photo,
} from './ai';
import { extractProduct, safeUrl } from './product';
import { Guards, limitsFrom } from './guards';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  PHOTOS: KVNamespace;
  API_KEY: string;
  ADMIN_TOKEN: string;
  GEMINI_API_KEY: string;
  ALERT_WEBHOOK_URL?: string;
  GEMINI_VISION_MODEL?: string;
  GEMINI_IMAGE_MODEL?: string;
  LIMIT_AI_USD_MONTH?: string;
  LIMIT_STORAGE_MB?: string;
  LIMIT_KV_WRITES_DAY?: string;
  LIMIT_KV_DELETES_DAY?: string;
  LIMIT_MAX_PHOTO_MB?: string;
  CREDIT_GRANTS?: string;
  CREDIT_SINCE?: string;
  CREDIT_USED_BEFORE_USD?: string;
  CREDIT_MARGIN_USD?: string;
}

const CLASSIFY_RESERVE = 5_000;   // $0.005 (real: ~$0.001)
const ENHANCE_RESERVE = 120_000;  // $0.12  (real: ~$0.04)
const OBJECT_NAME = /^(full|thumb)\/[a-f0-9]{64}\.jpg$/;
const CATEGORY = /^[\p{L}\p{N} '&-]{1,30}$/u;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const problem = (status: number, detail: string, title?: string) =>
  Response.json({ status, title: title ?? detail, detail }, { status, headers: { 'cache-control': 'no-store' } });

function same(a: string | null, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith('/v1/') && !path.startsWith('/admin/')) return env.ASSETS.fetch(req);

    const alert = async (key: string, msg: string) => {
      // once per key (keys carry the month), so a busy day doesn't spam
      const r = await env.DB.prepare('INSERT INTO alerts (key, ts) VALUES (?, ?) ON CONFLICT(key) DO NOTHING')
        .bind(key, Math.floor(Date.now() / 1000)).run();
      if (r.meta.changes === 1 && env.ALERT_WEBHOOK_URL)
        ctx.waitUntil(fetch(env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: `pocketware: ${msg}` }) }).catch(() => {}));
    };
    let guards: Guards;
    try { guards = new Guards(env.DB, limitsFrom(env as unknown as Record<string, unknown>), alert); }
    catch (e) { return problem(500, (e as Error).message, 'misconfigured'); }

    if (path.startsWith('/admin/')) {
      if (!same(req.headers.get('x-admin-token'), env.ADMIN_TOKEN)) return problem(401, 'Unauthorized');
      if (path === '/admin/usage' && req.method === 'GET') return json(await guards.usage());
      return problem(404, 'Not found');
    }

    if (!same(req.headers.get('x-api-key'), env.API_KEY)) return problem(401, 'Unauthorized');

    if (path === '/v1/status' && req.method === 'GET') return json({ state: 'Ok', ...(await guards.usage()) });
    if (path === '/v1/items/analyze' && req.method === 'POST') return analyze(req, url, env, guards);
    if (path === '/v1/import' && req.method === 'POST') return importProduct(req);
    if (path === '/v1/image' && req.method === 'GET') return proxyImage(url, 6 * 1024 * 1024);

    if (path.startsWith('/v1/backup/')) {
      const name = decodeURIComponent(path.slice('/v1/backup/'.length));
      if (!OBJECT_NAME.test(name)) return problem(400, 'Name must be (full|thumb)/<sha256>.jpg');
      if (req.method === 'PUT') return backupPut(req, name, env, guards);
      if (req.method === 'GET') {
        const body = await env.PHOTOS.get(name, 'stream');
        return body ? new Response(body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' } }) : problem(404, 'Not backed up');
      }
      if (req.method === 'DELETE') {
        if (!(await env.DB.prepare('SELECT 1 FROM objects WHERE name = ?').bind(name).first())) return new Response(null, { status: 204 });
        if (!(await guards.takeKvOp('delete'))) return problem(503, "Today's free delete allowance is used up. Try again tomorrow.", 'backup-paused');
        await env.PHOTOS.delete(name);
        await guards.releaseObject(name);
        return new Response(null, { status: 204 });
      }
    }
    return problem(404, 'Not found');
  },
} satisfies ExportedHandler<Env>;

async function backupPut(req: Request, name: string, env: Env, guards: Guards): Promise<Response> {
  const limits = limitsFrom(env as unknown as Record<string, unknown>);
  const declared = Number(req.headers.get('content-length'));
  if (!declared || declared > limits.maxPhotoBytes) return problem(413, 'Photo is larger than allowed.');
  const body = await req.arrayBuffer();
  if (body.byteLength !== declared || body.byteLength > limits.maxPhotoBytes) return problem(413, 'Photo size does not match.');

  const space = await guards.reserveObject(name, body.byteLength);
  if (space === 'exists') return json({ stored: true, exists: true }); // dedupe by content hash: costs nothing
  if (space === 'full') return problem(507, 'Backup storage is full. Delete photos to back up new ones.', 'backup-full');
  if (!(await guards.takeKvOp('write'))) {
    await guards.releaseObject(name);
    return problem(503, "Today's free backup allowance is used up. Backups resume tomorrow; your photos are safe on this phone.", 'backup-paused');
  }
  try {
    await env.PHOTOS.put(name, body);
  } catch (e) {
    await guards.releaseObject(name);
    return problem(503, 'Backup failed, try again later.', 'backup-paused');
  }
  return json({ stored: true, exists: false, bytes: body.byteLength });
}

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * The photos of one item: a raw image body (front only), or multipart fields `front` and optional `back`.
 * Hard limit: 2 photos. Anything more is refused before any AI call.
 */
export async function readPhotos(req: Request, maxBytes: number): Promise<{ front: Photo; back: Photo | null; hint: string } | Response> {
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const asPhoto = async (blob: Blob, mime: string): Promise<Photo | Response> => {
    if (!PHOTO_TYPES.includes(mime)) return problem(415, 'Photos must be JPEG, PNG or WebP.');
    if (!blob.size) return problem(400, 'A photo is empty.');
    if (blob.size > maxBytes) return problem(413, 'A photo is too large. Resize it on the phone first.');
    return { b64: toBase64(new Uint8Array(await blob.arrayBuffer())), mime };
  };
  if (type !== 'multipart/form-data') {
    const front = await asPhoto(await req.blob(), type);
    return front instanceof Response ? front : { front, back: null, hint: '' };
  }
  const form = await req.formData();
  const files = [...form.entries()].filter(([, v]) => typeof v !== 'string') as [string, File][];
  if (files.length > MAX_PHOTOS) return problem(400, `At most ${MAX_PHOTOS} photos per item: the front and the back.`, 'too-many-photos');
  if (files.some(([k]) => k !== 'front' && k !== 'back')) return problem(400, 'Photo fields must be named front and back.');
  const f = form.get('front'), b = form.get('back');
  if (!(f instanceof File)) return problem(400, 'The front photo is required.');
  const front = await asPhoto(f, f.type);
  if (front instanceof Response) return front;
  let back: Photo | null = null;
  if (b instanceof File) { const r = await asPhoto(b, b.type); if (r instanceof Response) return r; back = r; }
  return { front, back, hint: String(form.get('hint') ?? '').slice(0, 300) };
}

async function analyze(req: Request, url: URL, env: Env, guards: Guards): Promise<Response> {
  const categories = [...new Set((url.searchParams.get('categories') ?? '').split(',').map((c) => c.trim()).filter((c) => CATEGORY.test(c)))].slice(0, 20);
  if (!categories.length) return problem(400, 'Pass ?categories=T-shirt,Pants,...');
  const photos = await readPhotos(req, 4 * 1024 * 1024);
  if (photos instanceof Response) return photos;
  const { front, back, hint } = photos;

  const visionModel = env.GEMINI_VISION_MODEL || 'gemini-3.1-flash-lite';
  const imageModel = env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-lite-image';
  try { priceFor(visionModel); priceFor(imageModel); } catch (e) { return problem(500, (e as Error).message, 'misconfigured'); }

  const paused = () => problem(503, "AI is paused: this month's budget or the Google credits are used up. Photos are saved as they are.", 'ai-paused');
  const billing = () => problem(503, 'Photo enhancement is unavailable: the AI account needs its prepaid balance topped up. Photos are saved as they are.', 'ai-billing');

  if (!(await guards.reserveAi(CLASSIFY_RESERVE))) return paused();
  let c;
  try {
    const { json: res, cost } = await generate(env.GEMINI_API_KEY, visionModel, classifyRequest(front.b64, front.mime, categories, hint));
    await guards.settleAi(CLASSIFY_RESERVE, cost);
    c = parseClassification(res, categories);
  } catch (e) {
    // A failed call may still have been billed, so the reservation stays, except a 402 refusal.
    if (e instanceof GeminiError && e.billingBlocked) { await guards.settleAi(CLASSIFY_RESERVE, 0); return billing(); }
    console.warn('classify failed', (e as Error).message);
    return problem(502, "Couldn't analyse the photo right now. It was saved as it is.");
  }

  const result = (enhanced: unknown, notice: string | null) => json({ ...c, enhanced, notice });
  if (!c.isWearable) return result(null, "That doesn't look like clothing or an accessory, so it wasn't enhanced.");
  if (!(await guards.reserveAi(ENHANCE_RESERVE))) return result(null, 'AI is paused (monthly budget or Google credits used up), so the photo was kept as it is.');

  const key = pickKeyColor(c.colors);
  try {
    const { json: res, cost } = await generate(env.GEMINI_API_KEY, imageModel, enhanceRequest(front, back, c, key));
    await guards.settleAi(ENHANCE_RESERVE, cost);
    const img = firstImage(res);
    return img
      ? result({ ...img, keyColor: key.hex, layout: back ? 'front-back' : 'front' }, null)
      : result(null, "The image model didn't return a picture this time, so the photo was kept as it is.");
  } catch (e) {
    if (e instanceof GeminiError && e.billingBlocked) { await guards.settleAi(ENHANCE_RESERVE, 0); return billing(); }
    console.warn('enhance failed', (e as Error).message);
    return result(null, 'Enhancement failed this time, so the photo was kept as it is. You can try again from the item.');
  }
}

const FETCH_HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; pocketware/1.0; personal wardrobe import)',
  accept: 'text/html,application/xhtml+xml,image/avif,image/webp,image/*;q=0.9,*/*;q=0.8',
  'accept-language': 'en-IN,en;q=0.9',
};

/** Store link -> product details and photo gallery (structured data only; no AI, no cost). */
async function importProduct(req: Request): Promise<Response> {
  const body = await req.json<{ url?: string }>().catch(() => ({} as { url?: string }));
  const target = safeUrl(String(body.url ?? ''));
  if (!target) return problem(400, 'Paste a full https:// link to the product page.');
  let res: Response;
  try {
    res = await fetch(target.href, { headers: FETCH_HEADERS, redirect: 'follow', signal: AbortSignal.timeout(10_000) });
  } catch {
    return problem(504, "The shop didn't respond. Add photos instead (screenshots of the shop's photos work).", 'import-failed');
  }
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html'))
    return problem(422, "This shop doesn't allow importing. Add photos instead (screenshots of the shop's photos work).", 'import-blocked');

  const ld: string[] = [], meta: Record<string, string> = {};
  let cur: string | null = null;
  await new HTMLRewriter()
    .on('script[type="application/ld+json"]', {
      element(el) { cur = ''; el.onEndTag(() => { if (cur !== null && ld.length < 20) ld.push(cur); cur = null; }); },
      text(t) { if (cur !== null && cur.length < 500_000) cur += t.text; },
    })
    .on('meta', {
      element(el) {
        const k = el.getAttribute('property') ?? el.getAttribute('name'), v = el.getAttribute('content');
        if (k && v && /^(og:|product:)/.test(k) && !(k in meta)) meta[k] = v;
      },
    })
    .transform(res).arrayBuffer();

  const info = extractProduct(ld, meta, res.url || target.href);
  return info ? json(info) : problem(422, "Couldn't find the product's photos on that page. Add photos instead.", 'import-blocked');
}

/** Downloads one shop photo for the phone (which can't read other sites' images itself). */
async function proxyImage(url: URL, maxBytes: number): Promise<Response> {
  const target = safeUrl(url.searchParams.get('url') ?? '');
  if (!target) return problem(400, 'Not a valid https image link.');
  let res: Response;
  // Ask for formats the AI accepts (shop CDNs otherwise send AVIF, which Gemini can't read).
  const headers = { ...FETCH_HEADERS, accept: 'image/jpeg,image/png;q=0.9,image/webp;q=0.8' };
  try { res = await fetch(target.href, { headers, signal: AbortSignal.timeout(10_000) }); }
  catch { return problem(504, "The shop's photo didn't load."); }
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!res.ok || !PHOTO_TYPES.includes(type)) return problem(422, "That photo couldn't be loaded from the shop.");
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > maxBytes) return problem(413, 'That photo is too large.');
  const body = await res.arrayBuffer();
  if (body.byteLength > maxBytes) return problem(413, 'That photo is too large.');
  return new Response(body, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
}
