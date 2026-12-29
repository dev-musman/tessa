import { translateFroala, looksLikeFroala } from "./froala";
import { DOMParser as PMDOMParser, type Node as PMNode, type Slice } from "prosemirror-model";
import { schema } from "@dev-usma-07/schema";
import { createSanitizer, limitNesting, parseStyle, stringifyStyle, parseStyleSheets, inlineRules, type Removal } from "@dev-usma-07/sanitization";
import { detectSource } from "./detect";
import {
  canonicalizeInline, convertMsoLists, handleImages, legacyToStyles, normalizeTables, preserveCollapseToggles, stripUnsafeStructure, stripConsumedAttributes, tidyWhitespaceTags, emptyBlankCells, liftEmbeds, linkifyText, translateMsoStyles, type Ctx,
} from "./canonicalize";
import type { ClipboardPayload, FidelityReport, PasteMode, ProcessResult, SourceId } from "./types";

export type PipelineOptions = { mode?: PasteMode; source?: SourceId; win?: Window & typeof globalThis; /** Turn web and email addresses in the pasted text into links (for real pastes, not when loading content). */ linkify?: boolean };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const FRAGMENT_VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const FRAGMENT_SKIP = new Set(["html", "head", "body"]);

/** Tags still open at `index`. Excel puts StartFragment inside <table>, so the opening tag sits before the marker. */
function openTagsBefore(html: string, index: number): { tag: string; open: string }[] {
  const stack: { tag: string; open: string }[] = [];
  const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && m.index < index) {
    if (m[0].startsWith("<!--")) continue;
    const tag = m[1].toLowerCase();
    const closing = m[0][1] === "/";
    if (FRAGMENT_VOID.has(tag) || /\/>$/.test(m[0])) continue;
    if (!closing && (tag === "style" || tag === "script" || tag === "textarea")) {
      stack.push({ tag, open: m[0] });
      const closeAt = html.toLowerCase().indexOf(`</${tag}`, m.index + m[0].length);
      if (closeAt >= 0) re.lastIndex = closeAt;
      continue;
    }
    if (closing) {
      let i = stack.length - 1;
      while (i >= 0 && stack[i].tag !== tag) i--;
      if (i >= 0) stack.length = i;
    } else stack.push({ tag, open: m[0] });
  }
  return stack.filter((t) => !FRAGMENT_SKIP.has(t.tag));
}

/** Browsers drop <tr>/<td> that are not inside a <table>. Put the wrapper back before parsing. */
function restoreTableMarkup(html: string): string {
  if (/<table[\s>]/i.test(html) || !/<(?:tr|td|th)\b/i.test(html)) return html;
  if (/<body[\s>]/i.test(html)) return html.replace(/<body([^>]*)>/i, "<body$1><table>").replace(/<\/body>/i, "</table></body>");
  return `<table>${html}</table>`;
}

export function extractFragment(html: string): string {
  const s = html.indexOf("<!--StartFragment-->"), e = html.indexOf("<!--EndFragment-->");
  if (s >= 0 && e > s) {
    // keep <head>/<style> so class rules can be resolved
    const head = /<head[\s\S]*?<\/head>/i.exec(html)?.[0] ?? (html.match(/<style[\s\S]*?<\/style>/gi) ?? []).join("");
    let fragment = html.slice(s + 20, e);
    const open = openTagsBefore(html, s);
    if (open.length) {
      fragment = open.map((t) => t.open).join("") + fragment + [...open].reverse().filter((t) => !new RegExp(`</${t.tag}\\s*>`, "i").test(fragment)).map((t) => `</${t.tag}>`).join("");
    }
    return restoreTableMarkup(`<html><head>${head.replace(/<\/?head>/gi, "")}</head><body>${fragment}</body></html>`);
  }
  return restoreTableMarkup(html);
}

/** Plain text -> paragraphs, line breaks and auto-detected URLs. */
export function textToHtml(text: string): string {
  const link = (t: string) => esc(t).replace(/\b((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]])/gi, (u) => {
    const href = /^www\./i.test(u) ? "https://" + u : u; return `<a href="${href}">${u}</a>`;
  });
  return text.replace(/\r\n?/g, "\n").split(/\n{2,}/).filter((b) => b.trim() !== "").map((b) => `<p>${b.split("\n").map(link).join("<br>")}</p>`).join("");
}

