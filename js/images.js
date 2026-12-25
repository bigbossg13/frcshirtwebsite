const PHOTO_MAX_PX = 1200;
const THUMB_MAX_PX = 480;
// Firestore documents are capped at 1 MiB, so photos must stay well under that.
const PHOTO_MAX_CHARS = 700_000;

function drawJpeg(bitmap, maxPx, quality) {
  const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function compressPhoto(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} isn't a photo this browser can read. Try a JPG or PNG.`);
  }
  let maxPx = PHOTO_MAX_PX;
  let data = drawJpeg(bitmap, maxPx, 0.8);
  while (data.length > PHOTO_MAX_CHARS) {
    maxPx *= 0.8;
    data = drawJpeg(bitmap, maxPx, 0.7);
  }
  bitmap.close();
  return data;
}

export async function makeThumb(photoData) {
  const img = new Image();
  img.src = photoData;
  await img.decode();
  return drawJpeg(img, THUMB_MAX_PX, 0.7);
}
