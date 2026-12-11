export const CATEGORIES = ['T-shirt', 'Pants', 'Socks', 'Shoes', 'Vest', 'Cap', 'Sunglasses'];
/** How each category is presented once enhanced: every item of a category moves the same way. */
export const SHOWCASE = {
  'T-shirt': 'sway', Vest: 'sway', Pants: 'swing', Socks: 'hop', Shoes: 'turn', Cap: 'tilt', Sunglasses: 'glint',
};
export const showcaseFor = (category) => SHOWCASE[category] ?? 'float';

export const TIERS = ['S', 'A', 'B', 'C', 'D'];
export const UNRANKED = 'U';
export const DEFAULT_THRESHOLD = 60;

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'image/gif'];
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
export const MAX_IMAGE_MB = 25;
export const MAX_VIDEO_MB = 30;

/** Returns an error message, or null when the file is acceptable (FR-002). */
export function validateUpload(file) {
  if (!file) return 'Choose a photo or short video.';
  const mb = file.size / (1024 * 1024);
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  if (isImage) {
    if (file.type && !IMAGE_TYPES.includes(file.type)) return `Unsupported image type (${file.type}). Use JPEG, PNG, HEIC or WebP.`;
    if (mb > MAX_IMAGE_MB) return `That photo is ${mb.toFixed(0)} MB. The limit is ${MAX_IMAGE_MB} MB.`;
    return null;
  }
  if (isVideo) {
    if (!VIDEO_TYPES.includes(file.type)) return `Unsupported video type (${file.type}). Use MP4 or MOV.`;
    if (mb > MAX_VIDEO_MB) return `That video is ${mb.toFixed(0)} MB. The limit is ${MAX_VIDEO_MB} MB.`;
    return null;
  }
  return 'Only photos and short videos are supported.';
}

/**
 * Laundry state for the gauge (FR-008, FR-009) and the low-stock warning (SC-004).
 * Items are "worn" when they sit in the laundry pile.
 */
export function laundryStatus(items, threshold = DEFAULT_THRESHOLD) {
  const total = items.length;
  const worn = items.filter((i) => i.worn).length;
  const pct = total === 0 ? 0 : Math.round((worn / total) * 100);

  const perCategory = CATEGORIES.map((category) => {
    const inCat = items.filter((i) => i.category === category);
    const available = inCat.filter((i) => !i.worn).length;
    return { category, total: inCat.length, available, worn: inCat.length - available };
  });

  // Warn before a category runs out: one or zero clean left while some are in the wash.
  const lowStock = perCategory.filter((c) => c.total > 0 && c.worn > 0 && c.available <= 1);

  return {
    total,
    worn,
    pct,
    overThreshold: total > 0 && pct >= threshold,
    lowStock,
    timeForLaundry: total > 0 && (pct >= threshold || lowStock.length > 0),
    perCategory,
  };
}

/** Per-category counts, tier breakdown and buy hints (FR-013). */
export function shoppingInsights(items) {
  return CATEGORIES.map((category) => {
    const inCat = items.filter((i) => i.category === category);
    const tiers = Object.fromEntries([...TIERS, UNRANKED].map((t) => [t, 0]));
    inCat.forEach((i) => { tiers[i.tier || UNRANKED] += 1; });
    const top = tiers.S + tiers.A;
    const hints = [];
    if (inCat.length === 0) hints.push('None owned');
    else if (inCat.length < 3) hints.push('Thin');
    if (inCat.length > 0 && top === 0 && tiers[UNRANKED] < inCat.length) hints.push('No S/A pieces');
    return { category, count: inCat.length, tiers, hints };
  });
}

export function donationCandidates(items) {
  return items.filter((i) => i.tier === 'D');
}

// ---------- Today: a suggested outfit ----------

/** WMO weather codes (Open-Meteo) -> what matters for clothes. */
export function weatherKind(code) {
  if (code == null) return null;
  if (code <= 1) return 'clear';
  if (code <= 3) return 'cloudy';
  if (code <= 48) return 'fog';
  if (code >= 95) return 'storm';
  if (code >= 71 && code <= 77) return 'snow';
  return 'rain';
}

/**
 * One clean piece per slot, favouring what hasn't been worn for a while, shaped by the weather when known:
 * sunglasses only when it's bright, a cap for sun or rain, a vest when it's hot.
 * `slots`: [{ key, categories }]; `weather`: { temp, code, isDay } | null; `random`: () => [0, 1).
 */
