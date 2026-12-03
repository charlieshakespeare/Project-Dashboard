// Image handling for PSRs. Uploads are downscaled once (phone photos are often
// 4000px+/5MB) and stored uncropped in the `report-images` bucket; each layout
// slot crops to its own aspect only at render/export time, so switching a photo
// grid from 2-up to full-width never needs a re-upload.

/** Slot sizes in CSS px at 96dpi — 1px = 9525 EMU, matching the WDRC PSR .docx
 *  extents (cover 7553933×6557750, 2-up photo 2882569×3401060, single 6642100×4981575). */
export const SLOTS = {
  cover: { w: 794, h: 688, crop: true },
  photo2: { w: 303, h: 357, crop: true },
  photo1: { w: 697, h: 523, crop: true },
  siteMap: { w: 697, h: 620, crop: false }, // fit inside, keep the plan's own aspect
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't read that image."));
    img.src = src;
  });
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** Downscale an uploaded File to at most `maxDim` px on its long edge, as JPEG. */
export async function compressImageFile(file, maxDim = 2000, quality = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { blob: await canvasToBlob(canvas, quality), width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Output size for an image of (iw, ih) placed in a slot. */
export function slotSize(slot, iw, ih) {
  if (slot.crop) return { w: slot.w, h: slot.h };
  const s = Math.min(slot.w / iw, slot.h / ih);
  return { w: Math.round(iw * s), h: Math.round(ih * s) };
}

/** Render a Blob into a slot (centre-crop or fit) at `density`× resolution.
 *  Returns { dataUrl, bytes, w, h } where w/h are the slot's CSS px size. */
export async function renderToSlot(blob, slot, density = 2.5, quality = 0.88) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const { w, h } = slotSize(slot, iw, ih);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * density);
    canvas.height = Math.round(h * density);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (slot.crop) {
      const target = w / h;
      let sw = iw;
      let sh = iw / target;
      if (sh > ih) { sh = ih; sw = ih * target; }
      ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const bin = atob(dataUrl.split(",")[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { dataUrl, bytes, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Fetch a same-origin asset (header/footer stationery) as bytes + data URL. */
export async function loadAsset(url) {
  const res = await fetch(url);
  const blob = await res.blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const dataUrl = await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(blob);
  });
  return { bytes, dataUrl };
}
