/**
 * Image-editing engine behind the editor's "Edit image" dialog: filters, geometry and annotations.
 * The maths (filters, rectangles, sizing) is pure and unit-tested; the canvas helpers need a browser canvas.
 * Editing is destructive per step (each step produces a new canvas), which keeps rotate/crop/annotate order unambiguous.
 */
export type Rect = { x: number; y: number; width: number; height: number };
export type Filters = {
  /** -100..100 */ brightness: number; /** -100..100 */ contrast: number; /** -100..100 */ saturation: number;
  /** 0..100 */ grayscale: number; /** 0..100 */ sepia: number; invert: boolean;
};
export const NO_FILTERS: Filters = { brightness: 0, contrast: 0, saturation: 0, grayscale: 0, sepia: 0, invert: false };
export const FILTER_PRESETS: Record<string, Filters> = {
  None: NO_FILTERS,
  Grayscale: { ...NO_FILTERS, grayscale: 100 },
  Sepia: { ...NO_FILTERS, sepia: 100 },
  Vintage: { ...NO_FILTERS, sepia: 55, contrast: 12, brightness: -4, saturation: -10 },
  Vivid: { ...NO_FILTERS, saturation: 45, contrast: 15 },
  Invert: { ...NO_FILTERS, invert: true },
};
export const isIdentity = (f: Filters) => !f.brightness && !f.contrast && !f.saturation && !f.grayscale && !f.sepia && !f.invert;
const cl = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/** Apply filters in place to RGBA pixel data. Alpha is never touched. */
export function applyFiltersToPixels(d: Uint8ClampedArray, f: Filters): void {
  if (isIdentity(f)) return;
  const bright = cl(f.brightness, -100, 100) * 2.55;
  const c = cl(f.contrast, -100, 100) * 2.55; const cf = (259 * (c + 255)) / (255 * (259 - c));
  const sat = 1 + cl(f.saturation, -100, 100) / 100; const gs = cl(f.grayscale, 0, 100) / 100; const sp = cl(f.sepia, 0, 100) / 100;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] + bright, g = d[i + 1] + bright, b = d[i + 2] + bright;
    if (c) { r = cf * (r - 128) + 128; g = cf * (g - 128) + 128; b = cf * (b - 128) + 128; }
    if (sat !== 1) { const y = 0.299 * r + 0.587 * g + 0.114 * b; r = y + (r - y) * sat; g = y + (g - y) * sat; b = y + (b - y) * sat; }
    if (gs) { const y = 0.299 * r + 0.587 * g + 0.114 * b; r += (y - r) * gs; g += (y - g) * gs; b += (y - b) * gs; }
    if (sp) {
      const sr = 0.393 * r + 0.769 * g + 0.189 * b, sg = 0.349 * r + 0.686 * g + 0.168 * b, sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r += (sr - r) * sp; g += (sg - g) * sp; b += (sb - b) * sp;
    }
    if (f.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
    d[i] = r; d[i + 1] = g; d[i + 2] = b; // Uint8ClampedArray rounds and clamps
  }
}

