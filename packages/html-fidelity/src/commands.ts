import { parseStyle, stringifyStyle } from "@dev-usma-07/sanitization";
import { checkLink, type LinksConfig } from "@dev-usma-07/links";

export const INLINE_TAGS = new Set(["A", "ABBR", "B", "BIG", "CITE", "CODE", "DEL", "EM", "FONT", "I", "IMG", "INS", "MARK", "S", "SMALL", "SPAN", "STRIKE", "STRONG", "SUB", "SUP", "U", "BR", "WBR", "Q", "TT", "VAR", "KBD", "SAMP"]);
export const BLOCK_TAGS = new Set(["P", "DIV", "TD", "TH", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "CAPTION", "DT", "DD", "ADDRESS", "ARTICLE", "SECTION", "HEADER", "FOOTER"]);
const FAMILY: Record<string, string[]> = { bold: ["B", "STRONG"], italic: ["I", "EM"], underline: ["U"], strike: ["S", "STRIKE", "DEL"] };
const NEWTAG: Record<string, string> = { bold: "strong", italic: "em", underline: "u", strike: "s" };
export type InlineKind = keyof typeof FAMILY;

/** Split text nodes at the range boundaries and return the text nodes fully inside the range. */
export function isolateText(range: Range): Text[] {
  const sc = range.startContainer, ec = range.endContainer; let so = range.startOffset, eo = range.endOffset;
  let startNode: Node = sc, endNode: Node = ec;
  if (ec.nodeType === 3 && eo > 0 && eo < (ec as Text).length) (ec as Text).splitText(eo);
  if (sc.nodeType === 3 && so > 0 && so < (sc as Text).length) { const right = (sc as Text).splitText(so); if (ec === sc) { endNode = right; eo = eo - so; } startNode = right; so = 0; }
  range.setStart(startNode, startNode.nodeType === 3 ? 0 : so); range.setEnd(endNode, endNode.nodeType === 3 ? Math.min(eo, (endNode as Text).length) : eo);
  const doc = range.startContainer.ownerDocument!; const out: Text[] = [];
  const walker = doc.createTreeWalker(range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode! : range.commonAncestorContainer, 4);
  if (range.commonAncestorContainer.nodeType === 3) { const t = range.commonAncestorContainer as Text; return t.length ? [t] : []; }
  let n: Node | null;
  while ((n = walker.nextNode())) { const t = n as Text; if (!t.length) continue; if (range.comparePoint(t, 0) >= 0 && range.comparePoint(t, t.length) <= 0) out.push(t); }
  return out;
}
const withinRoot = (n: Node, root: Node) => root.contains(n);
const ancestorOf = (n: Node, names: string[], root: Node): Element | null => { for (let e: Node | null = n.parentNode; e && e !== root; e = e.parentNode) if (e.nodeType === 1 && names.includes((e as Element).tagName)) return e as Element; return null; };
const textOk = (t: Text) => !!t.data.trim() || (t.parentElement ? !/^(TR|TABLE|TBODY|THEAD|TFOOT|COLGROUP)$/.test(t.parentElement.tagName) : true);

function isolateChild(a: Element, child: Node): Element {
  if (child.nextSibling) { const after = a.cloneNode(false) as Element; while (child.nextSibling) after.appendChild(child.nextSibling); a.after(after); }
  if (child.previousSibling) { const mid = a.cloneNode(false) as Element; a.after(mid); mid.appendChild(child); return mid; }
  return a;
}
const unwrap = (e: Element) => { const p = e.parentNode!; while (e.firstChild) p.insertBefore(e.firstChild, e); p.removeChild(e); };
function mergeAdjacent(el: Element) {
  const same = (a: Node | null, b: Element) => !!a && a.nodeType === 1 && (a as Element).tagName === b.tagName && (a as Element).getAttribute("style") === b.getAttribute("style") && (a as Element).getAttribute("href") === b.getAttribute("href") && (a as Element).attributes.length === b.attributes.length;
  const prev = el.previousSibling; if (same(prev, el)) { while (el.firstChild) (prev as Element).appendChild(el.firstChild); el.remove(); el = prev as Element; }
  const next = el.nextSibling; if (same(next, el)) { while ((next as Element).firstChild) el.appendChild((next as Element).firstChild!); (next as Element).remove(); }
}

