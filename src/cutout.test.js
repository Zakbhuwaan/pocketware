import { describe, expect, it } from 'vitest';
import { despill, estimateBackground, hexToRgb, keyOut, panelRects } from './cutout.js';

// 4x4 image: green border, a 2x2 navy item in the middle, one half-mixed edge pixel.
function sample() {
  const w = 4, h = 4, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([0, 250, 5, 255], i * 4);
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2]]) data.set([20, 30, 120, 255], (y * w + x) * 4);
  return { w, h, data };
}

describe('cutout', () => {
  it('parses hex colours', () => expect(hexToRgb('#00FF00')).toEqual([0, 255, 0]));

  it('keys on the real background when the model drifted from the requested colour', () => {
    const { w, h, data } = sample();
    expect(estimateBackground(data, w, h, [0, 255, 0])).toEqual([0, 250, 5]);
  });

  it('falls back to the requested key when the border is not near it', () => {
    const { w, h, data } = sample();
    expect(estimateBackground(data, w, h, [255, 0, 255])).toEqual([255, 0, 255]);
  });

  it('makes the background transparent, keeps the item, and returns its box', () => {
    const { w, h, data } = sample();
    const box = keyOut(data, w, h, [0, 250, 5]);
    expect(data[3]).toBe(0);                       // corner: background
    expect(data[(1 * w + 1) * 4 + 3]).toBe(255);   // item stays opaque
    expect(box).toEqual({ x: 1, y: 1, w: 2, h: 2 });
  });

  it('un-mixes edge pixels so no green fringe is left', () => {
    const data = new Uint8ClampedArray([10, 128, 62, 255]); // halfway between navy and green
    keyOut(data, 1, 1, [0, 250, 5], { inner: 50, outer: 250 });
    expect(data[3]).toBeGreaterThan(0);
    expect(data[3]).toBeLessThan(255);
    expect(data[1]).toBeLessThan(128); // green pulled back out
  });

  it('returns null when nothing but background is left', () => {
    const data = new Uint8ClampedArray([0, 255, 0, 255]);
    expect(keyOut(data, 1, 1, [0, 255, 0])).toBeNull();
  });
});

describe('despill', () => {
  // 5x1: transparent | magenta-tinged navy edge | navy | navy | genuinely purple far from the edge? (no: next to edge)
  const px = (r, g, b, a) => [r, g, b, a];
  it('takes magenta off edge pixels and leaves the interior alone', () => {
    const w = 7, data = new Uint8ClampedArray([
      ...px(255, 0, 255, 0), ...px(90, 30, 120, 255), ...px(26, 35, 126, 255), ...px(26, 35, 126, 255),
      ...px(26, 35, 126, 255), ...px(150, 40, 160, 255), ...px(140, 40, 150, 255)]);
    despill(data, w, 1, [255, 0, 255]);
    expect([data[4], data[5], data[6]]).toEqual([30, 30, 60]); // spill 60 removed from r and b
    expect([data[24], data[25], data[26]]).toEqual([140, 40, 150]); // purple, 6 px from the edge: kept
  });
  it('green key: green rim is pulled down to the other channels', () => {
    const data = new Uint8ClampedArray([0, 255, 0, 0, 200, 230, 180, 255]);
    despill(data, 2, 1, [0, 255, 0]);
    expect(data[5]).toBe(200);
  });
});

describe('front/back panels', () => {
  it('uses the whole image for a single view', () => expect(panelRects(800, 1000)).toEqual([{ x: 0, y: 0, w: 800, h: 1000 }]));
  it('splits a two-view image down the middle, leaving the seam out', () => {
    const [f, b] = panelRects(1264, 848, 'front-back');
    expect(f).toEqual({ x: 0, y: 0, w: 619, h: 848 });
    expect(b).toEqual({ x: 645, y: 0, w: 619, h: 848 });
  });
});
