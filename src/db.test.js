import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db, addItem, markWorn, undoWorn, laundryDone, markClean, donate, deleteItem } from './db.js';

const blob = new Blob(['x'], { type: 'image/jpeg' });
const add = (category = 'Pants') => addItem({ name: '', category, media: blob, mediaType: 'image/jpeg' });

beforeEach(async () => {
  await db.items.clear();
  await db.donations.clear();
});

describe('wardrobe storage', () => {
  it('defaults the name to the category and starts unranked and clean', async () => {
    const it1 = await add('Shoes');
    expect(it1.name).toBe('Shoes');
    expect(it1.tier).toBe('U');
    expect(it1.worn).toBe(0);
  });

  it('marks worn once and undo restores the previous last-worn date', async () => {
    const { id } = await add();
    await markWorn(id);
    const first = await db.items.get(id);
    await markWorn(id); // no duplicate
    expect((await db.items.get(id)).lastWorn).toBe(first.lastWorn);
    await undoWorn(id);
    const after = await db.items.get(id);
    expect(after.worn).toBe(0);
    expect(after.lastWorn).toBeNull();
  });

  it('counts wears, and undo takes the wear back', async () => {
    const { id } = await add();
    await markWorn(id); await markClean([id]); await markWorn(id);
    expect((await db.items.get(id)).wearCount).toBe(2);
    await undoWorn(id);
    expect((await db.items.get(id)).wearCount).toBe(1);
  });

  it('keeps an optional back view and the shop details', async () => {
    const it2 = await addItem({ name: 'Tee', category: 'T-shirt', media: blob, mediaType: 'image/jpeg', mediaBack: blob, mediaBackType: 'image/jpeg', shop: { brand: 'SNITCH', price: 1039, currency: 'INR' } });
    const saved = await db.items.get(it2.id);
    expect(saved.mediaBack).toBeTruthy();
    expect(saved.shop.price).toBe(1039);
  });

  it('laundry done empties the pile; mark clean only touches selected items', async () => {
    const a = await add(); const b = await add(); const c = await add();
    for (const x of [a, b, c]) await markWorn(x.id);
    await markClean([a.id]);
    expect(await db.items.where('worn').equals(1).count()).toBe(2);
    await laundryDone();
    expect(await db.items.where('worn').equals(1).count()).toBe(0);
    await laundryDone(); // empty pile: no error
  });

  it('donating moves the item into history', async () => {
    const { id } = await add();
    await donate(id);
    expect(await db.items.get(id)).toBeUndefined();
    expect((await db.donations.get(id)).name).toBe('Pants');
  });

  it('deleting a worn item removes it from the pile', async () => {
    const { id } = await add();
    await markWorn(id);
    await deleteItem(id);
    expect(await db.items.where('worn').equals(1).count()).toBe(0);
  });
});
