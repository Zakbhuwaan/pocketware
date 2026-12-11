import { describe, expect, it } from 'vitest';
import { creditsAvailableMicro, limitsFrom } from './guards';
import { cleanImages, extractProduct, safeUrl } from './product';
import { readPhotos } from './index';

const pool = {
  grants: [{ usd: 10, expires: '2027-05-01' }, { usd: 10, expires: '2027-06-01' }, { usd: 10, expires: '2027-07-01' }, { usd: 10, expires: '2027-07-01' }],
  since: '2026-12-06', usedBeforeUsd: 0.5, marginUsd: 2,
};

describe('credits', () => {
  it('counts all grants, minus what was used and a safety margin', () => {
    const c = creditsAvailableMicro(pool, 1_500_000, new Date('2026-12-10'));
    expect(c.available).toBe(38_000_000);
    expect(c.spendable).toBe(36_000_000);
    expect(c.nextExpiry).toBe('2027-05-01');
    expect(c.expiringMicro).toBe(8_000_000); // the May grant, after $2 of use
  });
  it('drops expired grants, using the earliest-expiring first', () => {
    const c = creditsAvailableMicro(pool, 4_500_000, new Date('2027-05-15'));
    expect(c.available).toBe(30_000_000); // $5 used from May's grant, its other $5 expired
  });
  it('has nothing to spend once everything expired', () =>
    expect(creditsAvailableMicro(pool, 0, new Date('2027-08-01')).spendable).toBe(0));
  it('parses the pool from config and rejects bad grants', () => {
    expect(limitsFrom({ CREDIT_GRANTS: JSON.stringify(pool.grants) }).credits.grants).toHaveLength(4);
    expect(() => limitsFrom({ CREDIT_GRANTS: '[{"usd":10}]' })).toThrow();
  });
});

describe('store import', () => {
  const ld = JSON.stringify({
    '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, {
      '@type': 'Product', name: 'Oversized Graphic Tee', brand: { '@type': 'Brand', name: 'Snitch' }, color: 'Olive',
      image: ['//cdn.shop.com/a.jpg?w=800', 'https://cdn.shop.com/a.jpg?w=1600', { url: '/b.jpg' }],
      offers: [{ '@type': 'Offer', price: '1299.00', priceCurrency: 'INR' }],
    }],
  });

  it('reads name, brand, price and the gallery from JSON-LD', () => {
    const p = extractProduct(['not json', ld], {}, 'https://www.shop.com/p/tee')!;
    expect(p).toMatchObject({ name: 'Oversized Graphic Tee', brand: 'Snitch', price: 1299, currency: 'INR', color: 'Olive' });
    expect(p.images).toEqual(['https://cdn.shop.com/a.jpg?w=800', 'https://www.shop.com/b.jpg']); // size variants de-duplicated
  });
  it('falls back to Open Graph tags', () => {
    const p = extractProduct([], { 'og:title': 'Linen shirt', 'og:image': 'https://x.com/s.jpg', 'product:price:amount': '2490', 'product:price:currency': 'INR' }, 'https://x.com/p');
    expect(p).toMatchObject({ name: 'Linen shirt', price: 2490, currency: 'INR', images: ['https://x.com/s.jpg'] });
  });
  it('gives up without photos', () => expect(extractProduct([], { 'og:title': 'x' }, 'https://x.com')).toBeNull());
  it('caps the gallery', () => expect(cleanImages(Array.from({ length: 30 }, (_, i) => `https://x.com/${i}.jpg`), 'https://x.com')).toHaveLength(12));
  it('only fetches public https addresses', () => {
    expect(safeUrl('https://www.myntra.com/tshirts/x/123/buy')).not.toBeNull();
    for (const bad of ['http://shop.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://user:pw@shop.com', 'javascript:alert(1)', 'https://intranet/x'])
      expect(safeUrl(bad)).toBeNull();
  });
});

describe('two-photo limit', () => {
  const jpg = (name = 'a.jpg') => new File([new Uint8Array([255, 216, 255, 217])], name, { type: 'image/jpeg' });
  const post = (form: FormData) => new Request('https://x/v1/items/analyze', { method: 'POST', body: form });

  it('accepts a front, or a front and a back', async () => {
    const one = new FormData(); one.append('front', jpg());
    const r1 = await readPhotos(post(one), 1e6);
    expect(r1).not.toBeInstanceOf(Response);
    const two = new FormData(); two.append('front', jpg()); two.append('back', jpg());
    const r2 = await readPhotos(post(two), 1e6) as any;
    expect(r2.back).not.toBeNull();
  });
  it('refuses a third photo before any AI call', async () => {
    const f = new FormData(); f.append('front', jpg()); f.append('back', jpg()); f.append('back', jpg('c.jpg'));
    const r = await readPhotos(post(f), 1e6) as Response;
    expect(r.status).toBe(400);
    expect((await r.json() as any).title).toBe('too-many-photos');
  });
  it('requires the front, and only front/back fields', async () => {
    const onlyBack = new FormData(); onlyBack.append('back', jpg());
    expect(((await readPhotos(post(onlyBack), 1e6)) as Response).status).toBe(400);
    const other = new FormData(); other.append('front', jpg()); other.append('side', jpg());
    expect(((await readPhotos(post(other), 1e6)) as Response).status).toBe(400);
  });
  it('still accepts a single raw photo', async () => {
    const r = await readPhotos(new Request('https://x', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array([1, 2, 3]) }), 1e6);
    expect(r).not.toBeInstanceOf(Response);
  });
});