export function suggestOutfit(items, slots, weather, random = Math.random) {
  const kind = weatherKind(weather?.code);
  const hot = weather ? weather.temp >= 28 : false;
  const bright = kind === 'clear' && weather?.isDay !== false;
  const wants = {
    eyes: weather ? bright : random() < 0.5,
    cap: weather ? bright && weather.temp >= 22 || kind === 'rain' : random() < 0.5,
  };
  const out = {};
  for (const sl of slots) {
    if (sl.key in wants && !wants[sl.key]) { out[sl.key] = null; continue; }
    let pool = items.filter((i) => !i.worn && i.cutout && sl.categories.includes(i.category));
    if (sl.key === 'top' && weather) {
      const pref = pool.filter((i) => (hot ? i.category === 'Vest' : i.category !== 'Vest'));
      if (pref.length) pool = pref;
    }
    // Least recently worn first; pick among the three freshest-to-wear for variety.
    pool.sort((a, b) => (a.lastWorn ?? '').localeCompare(b.lastWorn ?? ''));
    const few = pool.slice(0, 3);
    out[sl.key] = few.length ? few[Math.floor(random() * few.length)].id : null;
  }
  return out;
}

// ---------- Insights ----------

export const wearsOf = (item) => item.wearCount ?? (item.lastWorn ? 1 : 0);

/** Cost per wear for priced items (cheapest per wear first), the most worn, and what's never worn. */
export function wearStats(items, now = new Date()) {
  const month = 30 * 24 * 3600 * 1000;
  const priced = items.filter((i) => i.shop?.price > 0).map((i) => ({
    item: i, wears: wearsOf(i), perWear: i.shop.price / Math.max(1, wearsOf(i)), currency: i.shop.currency || 'INR',
  })).sort((a, b) => a.perWear - b.perWear);
  const mostWorn = [...items].filter((i) => wearsOf(i) > 0).sort((a, b) => wearsOf(b) - wearsOf(a)).slice(0, 5);
  const neverWorn = items.filter((i) => wearsOf(i) === 0 && now - new Date(i.createdAt) > month);
  const totalWears = items.reduce((n, i) => n + wearsOf(i), 0);
  return { priced, mostWorn, neverWorn, totalWears };
}

export function formatMoney(amount, currency = 'INR') {
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: amount < 100 ? 1 : 0 }).format(amount); }
  catch { return `${currency} ${Math.round(amount)}`; }
}

// ---------- Packing list ----------

const TIER_RANK = { S: 0, A: 1, B: 2, C: 3, D: 4, U: 2.5 };

/**
 * What to pack for `days` days, from the wardrobe, shaped by the trip's forecast when known
 * ({ high, low, rainDays, sunnyDays } over the trip). Picks clean, best-tiered pieces first and says
 * where you're short (so you know to do laundry before leaving).
 */
export function packingList(items, days, forecast = null) {
  const d = Math.max(1, Math.min(30, Math.round(days)));
  const hot = forecast ? forecast.high >= 28 : false;
  const sunny = forecast ? forecast.sunnyDays > 0 : true;
  const rainy = forecast ? forecast.rainDays > 0 : false;
  const tops = Math.min(d, 14), vests = hot ? Math.ceil(tops / 3) : 0;
  const need = [
    ['T-shirt', tops - vests, 'One per day'],
    ['Vest', vests, 'For the hot days'],
    ['Pants', Math.max(1, Math.ceil(d / 3)), 'One for every three days'],
    ['Socks', Math.min(d, 14) + (d > 3 ? 1 : 0), d > 3 ? 'One a day, plus a spare' : 'One a day'],
    ['Shoes', 1, 'The pair you travel in'],
    ['Cap', sunny || rainy ? 1 : 0, rainy ? 'For the rain' : 'For the sun'],
    ['Sunglasses', sunny ? 1 : 0, 'Sunny days ahead'],
  ].filter(([, n]) => n > 0);
  return need.map(([category, count, why]) => {
    const mine = items.filter((i) => i.category === category);
    const pick = [...mine].sort((a, b) => (a.worn - b.worn) || (TIER_RANK[a.tier ?? 'U'] - TIER_RANK[b.tier ?? 'U'])).slice(0, count);
    const clean = mine.filter((i) => !i.worn).length;
    return { category, count, why, items: pick, short: Math.max(0, count - mine.length), toWash: Math.max(0, Math.min(count, mine.length) - clean) };
  });
}
