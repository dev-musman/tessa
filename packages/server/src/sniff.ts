import { unzipSync } from "fflate";

export type SniffedKind = { mime: string; ext: string; inlineSafe: boolean };
const startsWith = (b: Uint8Array, sig: number[], off = 0) => sig.every((v, i) => b[off + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

/**
 * Identify a file from its CONTENT. The client-supplied MIME type and file name are never trusted.
 * Returns null for anything not on the allow-list (HTML, SVG, scripts, executables, unknown binaries).
 */
export function sniff(b: Uint8Array, fileName = ""): SniffedKind | null {
  if (b.length < 4) return null;
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png", inlineSafe: true };
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg", inlineSafe: true };
  if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a") return { mime: "image/gif", ext: "gif", inlineSafe: true };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp", inlineSafe: true };
  if (ascii(b, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf", inlineSafe: false };
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) {
    const names: string[] = [];
    try { unzipSync(b, { filter: (f) => { names.push(f.name); return false; } }); } catch { return null; }
    if (names.includes("[Content_Types].xml")) {
      if (names.some((n) => n.startsWith("word/"))) return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx", inlineSafe: false };
      if (names.some((n) => n.startsWith("xl/"))) return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx", inlineSafe: false };
      if (names.some((n) => n.startsWith("ppt/"))) return { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: "pptx", inlineSafe: false };
    }
    return { mime: "application/zip", ext: "zip", inlineSafe: false };
  }
  // text: no NUL bytes in the first 8 KB, decodes as UTF-8, and does not look like markup/script
  const head = b.subarray(0, 8192);
  if (head.includes(0)) return null;
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(head); } catch { return null; }
  if (/^\s*(<\?xml|<!doctype|<\s*(html|svg|script|iframe|object|embed|body|head|meta|link)\b)|^#!|<\s*script\b|javascript:/i.test(text.slice(0, 4096))) return null;
  return /\.csv$/i.test(fileName) ? { mime: "text/csv", ext: "csv", inlineSafe: false } : { mime: "text/plain", ext: "txt", inlineSafe: false };
}
export const DEFAULT_ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "application/zip", "text/plain", "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]);
