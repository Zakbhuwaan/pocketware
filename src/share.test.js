import { describe, expect, it } from 'vitest';
import { cardRect } from './share.js';
import { layoutOutfit } from './relief.js';

describe('share card layout', () => {
  it('stands the figure on the ground line, centred, cap above shoes', () => {
    const [cap, shoes] = layoutOutfit([{ slot: 'cap', category: 'Cap', width: 1, height: 0.6 }, { slot: 'shoes', category: 'Shoes', width: 1, height: 0.5 }]);
    const c = cardRect(cap, 1, 0.6), s = cardRect(shoes, 1, 0.5);
    expect(s.y + s.h).toBeCloseTo(1060, 0); // shoes touch the ground
    expect(s.x + s.w / 2).toBeCloseTo(540, 5);
    expect(c.y).toBeLessThan(s.y);
    expect(c.y).toBeGreaterThan(200); // clear of the title
  });
});
