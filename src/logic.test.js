import { describe, it, expect } from 'vitest';
import { laundryStatus, shoppingInsights, validateUpload, donationCandidates } from './logic.js';

const item = (category, worn = 0, tier = 'U') => ({ category, worn, tier });

describe('laundryStatus', () => {
  it('handles an empty wardrobe without dividing by zero', () => {
    const s = laundryStatus([]);
    expect(s.pct).toBe(0);
    expect(s.timeForLaundry).toBe(false);
  });

  it('fills proportionally and trips at the threshold', () => {
    const items = [item('Pants', 1), item('Pants', 1), item('Pants', 1), item('Shoes'), item('Shoes')];
    expect(laundryStatus(items, 60).pct).toBe(60);
    expect(laundryStatus(items, 60).overThreshold).toBe(true);
    expect(laundryStatus(items, 70).overThreshold).toBe(false);
  });

  it('warns before a category runs out even under the threshold', () => {
    const items = [item('Socks', 1), item('Socks', 0), ...Array.from({ length: 8 }, () => item('T-shirt'))];
    const s = laundryStatus(items, 60);
    expect(s.overThreshold).toBe(false);
    expect(s.lowStock.map((c) => c.category)).toEqual(['Socks']);
    expect(s.timeForLaundry).toBe(true);
  });

  it('does not flag a category that only ever had one clean item', () => {
    const s = laundryStatus([item('Cap'), item('Shoes'), item('Shoes')]);
    expect(s.lowStock).toEqual([]);
  });
});

describe('shoppingInsights', () => {
  it('counts tiers and flags thin or weak categories', () => {
    const rows = shoppingInsights([item('Shoes', 0, 'C'), item('Shoes', 0, 'D'), item('Pants', 0, 'S')]);
    const shoes = rows.find((r) => r.category === 'Shoes');
    expect(shoes.count).toBe(2);
    expect(shoes.tiers.C).toBe(1);
    expect(shoes.hints).toEqual(['Thin', 'No S/A pieces']);
    expect(rows.find((r) => r.category === 'Cap').hints).toEqual(['None owned']);
  });
});

describe('validateUpload', () => {
  const file = (type, mb) => ({ type, size: mb * 1024 * 1024 });
  it('accepts normal photos and short videos', () => {
    expect(validateUpload(file('image/jpeg', 4))).toBeNull();
    expect(validateUpload(file('video/mp4', 10))).toBeNull();
  });
  it('rejects oversized and unsupported files with the limit in the message', () => {
    expect(validateUpload(file('image/jpeg', 40))).toMatch(/limit is 25 MB/);
    expect(validateUpload(file('video/mp4', 80))).toMatch(/limit is 30 MB/);
    expect(validateUpload(file('application/pdf', 1))).toMatch(/Only photos/);
  });
});

it('donation candidates are the D tier', () => {
  expect(donationCandidates([item('Cap', 0, 'D'), item('Cap', 0, 'A')])).toHaveLength(1);
});

import { suggestOutfit, wearStats, weatherKind } from './logic.js';

describe('suggestOutfit', () => {
  const slots = [
    { key: 'cap', categories: ['Cap'] }, { key: 'eyes', categories: ['Sunglasses'] },
    { key: 'top', categories: ['T-shirt', 'Vest'] }, { key: 'bottom', categories: ['Pants'] },
  ];
  const it_ = (id, category, extra = {}) => ({ id, category, cutout: {}, worn: 0, lastWorn: null, ...extra });
  const items = [
    it_('cap', 'Cap'), it_('sg', 'Sunglasses'), it_('tee', 'T-shirt'), it_('vest', 'Vest'),
    it_('p-old', 'Pants', { lastWorn: '2026-01-01' }), it_('p-new', 'Pants', { lastWorn: '2026-12-01' }), it_('p-dirty', 'Pants', { worn: 1 }),
  ];
  const first = () => 0;

  it('dresses for a hot sunny day', () => {
    const o = suggestOutfit(items, slots, { temp: 33, code: 0, isDay: true }, first);
    expect(o).toEqual({ cap: 'cap', eyes: 'sg', top: 'vest', bottom: 'p-old' });
  });
  it('skips sunglasses in the rain but keeps a cap, and never picks worn items', () => {
    const o = suggestOutfit(items, slots, { temp: 18, code: 61, isDay: true }, first);
    expect(o.eyes).toBeNull();
    expect(o.cap).toBe('cap');
    expect(o.top).toBe('tee');
    expect(o.bottom).not.toBe('p-dirty');
  });
  it('ignores items that are not enhanced', () => {
    const o = suggestOutfit([{ id: 'x', category: 'Pants', worn: 0 }], slots, null, first);
    expect(o.bottom).toBeNull();
  });
  it('maps weather codes', () => {
    expect([0, 2, 45, 63, 73, 95].map(weatherKind)).toEqual(['clear', 'cloudy', 'fog', 'rain', 'snow', 'storm']);
  });
});

describe('wearStats', () => {
  it('works out cost per wear and never-worn items', () => {
    const s = wearStats([
      { id: 'a', shop: { price: 1200, currency: 'INR' }, wearCount: 4, createdAt: '2026-01-01' },
      { id: 'b', shop: { price: 500 }, wearCount: 0, createdAt: '2026-01-01' },
      { id: 'c', wearCount: 0, createdAt: '2026-12-05' },
    ], new Date('2026-12-06'));
    expect(s.priced.map((p) => [p.item.id, p.perWear])).toEqual([['a', 300], ['b', 500]]);
    expect(s.neverWorn.map((i) => i.id)).toEqual(['b']); // c is too new to judge
    expect(s.totalWears).toBe(4);
  });
});

import { packingList } from './logic.js';

describe('packingList', () => {
  const w = (category, n, extra = {}) => Array.from({ length: n }, (_, k) => ({ id: `${category}${k}`, category, worn: 0, tier: 'U', ...extra }));
  it('packs a day of tops and socks per day, pants every three days', () => {
    const list = packingList([...w('T-shirt', 6), ...w('Pants', 3), ...w('Socks', 2), ...w('Shoes', 2)], 5, { high: 24, low: 15, rainDays: 0, sunnyDays: 0 });
    const by = Object.fromEntries(list.map((r) => [r.category, r]));
    expect(by['T-shirt'].count).toBe(5);
    expect(by.Pants.count).toBe(2);
    expect(by.Socks).toMatchObject({ count: 6, short: 4 }); // only own 2
    expect(by.Shoes.items).toHaveLength(1);
    expect(by.Sunglasses).toBeUndefined(); // no sun forecast
  });
  it('swaps some tops for vests when hot, and flags clean-but-in-the-wash items', () => {
    const list = packingList([...w('T-shirt', 3), ...w('Vest', 2, { worn: 1 })], 3, { high: 33, low: 25, rainDays: 0, sunnyDays: 3 });
    const vest = list.find((r) => r.category === 'Vest');
    expect(vest).toMatchObject({ count: 1, toWash: 1 });
    expect(list.find((r) => r.category === 'Sunglasses').short).toBe(1);
  });
  it('prefers clean, higher-tier pieces', () => {
    const items = [{ id: 'd', category: 'Pants', worn: 0, tier: 'D' }, { id: 's', category: 'Pants', worn: 0, tier: 'S' }, { id: 'w', category: 'Pants', worn: 1, tier: 'S' }];
    expect(packingList(items, 2)[1].items.map((i) => i.id)).toEqual(['s']);
  });
});
