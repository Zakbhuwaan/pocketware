// Photo test on iOS 26: no WebP encoding, ~380 KB at 1600px. Target ~150-250 KB.
const MAX_EDGE = 1280;
const QUALITY = 0.72;

/** Shrinks a photo to a JPEG Blob. Videos and GIFs pass through unchanged. */
export async function prepareMedia(file) {
  if (file.type.startsWith('video/') || file.type === 'image/gif') {
    return { media: file, mediaType: file.type };
  }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (blob) return { media: blob, mediaType: 'image/jpeg' };
  } catch {
    // Fall through: store the original if the browser can't decode it (e.g. HEIC on desktop).
  }
  return { media: file, mediaType: file.type || 'image/jpeg' };
}
