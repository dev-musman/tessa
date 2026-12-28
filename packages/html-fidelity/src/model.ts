import { sanitizeFidelityHtml, type FidelityOptions, type FidelityReport } from "./sanitize";

/** Editing-surface artifacts that must never reach saved/exported HTML. */
export const UI_ATTR = "data-ue-ui";
const EDIT_ATTRS = ["contenteditable", "data-ue-island", "spellcheck"];

/** Sanitised HTML document: the authoritative representation in html/email modes. */
export class FidelityDocument {
  constructor(readonly doc: Document, readonly doctype: string | null, readonly report: FidelityReport, readonly isFragment = false) {}

  static parse(html: string, opts: FidelityOptions = {}): FidelityDocument {
    const { doc, doctype, report } = sanitizeFidelityHtml(html, opts);
    const isFragment = !/<\s*(html|body)\b/i.test(html) && !/^\s*<!DOCTYPE/i.test(html);
    return new FidelityDocument(doc, doctype, report, isFragment);
  }

  /** Serialise a document (or any live document) without editor artifacts. */
  static serialize(doc: Document, doctype: string | null, opts: { fragment?: boolean } = {}): string {
    const root = doc.documentElement.cloneNode(true) as HTMLElement;
    root.querySelectorAll(`[${UI_ATTR}]`).forEach((n) => n.remove());
    root.querySelectorAll("[data-ue-orig-src]").forEach((n) => { n.setAttribute("src", n.getAttribute("data-ue-orig-src")!); n.removeAttribute("data-ue-orig-src"); });
    for (const a of EDIT_ATTRS) { root.removeAttribute(a); root.querySelectorAll(`[${a}]`).forEach((n) => n.removeAttribute(a)); }
    if (opts.fragment) return root.querySelector("body")!.innerHTML;
    return (doctype ?? "<!DOCTYPE html>") + "\n" + root.outerHTML;
  }
  toHTML(): string { return FidelityDocument.serialize(this.doc, this.doctype, { fragment: this.isFragment }); }
  toFullHTML(): string { return FidelityDocument.serialize(this.doc, this.doctype); }
  bodyHTML(): string { return this.doc.body.innerHTML; }
  text(): string { return htmlText(this.doc.body); }
}

/** Visible text of an element (skips style/script/comments; block elements separated by newlines). */
export function htmlText(root: Element): string {
  const out: string[] = [];
  const BLOCK = /^(P|DIV|TR|LI|H[1-6]|BR|TABLE|BLOCKQUOTE|HR|UL|OL)$/;
  const walk = (n: Node) => {
    if (n.nodeType === 3) out.push(n.nodeValue ?? "");
    else if (n.nodeType === 1) {
      const e = n as Element; if (/^(STYLE|SCRIPT|TITLE|HEAD)$/.test(e.tagName)) return;
      if (e.tagName === "TD" || e.tagName === "TH") out.push(" ");
      e.childNodes.forEach(walk); if (BLOCK.test(e.tagName)) out.push("\n");
    }
  };
  walk(root);
  return out.join("").replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Inventory of features, used to report what a mode conversion would lose. */
export function inventory(root: Element): Record<string, number> {
  const inv: Record<string, number> = {};
  const add = (k: string) => { inv[k] = (inv[k] ?? 0) + 1; };
  const doc = root.ownerDocument;
  root.querySelectorAll("*").forEach((e) => {
    add("tag:" + e.tagName.toLowerCase());
    for (const a of Array.from(e.attributes)) if (!EDIT_ATTRS.includes(a.name)) add("attr:" + a.name);
    const st = e.getAttribute("style"); if (st) for (const m of st.matchAll(/(?:^|;)\s*([a-z-]+)\s*:/gi)) add("css:" + m[1].toLowerCase());
  });
  const w = doc.createTreeWalker(doc.documentElement, 128); let c: Node | null;
  while ((c = w.nextNode())) add((/^\[if|^<!\[endif/.test((c as Comment).data) ? "conditional-comment" : "comment"));
  doc.querySelectorAll("style").forEach(() => add("style-block"));
  return inv;
}
export type { FidelityReport };
