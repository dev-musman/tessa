import { FidelityDocument, UI_ATTR, type FidelityReport } from "@dev-usma-07/html-fidelity";
import { normalizeColor, splitStyleSheet, inlineRules, residualToCss } from "@dev-usma-07/sanitization";
import { toPlainTextAlternative } from "./text";
import { validateEmail, type ValidationReport } from "./validate";
import type { ProfileId } from "./profiles";

export class EmailError extends Error { constructor(public code: "INVALID_INPUT" | "CONFIRMATION_REQUIRED" | "NOT_CONFIGURED" | "SEND_FAILED" | "LIMIT_EXCEEDED" | "EML_INVALID", message: string, public cause?: unknown) { super(message); this.name = "EmailError"; } }
export type InlineAttachment = { cid: string; contentType: string; data: Uint8Array; filename: string };
export type EmailOptions = {
  /** "url" keeps image URLs, "cid" moves data: images to inline attachments, "data" leaves data: URIs. */
  images?: "url" | "cid" | "data"; preheader?: string; profiles?: ProfileId[]; keepDataAttributes?: boolean; ensureHead?: boolean; title?: string;
};
export type EmailResult = { html: string; text: string; inlineAttachments: InlineAttachment[]; validation: ValidationReport; import: FidelityReport; stats: { inlinedElements: number; residualCssChars: number; mirroredAttributes: number } };

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const px = (v: string | undefined) => { const m = /^(\d+(?:\.\d+)?)px$/i.exec((v ?? "").trim()); return m ? String(Math.round(parseFloat(m[1]))) : null; };

/** Serialise editor HTML as email-ready HTML: CSS inlined where possible (residual @media/:hover/@font-face kept in <head>), legacy attributes mirrored for Outlook, editor artefacts removed. */
export function toEmailHtml(input: string, opts: EmailOptions = {}): EmailResult {
  let f: FidelityDocument; try { f = FidelityDocument.parse(input); } catch (e: any) { throw new EmailError(e?.code === "LIMIT_EXCEEDED" ? "LIMIT_EXCEEDED" : "INVALID_INPUT", e?.message ?? "Invalid HTML", e); }
  const doc = f.doc; doc.querySelectorAll(`[${UI_ATTR}]`).forEach((n) => n.remove());
  // editor-only structures: comment anchors are unwrapped (text kept); checklist state becomes a visible glyph because mail clients drop data-* attributes and the editor's checkbox
  doc.querySelectorAll("[data-ue-comment]").forEach((n) => n.replaceWith(...Array.from(n.childNodes)));
  doc.querySelectorAll("li[data-ue-task]").forEach((li) => { const glyph = li.getAttribute("data-ue-task") === "done" ? "\u2611 " : "\u2610 "; const first = li.firstElementChild; if (first) first.insertBefore(doc.createTextNode(glyph), first.firstChild); else li.insertBefore(doc.createTextNode(glyph), li.firstChild); });
  const css = Array.from(doc.querySelectorAll("style")).map((s) => s.textContent ?? "").join("\n"); doc.querySelectorAll("style").forEach((s) => s.remove());
  const sheet = splitStyleSheet(css); const inlined = inlineRules(doc.body, sheet.inlineable, { keepImportant: true });
  const residual = residualToCss(sheet.residual);
  if (residual.trim()) { const st = doc.createElement("style"); st.textContent = residual; doc.head.appendChild(st); }
  let mirrored = 0; const setAttr = (el: Element, a: string, v: string | null) => { if (v && !el.hasAttribute(a)) { el.setAttribute(a, v); mirrored++; } };
  doc.body.querySelectorAll("table, td, th, img, body").forEach((el) => {
    const st = el.getAttribute("style") ?? ""; const m: Record<string, string> = {}; st.split(";").forEach((p) => { const i = p.indexOf(":"); if (i > 0) m[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).replace(/!important/i, "").trim(); });
    if (/^(TABLE|TD|TH|IMG)$/.test(el.tagName)) { setAttr(el, "width", px(m.width)); if (el.tagName !== "TABLE" || true) setAttr(el, "height", el.tagName === "IMG" || el.tagName === "TD" || el.tagName === "TH" ? px(m.height) : null); }
    const bg = m["background-color"] ? normalizeColor(m["background-color"]) : ""; if (bg && /^#[0-9a-f]{3,8}$/i.test(bg) && /^(TABLE|TD|TH)$/.test(el.tagName)) setAttr(el, "bgcolor", bg);
    const ta = m["text-align"]; if (ta && /^(left|right|center)$/.test(ta) && /^(TD|TH|TABLE)$/.test(el.tagName)) setAttr(el, "align", ta);
    if (el.tagName === "TABLE") { setAttr(el, "border", "0"); setAttr(el, "cellpadding", "0"); setAttr(el, "cellspacing", "0"); setAttr(el, "role", "presentation"); }
  });
  const attachments: InlineAttachment[] = []; let n = 0;
  if ((opts.images ?? "url") === "cid") doc.querySelectorAll("img[src^='data:' i]").forEach((img) => {
    const m = /^data:(image\/(?:png|jpe?g|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(img.getAttribute("src") ?? ""); if (!m) return;
    const cid = `img${++n}@ue`; attachments.push({ cid, contentType: m[1].toLowerCase(), data: b64(m[2].replace(/\s/g, "")), filename: `image${n}.${m[1].split("/")[1].replace("jpeg", "jpg")}` }); img.setAttribute("src", "cid:" + cid);
  });
  if (!opts.keepDataAttributes) doc.querySelectorAll("*").forEach((e) => Array.from(e.attributes).forEach((a) => { if (a.name.startsWith("data-") && !a.name.startsWith("data-ue-cc-")) e.removeAttribute(a.name); }));
  if ((opts.ensureHead ?? true)) {
    if (!doc.querySelector("meta[charset]")) { const m = doc.createElement("meta"); m.setAttribute("charset", "utf-8"); doc.head.prepend(m); }
    if (!doc.querySelector("meta[name=viewport]")) { const m = doc.createElement("meta"); m.setAttribute("name", "viewport"); m.setAttribute("content", "width=device-width, initial-scale=1"); doc.head.appendChild(m); }
    if (opts.title && !doc.querySelector("title")) { const t = doc.createElement("title"); t.textContent = opts.title; doc.head.appendChild(t); }
  }
  if (opts.preheader) doc.body.prepend(preheaderNode(doc, opts.preheader));
  const html = FidelityDocument.serialize(doc, f.doctype ?? "<!DOCTYPE html>");
  return { html, text: toPlainTextAlternative(html), inlineAttachments: attachments, validation: validateEmail(html, { profiles: opts.profiles }), import: f.report, stats: { inlinedElements: inlined, residualCssChars: residual.length, mirroredAttributes: mirrored } };
}
function preheaderNode(doc: Document, text: string): Element {
  const d = doc.createElement("div"); d.setAttribute("style", "display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all");
  d.textContent = text + "‌ ".repeat(Math.max(0, 90 - text.length)); return d;
}