export function detectTsv(text: string | null): string[][] | null {
  if (!text || !text.includes("\t")) return null;
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const rows = lines.map((l) => l.split("\t"));
  if (rows.length < 1) return null;
  const cols = Math.max(...rows.map((r) => r.length));
  if (cols < 2) return null;
  if (rows.length < 2 && rows[0].length < 2) return null;
  return rows;
}
export function tsvToHtml(rows: string[][]): string {
  const cols = Math.max(...rows.map((r) => r.length));
  return `<table style="border-collapse:collapse"><tbody>${rows.map((r) => `<tr>${Array.from({ length: cols }, (_, i) => `<td style="border:1px solid #000000">${esc(r[i] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function stripFormatting(root: Element, keepTableStructure: boolean) {
  root.querySelectorAll("*").forEach((el) => {
    for (const a of ["style", "color", "face", "size", "align", "bgcolor", "width", "height", "data-colwidth", "class"]) el.removeAttribute(a);
    if (keepTableStructure && /^(TABLE|TD|TH)$/.test(el.tagName)) {
      if (el.tagName === "TABLE") el.setAttribute("style", "border-collapse:collapse");
      else el.setAttribute("style", "border:1px solid #000000");
    }
  });
  root.querySelectorAll("span").forEach((s) => s.replaceWith(...Array.from(s.childNodes)));
}

export function summarizeDoc(doc: PMNode): Record<string, number> {
  const c: Record<string, number> = {};
  const add = (k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
  doc.descendants((n) => {
    const a = n.attrs;
    switch (n.type.name) {
      case "table": add("tables"); if (a.width) add("table-width"); if (a.background) add("table-background"); break;
      case "table_row": if (a.height) add("row-height"); if (a.background) add("row-background"); break;
      case "table_cell": case "table_header":
        add("cells"); if (a.colspan > 1 || a.rowspan > 1) add("merged-cells"); if (a.background) add("cell-background");
        if (a.borderTop || a.borderRight || a.borderBottom || a.borderLeft) add("cell-borders");
        if (a.colwidth) add("column-widths"); if (a.vAlign) add("vertical-align"); if (a.hAlign) add("cell-alignment");
        if (a.formula) add("formula-metadata"); if (a.rawValue != null) add("raw-values"); if (a.padding) add("cell-padding"); break;
      case "heading": add("headings"); break;
      case "bullet_list": case "ordered_list": add("lists"); if (a.listStyle) add("list-styles"); break;
      case "image": add("images"); if (a.align) add("image-alignment"); break;
      case "mention": add("mentions"); break;
      case "attachment": add("attachments"); break;
      case "embed": add("embeds"); break;
      case "paragraph": if (a.align) add("paragraph-alignment"); if (a.marginLeft || a.textIndent) add("indentation");
        if (a.lineHeight) add("line-height"); if (a.marginTop || a.marginBottom) add("paragraph-spacing"); if (a.dir) add("text-direction"); if (a.background) add("paragraph-background"); break;
    }
    n.marks.forEach((m) => {
      const t = m.type.name;
      if (t === "textStyle") { for (const k of ["color", "background", "fontFamily", "fontSize", "letterSpacing"]) if (m.attrs[k]) add("text-" + k); }
      else add("mark-" + t);
    });
  });
  return c;
}

/** Steps 3-12 of the clipboard workflow on an HTML string; returns canonical, sanitised HTML + report data. */
export function normalizeHtml(html: string, source: SourceId, win: Window & typeof globalThis = window) {
  const ctx0 = { notes: [] as any[], unsupported: [] as any[], unavailable: [] as any[], warnings: [] as string[] };
  const lim = limitNesting(html);
  if (lim.dropped) ctx0.warnings.push(`Content nested deeper than the limit was flattened (${lim.dropped} tags); the text is kept`);
  const parsed = new win.DOMParser().parseFromString(extractFragment(lim.html), "text/html"); // detached: scripts never execute
  const ctx: Ctx = { doc: parsed, ...ctx0 };
  const body = parsed.body;
  // 6. collect and resolve stylesheet rules BEFORE stripping <style>
  const css = Array.from(parsed.querySelectorAll("style")).map((s) => s.textContent ?? "").join("\n");
  const rules = parseStyleSheets(css);
  inlineRules(body, rules);
  // 8. source-specific / Office translations
  if (/word|outlook|powerpoint|excel|libreoffice/.test(source)) {
    translateMsoStyles(body, ctx);
    convertMsoLists(body, ctx);
    if (/excel|libreoffice/.test(source)) emptyBlankCells(body);
  }
  if (looksLikeFroala(html)) { translateFroala(body, ctx); liftEmbeds(body); } // before class attributes are stripped
  tidyWhitespaceTags(body);
  legacyToStyles(body, parsed);
  preserveCollapseToggles(body, ctx);
  const removedTags = new Set<string>();
  stripUnsafeStructure(body, ctx, removedTags);
  handleImages(body, ctx);
  normalizeTables(body, ctx);
  canonicalizeInline(body, parsed);
  stripConsumedAttributes(body);
  // 5/7. sanitize with CSS and URL policy
  const sanitize = createSanitizer(win);
  const res = sanitize(body.innerHTML);
  const removed: Removal[] = res.removed.filter((r) => !(r.kind === "css" && r.reason === "vendor-specific"));
  for (const t of removedTags) removed.push({ kind: "element", name: t, reason: "executable-or-embedded-content-removed" });
  const vendor = res.removed.filter((r) => r.reason === "vendor-specific").length;
  if (vendor) ctx.unsupported.push({ category: "vendor-css", detail: `${vendor} proprietary (mso-*/vendor) style declarations had no standard equivalent` });
  return { html: res.html, removed, ctx };
}

export function processClipboard(payload: ClipboardPayload, opts: PipelineOptions = {}): ProcessResult {
  const win: Window & typeof globalThis = opts.win ?? (globalThis as any).window;
  const mode: PasteMode = opts.mode ?? "keep-source";
  const det = detectSource(payload);
  const source = opts.source ?? det.source;
  const report: FidelityReport = {
    source, confidence: det.confidence, mode, mimeTypes: payload.types, preserved: {}, normalized: [], unsupported: [], unavailable: [], securityRemoved: [], warnings: [],
  };
  if (!payload.types.includes("text/rtf") && /word|excel|outlook|powerpoint/.test(source)) report.unavailable.push({ category: "rtf", detail: "text/rtf not exposed by the browser; HTML representation used" });
  const finish = (html: string): ProcessResult => {
    if (opts.linkify && source !== "internal" && mode !== "no-links" && mode !== "values-only") { const b = new win.DOMParser().parseFromString(html, "text/html").body; linkifyText(b); html = b.innerHTML; }
    report.preserved = summarizeDoc(PMDOMParser.fromSchema(schema).parse(new win.DOMParser().parseFromString(html, "text/html").body));
    return { kind: "html", html, report };
  };

  if (mode === "plain-text") {
    const t = payload.text ?? (payload.html ? new win.DOMParser().parseFromString(payload.html, "text/html").body.textContent ?? "" : "");
    return t ? { kind: "text", text: t, report } : { kind: "none", report };
  }
  if (mode === "as-table" || (!payload.html && mode === "keep-source")) {
    const rows = detectTsv(payload.text);
    if (rows) { report.normalized.push({ category: "tsv", detail: `Tab-separated text converted to a ${rows.length}x${Math.max(...rows.map((r) => r.length))} editable table` }); return finish(tsvToHtml(rows)); }
    if (mode === "as-table") { report.warnings.push("No tab-separated rows detected; pasted as text."); }
  }
  if (!payload.html) {
    if (payload.files.some((f) => f.type.startsWith("image/"))) { report.warnings.push("Image files are handled by the media plugin (not part of this build)."); return { kind: "none", report }; }
    if (payload.text) { report.normalized.push({ category: "plain-text", detail: "Paragraphs, line breaks and URLs detected" }); return finish(textToHtml(payload.text)); }
    return { kind: "none", report };
  }
  const n = normalizeHtml(payload.html, source, win);
  report.normalized.push(...(n.ctx.notes as {category:string;detail:string}[]).filter((x, i, a) => a.findIndex((y) => y.detail === x.detail) === i));
  report.unsupported.push(...n.ctx.unsupported); report.unavailable.push(...n.ctx.unavailable); report.warnings.push(...n.ctx.warnings);
  report.securityRemoved = n.removed;

  let html = n.html;
  // A spreadsheet paste whose HTML lost the table can still be rebuilt from the tab-separated text.
  if (!/<table[\s>]/i.test(html) && /excel|sheets|libreoffice/.test(source)) {
    const rows = detectTsv(payload.text);
    if (rows) {
      report.normalized.push({ category: "tsv", detail: `Spreadsheet HTML had no table; tab-separated text converted to a ${rows.length}x${Math.max(...rows.map((r) => r.length))} editable table` });
      html = tsvToHtml(rows);
    }
  }
  if (mode !== "keep-source") {
    const body: HTMLElement = new win.DOMParser().parseFromString(html, "text/html").body;
    if (mode === "no-links") body.querySelectorAll("a").forEach((a) => a.replaceWith(...Array.from(a.childNodes)));
    if (mode === "match-destination") stripFormatting(body, true);
    if (mode === "values-only") {
      if (body.querySelector("table")) { body.querySelectorAll("img").forEach((i) => i.remove()); stripFormatting(body, true); body.querySelectorAll("a,strong,em,u,s,sub,sup").forEach((a) => a.replaceWith(...Array.from(a.childNodes))); }
      else return { kind: "text", text: body.textContent ?? "", report };
    }
    html = body.innerHTML;
  }
  return finish(html);
}

/** Sanitise only (no canonicalisation): drops scripts, event handlers and unsafe URLs but leaves our own markup (<ins>, data-ue-*) untouched. */
export function sanitizeHtmlOnly(html: string, win: Window & typeof globalThis = (globalThis as any).window): string {
  return createSanitizer(win)(limitNesting(html).html).html;
}
export function htmlToSlice(html: string, win: Window & typeof globalThis = window): Slice {
  const dom = new win.DOMParser().parseFromString(html, "text/html");
  return PMDOMParser.fromSchema(schema).parseSlice(dom.body);
}
export function htmlToDoc(html: string, source: SourceId = "website", win: Window & typeof globalThis = window): PMNode {
  const n = normalizeHtml(html, source, win);
  return PMDOMParser.fromSchema(schema).parse(new win.DOMParser().parseFromString(n.html, "text/html").body);
}
export { parseStyle, stringifyStyle };
