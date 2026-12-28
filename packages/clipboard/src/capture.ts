import type { ClipboardPayload } from "./types";

/** Capture every representation the browser exposes from a paste/drop DataTransfer. */
export function capturePayload(dt: DataTransfer | null): ClipboardPayload {
  const p: ClipboardPayload = { html: null, text: null, rtf: null, files: [], types: [] };
  if (!dt) return p;
  p.types = Array.from(dt.types ?? []);
  const get = (t: string) => { try { return dt.getData(t) || null; } catch { return null; } };
  p.html = get("text/html"); p.text = get("text/plain"); p.rtf = get("text/rtf");
  for (const f of Array.from(dt.files ?? [])) p.files.push({ name: f.name, type: f.type, size: f.size, file: f });
  return p;
}
