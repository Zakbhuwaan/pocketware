export const CATEGORIES = ['T-shirt', 'Pants', 'Socks', 'Shoes', 'Vest', 'Cap', 'Sunglasses'];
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