export function isInlineActive(root: Node, range: Range, kind: InlineKind): boolean {
  const tn = isolateTextNoSplit(range); if (!tn.length) { const c = range.startContainer; return !!ancestorOf(c.nodeType === 3 ? c : c.firstChild ?? c, FAMILY[kind], root) || (c.nodeType === 1 && FAMILY[kind].includes((c as Element).tagName)); }
  return tn.every((t) => !!ancestorOf(t, FAMILY[kind], root));
}
function isolateTextNoSplit(range: Range): Text[] {
  const doc = range.startContainer.ownerDocument!; const out: Text[] = [];
  if (range.collapsed) return out;
  if (range.commonAncestorContainer.nodeType === 3) return [range.commonAncestorContainer as Text];
  const w = doc.createTreeWalker(range.commonAncestorContainer, 4); let n: Node | null;
  while ((n = w.nextNode())) { const t = n as Text; if (t.length && range.intersectsNode(t) && t.data.trim() && !(t === range.endContainer && range.endOffset === 0) && !(t === range.startContainer && range.startOffset === t.length)) out.push(t); }
  return out;
}

/** Toggle bold/italic/underline/strike over the range with minimal DOM changes. Returns false when nothing could be changed. */
export function toggleInline(root: HTMLElement, range: Range, kind: InlineKind): boolean {
  if (range.collapsed) return false;
  const active = isInlineActive(root, range, kind);
  const texts = isolateText(range).filter((t) => withinRoot(t, root) && textOk(t));
  if (!texts.length) return false;
  for (const t of texts) {
    if (active) {
      for (let a = ancestorOf(t, FAMILY[kind], root); a; a = ancestorOf(t, FAMILY[kind], root)) {
        let child: Node = t; while (child.parentNode !== a) child = child.parentNode!;
        unwrap(isolateChild(a, child));
      }
    } else if (!ancestorOf(t, FAMILY[kind], root)) {
      const w = t.ownerDocument.createElement(NEWTAG[kind]); t.replaceWith(w); w.appendChild(t); mergeAdjacent(w);
    }
  }
  return true;
}

/** Merge CSS props into inline spans around the selected text. `null` value removes a property. */
export function applyTextStyle(root: HTMLElement, range: Range, props: Record<string, string | null>): boolean {
  if (range.collapsed) return false;
  const texts = isolateText(range).filter((t) => withinRoot(t, root) && textOk(t));
  if (!texts.length) return false;
  for (const t of texts) {
    let span = t.parentElement && t.parentElement.tagName === "SPAN" && t.parentElement.childNodes.length === 1 && !t.parentElement.id && !t.parentElement.className ? t.parentElement : null;
    if (!span) { span = t.ownerDocument.createElement("span"); t.replaceWith(span); span.appendChild(t); }
    const st = parseStyle(span.getAttribute("style"));
    for (const [k, v] of Object.entries(props)) { if (v === null) delete st[k]; else st[k] = v; }
    const s = stringifyStyle(st);
    if (s) span.setAttribute("style", s); else if (span.attributes.length <= 1) { span.removeAttribute("style"); if (!span.attributes.length) unwrap(span); } else span.removeAttribute("style");
    if (span.parentNode) mergeAdjacent(span);
  }
  return true;
}

/** Remove inline formatting wrappers/styles from the selected text (keeps links). */
export function clearInline(root: HTMLElement, range: Range): boolean {
  if (range.collapsed) return false;
  const texts = isolateText(range).filter((t) => withinRoot(t, root));
  for (const t of texts) {
    for (let a = ancestorOf(t, ["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "DEL", "SPAN", "FONT", "SUB", "SUP", "MARK", "BIG", "SMALL"], root); a; a = ancestorOf(t, ["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "DEL", "SPAN", "FONT", "SUB", "SUP", "MARK", "BIG", "SMALL"], root)) {
      let child: Node = t; while (child.parentNode !== a) child = child.parentNode!;
      unwrap(isolateChild(a, child));
    }
  }
  return texts.length > 0;
}

/** Block-level style (alignment, line-height, background) on the blocks touched by the range. */
export function setBlockStyle(root: HTMLElement, range: Range, props: Record<string, string | null>): boolean {
  const blocks = new Set<Element>();
  const near = (n: Node) => { for (let e: Node | null = n.nodeType === 1 ? n : n.parentNode; e && e !== root; e = e.parentNode) if (e.nodeType === 1 && BLOCK_TAGS.has((e as Element).tagName)) return e as Element; return null; };
  if (range.collapsed) { const b = near(range.startContainer); if (b) blocks.add(b); }
  else { const doc = root.ownerDocument; const w = doc.createTreeWalker(range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode! : range.commonAncestorContainer, 4); let n: Node | null;
    if (range.commonAncestorContainer.nodeType === 3) { const b = near(range.commonAncestorContainer); if (b) blocks.add(b); }
    while ((n = w.nextNode())) if ((n as Text).data.trim() && range.intersectsNode(n)) { const b = near(n); if (b) blocks.add(b); } }
  for (const b of blocks) {
    const st = parseStyle(b.getAttribute("style")); for (const [k, v] of Object.entries(props)) { if (v === null) delete st[k]; else st[k] = v; }
    const s = stringifyStyle(st); if (s) b.setAttribute("style", s); else b.removeAttribute("style");
    if (props["text-align"] !== undefined && b.hasAttribute("align")) b.removeAttribute("align");
  }
  return blocks.size > 0;
}

