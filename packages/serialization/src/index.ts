import { DOMSerializer, type Node as PMNode, type Schema } from "prosemirror-model";
import { SCHEMA_VERSION } from "@dev-usma-07/schema";
import { isSafeUrl } from "@dev-usma-07/sanitization";

export type PortableHtmlOptions = { document?: Document; fullDocument?: boolean; title?: string; mentions?: "span" | "link" | "text" };

/** Serialise to self-contained HTML: all essential formatting is inline (no dependency on editor CSS). */
export function toPortableHtml(doc: PMNode, opts: PortableHtmlOptions = {}): string {
  const document = opts.document ?? globalThis.document;
  const ser = DOMSerializer.fromSchema(doc.type.schema as Schema);
  const frag = ser.serializeFragment(doc.content, { document });
  const host = document.createElement("div");
  host.appendChild(frag);
  applyColumnWidths(host);
  exportMentions(host, opts.mentions ?? "span", document);
  const html = host.innerHTML;
  if (!opts.fullDocument) return html;
  const t = (opts.title ?? "").replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${t}</title></head><body>${html}</body></html>`;
}

/** data-colwidth (px per spanned column) -> explicit width style so other apps honour it. */
function applyColumnWidths(root: HTMLElement) {
  root.querySelectorAll("td[data-colwidth],th[data-colwidth]").forEach((cell) => {
    const w = cell.getAttribute("data-colwidth")!.split(",").map(Number);
    if (w.every((n) => n > 0)) {
      const total = w.reduce((a, b) => a + b, 0);
      const st = cell.getAttribute("style") ?? "";
      cell.setAttribute("style", (st && !st.endsWith(";") ? st + ";" : st) + `width:${total}px`);
    }
  });
}

/** Mentions -> portable form. "link" only when the host supplied a (sanitised) URL; "text" for plain-text-only targets. */
function exportMentions(root: HTMLElement, mode: "span" | "link" | "text", document: Document) {
  if (mode === "span") return;
  root.querySelectorAll("[data-mention-id]").forEach((el) => {
    const url = el.getAttribute("data-mention-url");
    if (mode === "link" && url && isSafeUrl(url, "link")) {
      const a = document.createElement("a");
      a.setAttribute("href", url);
      for (const at of ["data-mention-id", "data-mention-type", "style"]) if (el.hasAttribute(at)) a.setAttribute(at, el.getAttribute(at)!);
      a.setAttribute("style", (el.getAttribute("style") ?? "") + ";text-decoration:none");
      a.textContent = el.textContent; el.replaceWith(a);
    } else if (mode === "text") el.replaceWith(document.createTextNode(el.textContent ?? ""));
    else { el.removeAttribute("data-mention-url"); }
  });
}

export type MentionRef = { id: string; entityType: string; label: string; url: string | null; trigger: string; status: string; metadata: unknown; count: number };
/** Unique mentions by (type,id). */
export function collectMentions(doc: PMNode): MentionRef[] {
  const m = new Map<string, MentionRef>();
  doc.descendants((n) => { if (n.type.name === "mention") { const k = n.attrs.entityType + "\u0000" + n.attrs.id; const e = m.get(k); if (e) e.count++; else m.set(k, { id: n.attrs.id, entityType: n.attrs.entityType, label: n.attrs.label, url: n.attrs.url, trigger: n.attrs.trigger, status: n.attrs.status, metadata: n.attrs.metadata, count: 1 }); } });
  return [...m.values()];
}
export type AssetRef = { assetId: string | null; kind: "image" | "attachment"; url: string | null; name?: string; mime?: string | null; size?: number | null };
export function collectAssets(doc: PMNode): AssetRef[] {
  const out: AssetRef[] = [];
  doc.descendants((n) => {
    if (n.type.name === "image") out.push({ assetId: n.attrs.assetId, kind: "image", url: n.attrs.src });
    if (n.type.name === "attachment") out.push({ assetId: n.attrs.assetId, kind: "attachment", url: n.attrs.url, name: n.attrs.name, mime: n.attrs.mime, size: n.attrs.size });
  });
  return out;
}

export function toPlainText(doc: PMNode): string {
  return doc.textBetween(0, doc.content.size, "\n\n", (n) => (n.type.name === "hard_break" ? "\n" : n.type.name === "mention" ? (n.attrs.trigger ?? "@") + n.attrs.label : n.type.name === "attachment" ? n.attrs.name : n.type.name === "embed" ? (n.attrs.title ? n.attrs.title + " " : "") + n.attrs.url : ""));
}

export function countWords(text: string): number {
  const m = text.trim().match(/[\p{L}\p{N}؀-ۿ]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return m ? m.length : 0;
}

/** Selected table (or all tables) to TSV, cell text only; formulas are not emitted. */
export function tableToTsv(table: PMNode): string {
  const rows: string[] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      cells.push(cell.textBetween(0, cell.content.size, " ").replace(/[\t\r\n]+/g, " "));
      for (let i = 1; i < (cell.attrs.colspan ?? 1); i++) cells.push("");
    });
    rows.push(cells.join("\t"));
  });
  return rows.join("\n");
}

export type DocumentEnvelope = {
  documentId: string; schemaVersion: number; mode: "rich-text" | "html" | "email"; content: unknown; html: string; text: string;
  mentions: MentionRef[]; assets: string[]; metadata: Record<string, unknown>; revision: string;
};

export function toEnvelope(doc: PMNode, meta: { documentId: string; revision: string; metadata?: Record<string, unknown> }, document?: Document): DocumentEnvelope {
  const assets = collectAssets(doc).map((a) => a.assetId ?? a.url ?? "").filter(Boolean);
  return {
    documentId: meta.documentId, schemaVersion: SCHEMA_VERSION, mode: "rich-text", content: doc.toJSON(),
    html: toPortableHtml(doc, { document }), text: toPlainText(doc), mentions: collectMentions(doc), assets, metadata: meta.metadata ?? {}, revision: meta.revision,
  };
}

/** Versioned migrations: key = from-version. Add entries when the schema changes. */
export const migrations: Record<number, (json: any) => any> = {};

export function migrateJson(json: any, from: number): any {
  let v = from, cur = json;
  while (v < SCHEMA_VERSION) { const m = migrations[v]; if (!m) throw new Error(`No migration from schema v${v}`); cur = m(cur); v++; }
  if (from > SCHEMA_VERSION) throw new Error(`Document schema v${from} is newer than supported v${SCHEMA_VERSION}`);
  return cur;
}
