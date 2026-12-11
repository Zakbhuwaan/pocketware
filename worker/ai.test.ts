import { describe, expect, it } from 'vitest';
import { costMicroUsd, parseClassification, pickKeyColor, poseFor, priceFor, toBase64 } from './ai';
import { limitsFrom } from './guards';

const CATS = ['T-shirt', 'Pants', 'Socks', 'Shoes', 'Vest', 'Cap', 'Sunglasses'];
const wrap = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });

describe('pricing', () => {
  it('counts image tokens at the image price', () => {
    const usage = { promptTokenCount: 1300, candidatesTokenCount: 1130, thoughtsTokenCount: 100,
      candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }, { modality: 'TEXT', tokenCount: 10 }] };
    // 1300*0.25 + (10+100)*1.5 + 1120*30
    expect(costMicroUsd(priceFor('gemini-3.1-flash-lite-image'), usage)).toBe(34_090);
  });
  it('refuses unpriced models', () => expect(() => priceFor('some-new-model')).toThrow());
});

describe('key colour', () => {
  it.each([['#2E7D32', '#FF00FF'], ['#C2185B', '#00FF00'], ['#1565C0', '#FF00FF']])('%s is shot on %s', (item, key) =>
    expect(pickKeyColor([item]).hex).toBe(key));
  it('defaults to green without colours', () => expect(pickKeyColor([]).hex).toBe('#00FF00'));
});

describe('classification', () => {
  it("maps onto the app's categories and drops bad colours", () => {
    const c = parseClassification(wrap('{"isWearable":true,"category":"t-shirt","name":"Navy tee","colors":["#1A237E","nope"],"pattern":"solid","confidence":0.9}'), CATS);
    expect(c.category).toBe('T-shirt');
    expect(c.colors).toEqual(['#1A237E']);
  });
  it('unknown category becomes Other', () =>
    expect(parseClassification(wrap('{"isWearable":true,"category":"Scarf","name":"x","colors":[],"pattern":"solid","confidence":1}'), CATS).category).toBe('Other'));
  it('same category, same pose', () => expect(poseFor('T-shirt')).toBe(poseFor('t-shirt')));
});

describe('limits', () => {
  it('defaults stay inside the free allowances', () => {
    const l = limitsFrom({});
    expect(l.storageBytes).toBeLessThanOrEqual(1e9);
    expect(l.kvWritesPerDay).toBeLessThanOrEqual(1000);
    expect(l.aiMicroUsdPerMonth).toBe(10e6);
  });
  it('refuses limits above the free allowance or AI ceiling', () => {
    expect(() => limitsFrom({ LIMIT_STORAGE_MB: '5000' })).toThrow();
    expect(() => limitsFrom({ LIMIT_KV_WRITES_DAY: '5000' })).toThrow();
    expect(() => limitsFrom({ LIMIT_AI_USD_MONTH: '50' })).toThrow();
  });
});

it('base64 matches the built-in for large buffers', () => {
  const bytes = new Uint8Array(100_000).map((_, i) => (i * 31) % 256);
  expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
});
