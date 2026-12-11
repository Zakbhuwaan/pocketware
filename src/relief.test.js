import { describe, expect, it } from 'vitest';
import { MAX_PITCH, MAX_YAW, SLOTS, buildRelief, gridSize, layoutOutfit, motion, multiply, transform } from './relief.js';

// A disc in the middle of a 40x40 grid.
const W = 40, H = 40;
const disc = new Uint8Array(W * H).map((_, i) => (Math.hypot((i % W) - 19.5, Math.floor(i / W) - 19.5) < 14 ? 255 : 0));

describe('relief', () => {
  const m = buildRelief(disc, W, H);
  const z = (x, y) => m.positions[(y * W + x) * 3 + 2];

  it('is thickest in the middle and flat outside', () => {
    expect(z(20, 20)).toBeGreaterThan(z(28, 20));
    expect(z(28, 20)).toBeGreaterThan(z(32, 20));
    expect(z(1, 1)).toBe(0);
    expect(m.depth).toBeGreaterThan(0.1);
    expect(m.depth).toBeLessThan(0.5);
  });

  it('spans one unit on the longer side, centred', () => {
    expect(m.width).toBeCloseTo(1);
    expect(m.positions[0]).toBeCloseTo(-0.5);
    expect(m.positions[1]).toBeCloseTo(0.5);
  });

  it('only builds triangles over the item, with unit normals facing the viewer', () => {
    expect(m.indices.length % 3).toBe(0);
    expect(m.indices.length / 6).toBeLessThan((W - 1) * (H - 1) * 0.6);
    for (const i of m.indices) {
      const [nx, ny, nz] = m.normals.subarray(i * 3, i * 3 + 3);
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
      expect(nz).toBeGreaterThan(0);
    }
  });

  it('gives nothing for an empty cut-out', () => expect(buildRelief(new Uint8Array(16), 4, 4)).toBeNull());

  it('keeps grids small enough for 16-bit indices', () => {
    const [gw, gh] = gridSize(896, 1200);
    expect(gw * gh).toBeLessThan(65536);
    expect(gh).toBe(112);
  });
});

describe('motion', () => {
  it('never turns far enough to show the unseen sides', () => {
    for (const kind of ['sway', 'swing', 'hop', 'turn', 'tilt', 'glint', 'outfit', 'other'])
      for (let ms = 0; ms < 20000; ms += 37) {
        const p = motion(kind, ms);
        expect(Math.abs(p.yaw)).toBeLessThanOrEqual(MAX_YAW);
        expect(Math.abs(p.pitch)).toBeLessThanOrEqual(MAX_PITCH);
      }
  });
});

describe('outfit layout', () => {
  const placed = layoutOutfit([
    { slot: 'cap', category: 'Cap', width: 1, height: 0.8 },
    { slot: 'top', category: 'T-shirt', width: 1, height: 1 },
    { slot: 'bottom', category: 'Pants', width: 0.5, height: 1 },
    { slot: 'shoes', category: 'Shoes', width: 1, height: 0.6 },
  ]);
  const [cap, top, pants, shoes] = placed;

  it('stacks pieces head to toe', () => {
    expect(cap.offset[1]).toBeGreaterThan(top.offset[1]);
    expect(top.offset[1]).toBeGreaterThan(pants.offset[1]);
    expect(pants.offset[1]).toBeGreaterThan(shoes.offset[1]);
    expect(shoes.offset[1] - (0.6 * shoes.scale) / 2).toBeCloseTo(0); // shoes stand on the floor
  });

  it('sizes pieces to the slot, and the top sits in front of the pants', () => {
    expect(top.scale).toBeCloseTo(SLOTS.find((s) => s.key === 'top').width);
    expect(pants.scale).toBeCloseTo(1.0);
    expect(top.offset[2]).toBeGreaterThan(pants.offset[2]);
  });

  it('vests are narrower than t-shirts', () => {
    const [vest] = layoutOutfit([{ slot: 'top', category: 'Vest', width: 1, height: 1 }]);
    expect(vest.scale).toBeLessThan(top.scale);
  });
});

it('rotation keeps lengths and translation lands in the last column', () => {
  const m = transform({ yaw: 30, pitch: 10, roll: 5 }, [1, 2, 3]);
  const v = multiply(m, new Float32Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  expect(Math.hypot(v[0], v[1], v[2])).toBeCloseTo(1);
  expect([...m.slice(12, 15)]).toEqual([1, 2, 3]);
});