/** Rectangle from two drag corners, in any direction. */
export function rectFromPoints(x0: number, y0: number, x1: number, y1: number): Rect {
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}
/** Clamp a rectangle into a w×h image (rounded to whole pixels). Returns null when less than 1px is left. */
export function clampRect(r: Rect, w: number, h: number): Rect | null {
  const x0 = cl(Math.round(r.x), 0, w), y0 = cl(Math.round(r.y), 0, h), x1 = cl(Math.round(r.x + r.width), 0, w), y1 = cl(Math.round(r.y + r.height), 0, h);
  return x1 - x0 < 1 || y1 - y0 < 1 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
/** Force a rectangle to an aspect ratio (width/height), keeping the start corner fixed and staying inside w×h. */
export function constrainRatio(r: Rect, ratio: number, w: number, h: number): Rect {
  if (!(ratio > 0)) return r;
  let width = r.width, height = width / ratio;
  if (height > r.height) { height = r.height; width = height * ratio; }
  return { x: r.x, y: r.y, width: Math.min(width, w - r.x), height: Math.min(height, h - r.y) };
}
/** Largest size that fits maxSide on the long edge (never upscales). */
export function fitSize(w: number, h: number, maxSide: number): { width: number; height: number; scale: number } {
  const scale = Math.min(1, maxSide / Math.max(w, h)); return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}
/** Output encoding for the edited file: keep png/jpeg/webp, anything else (gif, bmp) becomes png. */
export function outputType(mime: string): { type: "image/png" | "image/jpeg" | "image/webp"; ext: "png" | "jpg" | "webp" } {
  return mime === "image/jpeg" ? { type: "image/jpeg", ext: "jpg" } : mime === "image/webp" ? { type: "image/webp", ext: "webp" } : { type: "image/png", ext: "png" };
}

// ---- canvas helpers (browser) ----
export type Canvas2D = HTMLCanvasElement;
export const MAX_EDIT_SIDE = 4096;
export function newCanvas(w: number, h: number): Canvas2D { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
const ctxOf = (c: Canvas2D) => c.getContext("2d") as CanvasRenderingContext2D;
export function cloneCanvas(src: Canvas2D): Canvas2D { const c = newCanvas(src.width, src.height); ctxOf(c).drawImage(src, 0, 0); return c; }
export async function loadCanvas(blob: Blob, maxSide = MAX_EDIT_SIDE): Promise<Canvas2D> {
  if (typeof createImageBitmap !== "function") throw new Error("Image editing needs canvas support");
  const bmp = await createImageBitmap(blob);
  try { const s = fitSize(bmp.width, bmp.height, maxSide); const c = newCanvas(s.width, s.height); ctxOf(c).drawImage(bmp, 0, 0, s.width, s.height); return c; } finally { bmp.close?.(); }
}
export function rotateCanvas(src: Canvas2D, deg: 90 | 180 | 270): Canvas2D {
  const swap = deg !== 180; const c = newCanvas(swap ? src.height : src.width, swap ? src.width : src.height); const x = ctxOf(c);
  x.translate(c.width / 2, c.height / 2); x.rotate((deg * Math.PI) / 180); x.drawImage(src, -src.width / 2, -src.height / 2); return c;
}
export function flipCanvas(src: Canvas2D, horizontal: boolean): Canvas2D {
  const c = newCanvas(src.width, src.height); const x = ctxOf(c);
  if (horizontal) { x.translate(c.width, 0); x.scale(-1, 1); } else { x.translate(0, c.height); x.scale(1, -1); }
  x.drawImage(src, 0, 0); return c;
}
export function cropCanvas(src: Canvas2D, rect: Rect): Canvas2D | null {
  const r = clampRect(rect, src.width, src.height); if (!r) return null;
  const c = newCanvas(r.width, r.height); ctxOf(c).drawImage(src, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height); return c;
}
export function filterCanvas(src: Canvas2D, f: Filters): Canvas2D {
  const c = cloneCanvas(src); if (isIdentity(f)) return c;
  const x = ctxOf(c); const img = x.getImageData(0, 0, c.width, c.height); applyFiltersToPixels(img.data, f); x.putImageData(img, 0, 0); return c;
}
export type Shape = "rect" | "ellipse" | "line" | "arrow";
export function drawStroke(x: CanvasRenderingContext2D, pts: [number, number][], color: string, width: number) {
  if (!pts.length) return; x.save(); x.strokeStyle = color; x.fillStyle = color; x.lineWidth = width; x.lineCap = "round"; x.lineJoin = "round";
  if (pts.length === 1) { x.beginPath(); x.arc(pts[0][0], pts[0][1], width / 2, 0, Math.PI * 2); x.fill(); } else { x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) x.lineTo(p[0], p[1]); x.stroke(); }
  x.restore();
}
export function drawShape(x: CanvasRenderingContext2D, kind: Shape, a: [number, number], b: [number, number], color: string, width: number) {
  x.save(); x.strokeStyle = color; x.lineWidth = width; x.lineJoin = "round"; x.lineCap = "round"; x.beginPath();
  if (kind === "rect") x.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  else if (kind === "ellipse") x.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
  else {
    x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]);
    if (kind === "arrow") { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), head = Math.max(10, width * 4); for (const s of [-1, 1]) { x.moveTo(b[0], b[1]); x.lineTo(b[0] - head * Math.cos(ang + (s * Math.PI) / 7), b[1] - head * Math.sin(ang + (s * Math.PI) / 7)); } }
  }
  x.stroke(); x.restore();
}
/** Draw text with its top-left at (px,py); multi-line input is honoured. A light outline keeps it legible on any photo. */
export function drawText(x: CanvasRenderingContext2D, text: string, px: number, py: number, color: string, size: number) {
  x.save(); x.font = `bold ${size}px Arial, Helvetica, sans-serif`; x.textBaseline = "top"; x.fillStyle = color; x.strokeStyle = color.toLowerCase() === "#ffffff" ? "#000000" : "#ffffff"; x.lineWidth = Math.max(1, size / 14); x.lineJoin = "round";
  text.split("\n").forEach((line, i) => { const y = py + i * size * 1.2; x.strokeText(line, px, y); x.fillText(line, px, y); }); x.restore();
}
export function canvasToBlob(c: Canvas2D, type: string, quality = 0.92): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode the image"))), type, quality));
}
