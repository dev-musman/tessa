import PostalMime from "postal-mime";
import { EmailError } from "./serialize";

export type EmlImport = { subject: string; from: string; to: string[]; date: string | null; html: string; text: string; /** cid -> data: URL for displaying inline images in the editor (the stored HTML keeps cid: references). */ cidMap: Record<string, string>; attachments: { filename: string; mimeType: string; size: number }[]; warnings: string[] };
const MAX_INLINE = 5 * 1024 * 1024;
const toB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

/** Parse an .eml (RFC 822) message. Nothing is rendered or fetched; HTML must still pass through the sanitiser (HtmlEditor / FidelityDocument) before display. */
export async function importEml(raw: string | ArrayBuffer | Uint8Array, opts: { maxBytes?: number } = {}): Promise<EmlImport> {
  const size = typeof raw === "string" ? raw.length : raw.byteLength; if (size > (opts.maxBytes ?? 25 * 1024 * 1024)) throw new EmailError("LIMIT_EXCEEDED", "EML file too large");
  // postal-mime type-checks with instanceof; hand it a plain ArrayBuffer so it also works across realms (e.g. jsdom)
  const buf: ArrayBuffer = typeof raw === "string" ? (new TextEncoder().encode(raw).buffer as ArrayBuffer) : raw instanceof Uint8Array ? (raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer) : raw;
  let m; try { m = await PostalMime.parse(buf); } catch (e) { throw new EmailError("EML_INVALID", "Could not parse EML", e); }
  const warnings: string[] = []; const cidMap: Record<string, string> = {}; const attachments: EmlImport["attachments"] = [];
  for (const a of m.attachments ?? []) {
    const bytes = typeof a.content === "string" ? new TextEncoder().encode(a.content) : new Uint8Array(a.content as ArrayBuffer);
    if (a.contentId && /^image\/(png|jpe?g|gif|webp)$/i.test(a.mimeType)) { if (bytes.length > MAX_INLINE) { warnings.push(`Inline image ${a.contentId} exceeds ${MAX_INLINE} bytes and was not loaded`); continue; } cidMap[a.contentId.replace(/^<|>$/g, "")] = `data:${a.mimeType.toLowerCase()};base64,${toB64(bytes)}`; }
    else attachments.push({ filename: a.filename ?? "attachment", mimeType: a.mimeType, size: bytes.length });
  }
  if (!m.html && m.text) warnings.push("Message has no HTML part; plain text converted to paragraphs");
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  const html = m.html ?? `<p>${esc(m.text ?? "").split(/\n{2,}/).join("</p><p>").replace(/\n/g, "<br>")}</p>`;
  return { subject: m.subject ?? "", from: m.from?.address ?? "", to: (m.to ?? []).map((t) => t.address ?? "").filter(Boolean), date: m.date ?? null, html, text: m.text ?? "", cidMap, attachments, warnings };
}
