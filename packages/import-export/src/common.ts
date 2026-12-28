import { toPx } from "@dev-usma-07/clipboard";
import { normalizeColor } from "@dev-usma-07/sanitization";

export type IssueSeverity = "info" | "warning";
export type ConversionIssue = { code: string; severity: IssueSeverity; message: string; count: number };
export type ConversionReport = { format: string; direction: "import" | "export"; issues: ConversionIssue[]; stats: Record<string, number> };

/** Collects "what was not carried over" so nothing is dropped silently. */
export class ReportBuilder {
  private issues = new Map<string, ConversionIssue>();
  stats: Record<string, number> = {};
  constructor(private format: string, private direction: "import" | "export") {}
  add(code: string, message: string, severity: IssueSeverity = "warning") {
    const e = this.issues.get(code);
    if (e) e.count++; else this.issues.set(code, { code, severity, message, count: 1 });
  }
  count(k: string, n = 1) { this.stats[k] = (this.stats[k] ?? 0) + n; }
  build(): ConversionReport { return { format: this.format, direction: this.direction, issues: [...this.issues.values()], stats: this.stats }; }
}

export class ConversionError extends Error {
  constructor(public code: "FILE_TOO_LARGE" | "INVALID_FILE" | "LIMIT_EXCEEDED" | "UNSUPPORTED", message: string, public cause?: unknown) { super(message); this.name = "ConversionError"; }
}

export const LIMITS = { maxInputBytes: 50 * 1024 * 1024, maxUncompressedBytes: 200 * 1024 * 1024, maxZipEntries: 5000, maxCells: 250_000, maxSheets: 50, maxXmlDepth: 200 };

export const EMU_PER_PX = 9525;
export const px = (v: unknown): number | null => (typeof v === "string" || typeof v === "number" ? toPx(String(v)) : null);

/** "#rrggbb" or null. Accepts any CSS colour the editor stores; returns null for transparent/unknown. */
export function hex6(c: unknown): string | null {
  if (typeof c !== "string" || !c) return null;
  const n = normalizeColor(c);
  const m = n.match(/^#([0-9a-f]{6})$/);
  if (m) return m[1].toUpperCase();
  const named: Record<string, string> = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080", orange: "FFA500", purple: "800080" };
  return named[n] ?? null;
}

export type BorderSpec = { width: number; style: string; color: string | null } | "none" | null;
/** "1px solid #ff0000" -> parsed pieces (width in px). */
export function parseBorder(v: string | null | undefined): BorderSpec {
  if (!v) return null;
  if (/^none$/i.test(v.trim())) return "none";
  const style = (v.match(/\b(solid|dashed|dotted|double|groove|ridge|inset|outset)\b/i)?.[1] ?? "solid").toLowerCase();
  const wTok = v.match(/(-?[\d.]+(?:px|pt|in|cm|mm)?)/i)?.[1];
  const width = wTok ? (toPx(wTok) ?? 1) : /thick/i.test(v) ? 3 : /thin/i.test(v) ? 1 : 1;
  const colTok = v.match(/(#[0-9a-f]{3,6}|rgba?\([^)]*\)|\b[a-z]+\b)(?!.*(#|rgb))/i);
  const color = hex6(v.match(/#[0-9a-f]{3,6}|rgba?\([^)]*\)/i)?.[0] ?? (colTok && !/^(solid|dashed|dotted|double|groove|ridge|inset|outset|thin|medium|thick)$/i.test(colTok[1]) ? colTok[1] : ""));
  return { width, style, color };
}

export function dataUrlToBytes(url: string): { bytes: Uint8Array; mime: string } | null {
  const m = url.match(/^data:(image\/(?:png|jpe?g|gif|webp|bmp));base64,([a-z0-9+/=\s]+)$/i);
  if (!m) return null;
  const bin = atob(m[2].replace(/\s/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { bytes: out, mime: m[1].toLowerCase().replace("jpg", "jpeg") };
}
export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let s = ""; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return `data:${mime};base64,${btoa(s)}`;
}
/** Pixel size from PNG/JPEG/GIF headers; null when unknown. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { width: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], height: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23] };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49) return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
  }
  return null;
}
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
