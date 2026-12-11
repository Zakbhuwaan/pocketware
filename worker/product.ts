// Store-link import: product details from a shop page's structured data (schema.org JSON-LD, which most
// shops publish for search engines) with Open Graph tags as a fallback. No AI involved.

export interface ProductInfo {
  url: string;
  name: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  color: string | null;
  material: string | null;
  description: string | null;
  images: string[]; // the gallery; the user picks at most a front and a back from it
}

export const MAX_GALLERY = 12;

const str = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return str(v[0]);
  if (v && typeof v === 'object') return str((v as any).name ?? (v as any)['@value']);
  return null;
};

const isProduct = (o: any) => {
  const t = o?.['@type'];
  return (Array.isArray(t) ? t : [t]).some((x) => x === 'Product' || x === 'ProductGroup');
};

/** Every object in a JSON-LD document, including @graph members and nested values. */
function* walk(o: any, depth = 0): Generator<any> {
  if (!o || typeof o !== 'object' || depth > 6) return;
  if (Array.isArray(o)) { for (const x of o) yield* walk(x, depth + 1); return; }
  yield o;
  for (const v of Object.values(o)) if (v && typeof v === 'object') yield* walk(v, depth + 1);
}

function imagesOf(v: unknown): string[] {
  if (!v) return [];
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(imagesOf);
  if (typeof v === 'object') return imagesOf((v as any).url ?? (v as any).contentUrl);
  return [];
}

function offerPrice(offers: any): { price: number | null; currency: string | null } {
  for (const o of walk(offers)) {
    const p = Number(o.price ?? o.lowPrice ?? o.priceSpecification?.price);
    if (Number.isFinite(p) && p > 0) return { price: p, currency: str(o.priceCurrency ?? o.priceSpecification?.priceCurrency) };
  }
  return { price: null, currency: null };
}

/** Absolute https URLs only, de-duplicated (ignoring size query strings), at most MAX_GALLERY. */
export function cleanImages(urls: string[], base: string): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const u of urls) {
    let abs: URL;
    try { abs = new URL(u.trim(), base); } catch { continue; }
    if (abs.protocol === 'http:') abs.protocol = 'https:';
    if (abs.protocol !== 'https:') continue;
    const key = abs.host + abs.pathname;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(abs.href);
    if (out.length >= MAX_GALLERY) break;
  }
  return out;
}

export function extractProduct(ldJson: string[], meta: Record<string, string>, url: string): ProductInfo | null {
  let product: any = null;
  for (const raw of ldJson) {
    let doc: unknown;
    try { doc = JSON.parse(raw); } catch { continue; }
    for (const o of walk(doc)) if (isProduct(o)) { product = o; break; }
    if (product) break;
  }
  const variants: any[] = product?.hasVariant ? [].concat(product.hasVariant) : [];
  const { price, currency } = product ? offerPrice(product.offers ?? variants.map((v) => v.offers)) : { price: null, currency: null };
  const images = cleanImages([
    ...imagesOf(product?.image), ...variants.flatMap((v) => imagesOf(v.image)),
    ...(meta['og:image'] ? [meta['og:image']] : []),
  ], url);
  const name = str(product?.name) ?? meta['og:title'] ?? null;
  if (!images.length || !name) return null;
  const metaPrice = Number(meta['product:price:amount'] ?? meta['og:price:amount']);
  return {
    url,
    name: name.slice(0, 120),
    brand: str(product?.brand) ?? meta['product:brand'] ?? meta['og:site_name'] ?? null,
    price: price ?? (Number.isFinite(metaPrice) && metaPrice > 0 ? metaPrice : null),
    currency: currency ?? meta['product:price:currency'] ?? meta['og:price:currency'] ?? null,
    color: str(product?.color) ?? meta['product:color'] ?? null,
    material: str(product?.material),
    description: (str(product?.description) ?? meta['og:description'] ?? '')?.replace(/\s+/g, ' ').slice(0, 300) || null,
    images,
  };
}

/** Only public https pages and images; no IP literals or local names. */
export function safeUrl(input: string): URL | null {
  let u: URL;
  try { u = new URL(input); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname;
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || /(^|\.)(localhost|local|internal)$/.test(h)) return null;
  return u;
}