export function setLink(root: HTMLElement, range: Range, href: string, opts: { title?: string | null; target?: "_blank" | null } = {}, cfg: LinksConfig = {}): boolean {
  const chk = checkLink(href, cfg); if (!chk.ok || range.collapsed) return false;
  const texts = isolateText(range).filter((t) => withinRoot(t, root) && t.data.trim());
  if (!texts.length) return false;
  for (const t of texts) {
    let a = ancestorOf(t, ["A"], root);
    if (!a) { a = t.ownerDocument.createElement("a"); t.replaceWith(a); a.appendChild(t); }
    a.setAttribute("href", chk.href); if (opts.title) a.setAttribute("title", opts.title); else a.removeAttribute("title");
    if (opts.target) { a.setAttribute("target", opts.target); a.setAttribute("rel", "noopener noreferrer"); } else { a.removeAttribute("target"); a.removeAttribute("rel"); }
    mergeAdjacent(a);
  }
  return true;
}
export function removeLink(root: HTMLElement, range: Range): boolean {
  const anchors = new Set<Element>();
  const c = range.startContainer; const a0 = ancestorOf(c.nodeType === 3 ? c : c.firstChild ?? c, ["A"], root) ?? (c.nodeType === 1 && (c as Element).tagName === "A" ? (c as Element) : null); if (a0) anchors.add(a0);
  if (!range.collapsed) for (const t of isolateTextNoSplit(range)) { const a = ancestorOf(t, ["A"], root); if (a) anchors.add(a); }
  anchors.forEach(unwrap); return anchors.size > 0;
}

/** Elements the user may type into: block-ish containers whose children are all inline. */
export function findIslands(root: Element): Element[] {
  const out: Element[] = [];
  const isIsland = (e: Element) => {
    if (!BLOCK_TAGS.has(e.tagName) && e.tagName !== "SPAN") return false;
    if (e.tagName === "SPAN") return false;
    let hasText = false;
    for (const c of Array.from(e.childNodes)) {
      if (c.nodeType === 3) { if ((c.nodeValue ?? "").replace(/[\s ]/g, "")) hasText = true; }
      else if (c.nodeType === 1) { const ce = c as Element; if (!INLINE_TAGS.has(ce.tagName)) return false; if (ce.textContent && ce.textContent.replace(/[\s ]/g, "")) hasText = true; }
    }
    return hasText;
  };
  root.querySelectorAll("*").forEach((e) => { if (isIsland(e) && !e.closest("style,title,head")) out.push(e); });
  return out;
}

/** Flatten blocks of a pasted fragment into inline content separated by <br> (islands are inline contexts). */
export function flattenToInline(frag: DocumentFragment | Element): DocumentFragment {
  const doc = frag.ownerDocument!; const out = doc.createDocumentFragment();
  const walk = (n: Node, first: { v: boolean }) => {
    if (n.nodeType === 3) { out.appendChild(doc.createTextNode(n.nodeValue ?? "")); first.v = false; return; }
    if (n.nodeType !== 1) return; const e = n as Element;
    if (/^(TABLE|TBODY|THEAD|TFOOT|TR|UL|OL|DL)$/.test(e.tagName)) { e.childNodes.forEach((c) => walk(c, first)); return; }
    if (e.tagName === "TD" || e.tagName === "TH" || e.tagName === "LI") { if (!first.v) out.appendChild(doc.createElement("br")); first.v = false; e.childNodes.forEach((c) => walk(c, { v: true })); return; }
    if (INLINE_TAGS.has(e.tagName)) { const clone = e.cloneNode(false); const sub = flattenToInline(e); clone.appendChild(sub); out.appendChild(clone); first.v = false; return; }
    if (!first.v) out.appendChild(doc.createElement("br")); e.childNodes.forEach((c) => walk(c, { v: true })); first.v = false;
  };
  const f = { v: true }; frag.childNodes.forEach((c) => walk(c, f)); return out;
}
