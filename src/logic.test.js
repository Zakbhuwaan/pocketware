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
