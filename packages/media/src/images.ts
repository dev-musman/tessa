export type CompressOptions = { maxWidth?: number; maxHeight?: number; quality?: number; minBytes?: number };

const canvasOk = () => typeof createImageBitmap === "function" && (typeof OffscreenCanvas !== "undefined" || typeof document !== "undefined");
async function toBlob(c: HTMLCanvasElement | OffscreenCanvas, type: string, q: number): Promise<Blob> {
  if ("convertToBlob" in c) return c.convertToBlob({ type, quality: q });
  return new Promise((res, rej) => (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), type, q));
}
function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
}

/** Downscale/recompress raster images. Returns the original file when nothing is gained or canvas is unavailable (e.g. GIF is never touched, to keep animation). */
export async function compressImage(file: File, o: CompressOptions = {}): Promise<File> {
  if (!canvasOk() || file.type === "image/gif" || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  const { maxWidth = 2000, maxHeight = 2000, quality = 0.85, minBytes = 200 * 1024 } = o;
  const bmp = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxWidth / bmp.width, maxHeight / bmp.height);
    if (scale === 1 && file.size < minBytes) return file;
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = makeCanvas(w, h); (c.getContext("2d") as CanvasRenderingContext2D).drawImage(bmp, 0, 0, w, h);
    const type = file.type === "image/png" ? "image/png" : file.type;
    const blob = await toBlob(c, type, quality);
    return blob.size < file.size ? new File([blob], file.name, { type: blob.type, lastModified: Date.now() }) : file;
  } finally { bmp.close?.(); }
}

export type ImageTransform = { rotate?: 90 | 180 | 270; crop?: { x: number; y: number; width: number; height: number } };
/** Rotate and/or crop (crop is in source pixels, applied before rotation). */
export async function transformImage(src: Blob, t: ImageTransform, name = "image.png"): Promise<File> {
  if (!canvasOk()) throw new Error("Image editing needs canvas support");
  const bmp = await createImageBitmap(src);
  try {
    const cr = t.crop ?? { x: 0, y: 0, width: bmp.width, height: bmp.height };
    if (cr.width < 1 || cr.height < 1 || cr.x < 0 || cr.y < 0 || cr.x + cr.width > bmp.width + 0.5 || cr.y + cr.height > bmp.height + 0.5) throw new RangeError("Crop rectangle is outside the image");
    const swap = t.rotate === 90 || t.rotate === 270;
    const c = makeCanvas(swap ? cr.height : cr.width, swap ? cr.width : cr.height);
    const ctx = c.getContext("2d") as CanvasRenderingContext2D;
    ctx.translate(c.width / 2, c.height / 2); ctx.rotate(((t.rotate ?? 0) * Math.PI) / 180);
    ctx.drawImage(bmp, cr.x, cr.y, cr.width, cr.height, -cr.width / 2, -cr.height / 2, cr.width, cr.height);
    const type = /^image\/(png|jpeg|webp)$/.test(src.type) ? src.type : "image/png";
    const blob = await toBlob(c, type, 0.92);
    return new File([blob], name.replace(/\.[^.]+$/, "") + (type === "image/png" ? ".png" : type === "image/jpeg" ? ".jpg" : ".webp"), { type });
  } finally { bmp.close?.(); }
}
