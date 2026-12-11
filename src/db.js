import Dexie from 'dexie';
import { UNRANKED, DEFAULT_THRESHOLD } from './logic.js';

export const db = new Dexie('pocketware');

db.version(1).stores({
  items: 'id, category, worn, tier, createdAt',
  donations: 'id, donatedAt',
  settings: 'key',
});

const now = () => new Date().toISOString();
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export async function addItem({ name, category, media, mediaType, cutout = null, analysis = null, mediaBack = null, mediaBackType = null, cutoutBack = null, shop = null }) {
  const item = {
    id: newId(),
    name: name.trim() || category,
    category,
    media,
    mediaType,
    cutout, // transparent PNG of the enhanced item (null until enhanced)
    analysis, // { colors, pattern, confidence, suggestedName, model category }
    mediaBack, mediaBackType, // optional back photo (never more than front + back)
    cutoutBack, // cut-out of the back, for the 360° view
    shop, // { url, name, brand, price, currency, material } when imported from a store link
    wearCount: 0,
    worn: 0, // Dexie can't index booleans, so 0/1
    lastWorn: null,
    prevLastWorn: null,
    tier: UNRANKED,
    createdAt: now(),
  };
  await db.items.add(item);
  return item;
}

export const updateItem = (id, changes) => db.items.update(id, changes);
export const deleteItem = (id) => db.items.delete(id);

export async function markWorn(id) {
  const item = await db.items.get(id);
  if (!item || item.worn) return; // no duplicate laundry entry
  await db.items.update(id, { worn: 1, prevLastWorn: item.lastWorn, lastWorn: now(), wearCount: (item.wearCount ?? (item.lastWorn ? 1 : 0)) + 1 });
}

export async function undoWorn(id) {
  const item = await db.items.get(id);
  if (!item || !item.worn) return;
  await db.items.update(id, { worn: 0, lastWorn: item.prevLastWorn, prevLastWorn: null, wearCount: Math.max(0, (item.wearCount ?? 1) - 1) });
}

/** Washed items stay "last worn" on their date but return to available. */
export async function markClean(ids) {
  await db.transaction('rw', db.items, async () => {
    for (const id of ids) await db.items.update(id, { worn: 0, prevLastWorn: null });
  });
}

export async function laundryDone() {
  const ids = await db.items.where('worn').equals(1).primaryKeys();
  await markClean(ids);
}

export async function donate(id) {
  await db.transaction('rw', db.items, db.donations, async () => {
    const item = await db.items.get(id);
    if (!item) return;
    await db.donations.add({ id: item.id, name: item.name, category: item.category, media: item.media, mediaType: item.mediaType, donatedAt: now() });
    await db.items.delete(id);
  });
}

export async function getThreshold() {
  const row = await db.settings.get('threshold');
  return row?.value ?? DEFAULT_THRESHOLD;
}

export const setThreshold = (value) => db.settings.put({ key: 'threshold', value });
