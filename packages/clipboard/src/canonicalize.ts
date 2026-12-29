import { parseStyle, stringifyStyle, firstColor } from "@dev-usma-07/sanitization";
import { toPx } from "./units";
import type { Note } from "./types";

export type Ctx = { doc: Document; notes: Note[]; unsupported: Note[]; unavailable: Note[]; warnings: string[] };

const BLOCKISH = new Set(["P", "DIV", "TD", "TH", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "BODY", "TR", "TABLE"]);
const STRIP_TAGS = "script,style,meta,link,title,xml,noscript,iframe,object,embed,form,input,button,select,textarea,svg,math,head,template";
const MORE_LABEL = /^(?:\+|＋)\s*\d+\s+more$|^(?:\.{3}|…|⋯|show more|show less)$/i;
const hiddenEl = (el: Element) => el.hasAttribute("hidden") || /(?:^|;)\s*display\s*:\s*none/i.test(el.getAttribute("style") ?? "") || /(?:^|;)\s*visibility\s*:\s*hidden/i.test(el.getAttribute("style") ?? "");

export const note = (arr: Note[], category: string, detail: string) => { if (!arr.some((n) => n.category === category && n.detail === detail)) arr.push({ category, detail }); };

/** Convert Office/legacy presentational constructs into standard CSS/HTML. Runs BEFORE proprietary markup is stripped. */
export function translateMsoStyles(root: Element, ctx: Ctx) {
  root.querySelectorAll("[style]").forEach((el) => {
    const s = parseStyle(el.getAttribute("style"));
    let changed = false;
    if (s["mso-highlight"] && !s["background-color"]) { s["background-color"] = s["mso-highlight"]; changed = true; ctx.notes.push({ category: "mso", detail: "mso-highlight -> background-color" }); }
    if (s["mso-border-alt"] && !s["border"] && !Object.keys(s).some((k) => k.startsWith("border"))) { s["border"] = s["mso-border-alt"]; changed = true; }
    if (s["mso-background-source"] || s["mso-pattern"]) changed = true;
    if (s["text-align"] === "general") { delete s["text-align"]; changed = true; }
    if (changed) el.setAttribute("style", stringifyStyle(s));
  });
}

/** <font color face size> and legacy attributes -> spans / styles. */
export function legacyToStyles(root: Element, doc: Document) {
  root.querySelectorAll("font").forEach((f) => {
    const span = doc.createElement("span");
    const st: Record<string, string> = {};
    if (f.getAttribute("color")) st["color"] = f.getAttribute("color")!;
    if (f.getAttribute("face")) st["font-family"] = f.getAttribute("face")!;
    const size = f.getAttribute("size");
    if (size) { const map: any = { 1: "10px", 2: "13px", 3: "16px", 4: "18px", 5: "24px", 6: "32px", 7: "48px" }; if (map[size]) st["font-size"] = map[size]; }
    span.setAttribute("style", stringifyStyle({ ...st, ...parseStyle(f.getAttribute("style")) }));
    while (f.firstChild) span.appendChild(f.firstChild);
    f.replaceWith(span);
  });
  root.querySelectorAll("[bgcolor],[align],[valign]").forEach((el) => {
    const s = parseStyle(el.getAttribute("style"));
    const bg = el.getAttribute("bgcolor"); if (bg && !s["background-color"] && !s["background"]) s["background-color"] = bg;
    const al = el.getAttribute("align"); if (al && !s["text-align"] && ["left", "right", "center", "justify"].includes(al) && el.tagName !== "TABLE") s["text-align"] = al;
    const va = el.getAttribute("valign"); if (va && !s["vertical-align"]) s["vertical-align"] = va;
    el.setAttribute("style", stringifyStyle(s));
  });
}

const isBold = (w?: string) => !!w && (/^bold(er)?$/.test(w) || (/^\d+$/.test(w) && +w >= 600));
const SEM_PROPS = ["font-weight", "font-style", "text-decoration", "text-decoration-line", "vertical-align"];
const TEXT_PROPS = ["color", "font-family", "font-size", "letter-spacing", "text-transform"];

/** Push inline-formatting CSS on any element down into explicit marks (strong/em/u/s/sup/sub + span). */
export function canonicalizeInline(root: Element, doc: Document) {
  const els = Array.from(root.querySelectorAll("*")).reverse(); // children before parents
  for (const el of els) {
    if (!el.hasAttribute("style") && !["B", "I", "STRONG", "EM"].includes(el.tagName)) continue;
    const s = parseStyle(el.getAttribute("style"));
    const tag = el.tagName;
    const inlineTag = !BLOCKISH.has(tag);
    const wrappers: string[] = [];
    if (isBold(s["font-weight"]) && tag !== "B" && tag !== "STRONG") wrappers.push("strong");
    if (s["font-style"] === "italic" || s["font-style"] === "oblique") if (tag !== "I" && tag !== "EM") wrappers.push("em");
    const deco = `${s["text-decoration"] ?? ""} ${s["text-decoration-line"] ?? ""}`;
    const isLink = tag === "A";
    if (/underline/.test(deco) && tag !== "U" && !(isLink && !s["color"] && false)) wrappers.push("u");
    if (/line-through/.test(deco) && tag !== "S" && tag !== "STRIKE" && tag !== "DEL") wrappers.push("s");
    const va = s["vertical-align"];
    if (inlineTag && (va === "super" || va === "sup")) wrappers.push("sup");
    if (inlineTag && va === "sub") wrappers.push("sub");
    const ts: Record<string, string> = {};
    for (const p of TEXT_PROPS) if (s[p]) ts[p] = s[p];
    if (/double/.test(s["text-decoration-style"] ?? "")) ts["text-decoration-style"] = "double";
    if (inlineTag) { const bg = s["background-color"] ?? s["background"]; if (bg && !/^(none|transparent|auto)$/i.test(bg)) ts["background-color"] = firstColor(bg); }
    if (!wrappers.length && !Object.keys(ts).length) {
      if (tag === "SPAN" && !s["background-color"]) { /* keep as is */ }
      continue;
    }
    if (tag === "SPAN" && !wrappers.length) {
      // already a plain span: keep style for textStyle mark; remove semantic props
      for (const p of SEM_PROPS) delete s[p];
      el.setAttribute("style", stringifyStyle(s));
      continue;
    }
    // wrap children
    const holder = doc.createDocumentFragment();
    while (el.firstChild) holder.appendChild(el.firstChild);
    let inner: Node = holder;
    if (Object.keys(ts).length) { const sp = doc.createElement("span"); sp.setAttribute("style", stringifyStyle(ts)); sp.appendChild(inner); inner = sp; }
    for (const w of wrappers) { const e = doc.createElement(w); e.appendChild(inner); inner = e; }
    el.appendChild(inner);
    // strip moved props from element
    for (const p of [...SEM_PROPS, ...TEXT_PROPS, "text-decoration-style"]) if (!(p === "vertical-align" && !inlineTag)) delete s[p];
    if (inlineTag) { delete s["background-color"]; delete s["background"]; }
    el.setAttribute("style", stringifyStyle(s));
    if (tag === "SPAN" && !el.getAttribute("style")) { el.replaceWith(...Array.from(el.childNodes)); }
  }
}

export function tidyWhitespaceTags(root: Element) {
  Array.from(root.querySelectorAll("*")).filter((e) => e.tagName.includes(":")).reverse().forEach((e) => e.replaceWith(...Array.from(e.childNodes)));
}

/** Keep "+N more" / "..." collapse controls as text, and remember any hidden extra they reveal. */
export function preserveCollapseToggles(root: Element, ctx: Ctx) {
  const doc = ctx.doc;
  const extrasIn = (host: Element, skip: Element) => Array.from(host.querySelectorAll("*")).filter((el) => el !== skip && !skip.contains(el) && hiddenEl(el)).map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
  root.querySelectorAll("button, a, span, summary").forEach((el) => {
    const label = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!MORE_LABEL.test(label)) return;
    const host = el.closest("td,th,p,li,div") ?? el.parentElement;
    const extra = (el.getAttribute("data-ue-more") || el.getAttribute("title") || el.getAttribute("aria-label") || (host ? extrasIn(host, el) : "")).replace(/\s+/g, " ").trim();
    if (host) host.querySelectorAll("*").forEach((n) => { if (n !== el && !el.contains(n) && hiddenEl(n)) n.remove(); });
    const span = doc.createElement("span");
    span.setAttribute("data-ue-more", extra);
    span.setAttribute("data-ue-more-label", label);
    span.textContent = label;
    el.replaceWith(span);
    if (extra) note(ctx.notes, "collapse", `kept expandable “${label}”`);
  });
}

export function stripUnsafeStructure(root: Element, ctx: Ctx, removedTags: Set<string>) {
  root.querySelectorAll(STRIP_TAGS).forEach((e) => { removedTags.add(e.tagName.toLowerCase()); e.remove(); });
  // comments (conditional comments etc.)
  const w = (root.ownerDocument as Document).createTreeWalker(root, 128 /* SHOW_COMMENT */);
  const cs: Node[] = []; while (w.nextNode()) cs.push(w.currentNode);
  cs.forEach((c) => c.parentNode?.removeChild(c));
  void ctx;
}

/** Table normalisation: col widths -> data-colwidth, cellpadding/border attrs, spreadsheet metadata, row heights. */
export function normalizeTables(root: Element, ctx: Ctx) {
  root.querySelectorAll("table").forEach((table) => {
    let spanBudget = 100_000;
    // Excel appends an invisible, empty row that only carries column widths; without display:none it would show up as a blank row
    table.querySelectorAll("tr").forEach((tr) => { if (tr.closest("table") === table && parseStyle(tr.getAttribute("style"))["display"] === "none" && !tr.textContent!.trim() && !tr.querySelector("img")) tr.remove(); });
    const widths: number[] = [];
    table.querySelectorAll(":scope > colgroup > col, :scope > col").forEach((col) => {
      const span = Math.min(1000, Math.max(1, Math.floor(+(col.getAttribute("span") ?? 1)) || 1));
      const st = parseStyle(col.getAttribute("style"));
      const w = toPx(st["width"]) ?? toPx(col.getAttribute("width") ?? "");
      for (let i = 0; i < span; i++) widths.push(w ?? 0);
    });
    const pad = table.getAttribute("cellpadding"); const border = table.getAttribute("border");
    // grid
    const grid: boolean[][] = [];
    table.querySelectorAll("tr").forEach((tr, r) => {
      if (tr.closest("table") !== table) return;
      const rs = parseStyle(tr.getAttribute("style"));
      const rh = rs["height"] ?? (tr.getAttribute("height") ? tr.getAttribute("height") + "px" : null);
      if (rh) { rs["height"] = rh; tr.setAttribute("style", stringifyStyle(rs)); }
      grid[r] = grid[r] ?? [];
      let c = 0;
      Array.from(tr.children).forEach((cell) => {
        if (!/^(TD|TH)$/.test(cell.tagName)) return;
        while (grid[r][c]) c++;
        let cs = Math.min(1000, Math.max(1, Math.floor(+(cell.getAttribute("colspan") ?? 1)) || 1)), rsn = Math.min(1000, Math.max(1, Math.floor(+(cell.getAttribute("rowspan") ?? 1)) || 1));
        // resource limit: a hostile colspan/rowspan must not make the table grid explode (browsers clamp at 1000 too)
        if (cs * rsn > spanBudget) { cs = 1; rsn = 1; }
        spanBudget -= cs * rsn;
        if (cell.hasAttribute("colspan")) cell.setAttribute("colspan", String(cs));
        if (cell.hasAttribute("rowspan")) cell.setAttribute("rowspan", String(rsn));
        for (let i = 0; i < rsn; i++) { grid[r + i] = grid[r + i] ?? []; for (let j = 0; j < cs; j++) grid[r + i][c + j] = true; }
        const st = parseStyle(cell.getAttribute("style"));
        // widths
        let cw: number[] | null = null;
        if (widths.length && widths.slice(c, c + cs).every((x) => x > 0)) cw = widths.slice(c, c + cs);
        else {
          const w = toPx(st["width"]) ?? toPx(cell.getAttribute("width") ?? "");
          if (w && cs === 1) cw = [Math.round(w)];
        }
        if (cw && !cell.hasAttribute("data-colwidth")) cell.setAttribute("data-colwidth", cw.map(Math.round).join(","));
        else if (!cell.hasAttribute("data-colwidth") && cs === 1) {
          const tableWidth = toPx(parseStyle(table.getAttribute("style"))["width"] ?? "") ?? toPx(table.getAttribute("width") ?? "");
          const cols = Math.max(1, Array.from(tr.children).filter((c) => /^(TD|TH)$/.test(c.tagName)).reduce((n, c) => n + Math.max(1, Math.floor(+(c.getAttribute("colspan") ?? 1)) || 1), 0));
          if (tableWidth && cols > 1) cell.setAttribute("data-colwidth", String(Math.max(72, Math.round(tableWidth / cols))));
        }
        delete st["width"]; // colwidth is the single source of truth for column width
        if (cell.hasAttribute("height") && !st["height"]) st["height"] = cell.getAttribute("height") + "px";
        if (pad && !st["padding"] && !Object.keys(st).some((k) => k.startsWith("padding"))) st["padding"] = +pad + "px";
        if (border && +border > 0 && !Object.keys(st).some((k) => k.startsWith("border"))) st["border"] = `${+border}px solid #000000`;
        // spreadsheet metadata (never invented, only carried)
        const fm = cell.getAttribute("x:fmla") ?? cell.getAttribute("data-sheets-formula");
        if (fm) cell.setAttribute("data-ue-formula", fm);
        const num = cell.getAttribute("x:num") ?? cell.getAttribute("sdval");
        if (num != null) {
          cell.setAttribute("data-ue-value", num);
          if (!st["text-align"]) st["text-align"] = "right"; // Excel 'general' aligns numbers right
          ctx.notes.push({ category: "alignment", detail: "numeric cell with general alignment set to right" });
        }
        const sv = cell.getAttribute("data-sheets-value");
        if (sv) { try { const j = JSON.parse(sv); if (j["3"] !== undefined && cell.getAttribute("data-ue-value") == null) cell.setAttribute("data-ue-value", String(j["3"])); } catch { /* ignore */ } }
        cell.setAttribute("style", stringifyStyle(st));
        c += cs;
      });
    });
    table.querySelectorAll("colgroup,col").forEach((e) => e.remove());
    const wAttr = table.getAttribute("width");
    const ts = parseStyle(table.getAttribute("style"));
    if (wAttr && !ts["width"]) ts["width"] = /%$/.test(wAttr) ? wAttr : wAttr + "px";
    table.setAttribute("style", stringifyStyle(ts));
  });
}

/** Word nested list reconstruction from mso-list paragraphs. */
export function convertMsoLists(root: Element, ctx: Ctx) {
  const doc = ctx.doc;
  const msoOf = (el: Element) => /mso-list\s*:\s*(?!none)(l\d+)\s+level(\d+)/i.exec(el.getAttribute("style") ?? "");
  const containers = new Set<Element>();
  root.querySelectorAll("p,div").forEach((p) => { if (msoOf(p) && p.parentElement) containers.add(p.parentElement); });
  containers.forEach((container) => {
    const kids = Array.from(container.children);
    let stack: { level: number; list: Element; lastLi: Element | null; id: string }[] = [];
    for (const el of kids) {
      const m = /^(P|DIV)$/.test(el.tagName) ? msoOf(el) : null;
      if (!m) { stack = []; continue; }
      const level = +m[2], id = m[1];
      const marker = el.querySelector('[style*="mso-list:Ignore" i],[style*="mso-list: Ignore" i]');
      const markerText = (marker?.textContent ?? "").replace(/[\u00a0\s]/g, "");
      if (marker) { let host: Element | null = marker.parentElement; marker.remove(); while (host && host !== el && !host.textContent?.trim() && !host.querySelector("img")) { const up: Element | null = host.parentElement; host.remove(); host = up; } }
      const kind = classifyMarker(markerText);
      const mk = () => { const l = doc.createElement(kind.ordered ? "ol" : "ul"); applyKind(l, kind); return l; };
      while (stack.length && stack[stack.length - 1].level > level) stack.pop();
      let top = stack[stack.length - 1];
      if (!top || (top.level === level && level === 1 && top.id !== id)) {
        const l = mk(); container.insertBefore(l, el); stack = []; top = { level, list: l, lastLi: null, id }; stack.push(top);
      } else if (top.level < level) {
        if (!top.lastLi) { const li0 = doc.createElement("li"); li0.appendChild(doc.createElement("p")); top.list.appendChild(li0); top.lastLi = li0; }
        const l = mk(); top.lastLi.appendChild(l); top = { level, list: l, lastLi: null, id }; stack.push(top);
      }
      const li = doc.createElement("li");
      const p = doc.createElement("p");
      const st = parseStyle(el.getAttribute("style"));
      for (const k of ["margin-left", "text-indent", "mso-list", "tab-stops"]) delete st[k];
      p.setAttribute("style", stringifyStyle(st));
      while (el.firstChild) p.appendChild(el.firstChild);
      li.appendChild(p);
      top.list.appendChild(li); top.lastLi = li;
      if (kind.start && kind.start !== 1 && top.list.children.length === 1) top.list.setAttribute("start", String(kind.start));
      el.remove();
      ctx.notes.push({ category: "lists", detail: "Word mso-list paragraphs rebuilt as nested lists" });
    }
  });
}
type Kind = { ordered: boolean; style: string | null; start: number | null };
function applyKind(l: Element, k: Kind) { if (k.style && k.style !== "decimal" && k.style !== "disc") { l.setAttribute("data-ue-list-style", k.style); } }
function classifyMarker(t: string): Kind {
  if (!t) return { ordered: false, style: null, start: null };
  const bullets = /^[·•●▪‣⁃◦∙oO§Ø\-–*]$/;
  if (bullets.test(t)) return { ordered: false, style: /^[oO◦]$/.test(t) ? "circle" : /^[§▪]$/.test(t) ? "square" : "disc", start: null };
  let m = t.match(/^\(?(\d+)[.)]?$/); if (m) return { ordered: true, style: "decimal", start: +m[1] };
  m = t.match(/^\(?([ivxlcdm]+)[.)]$/); if (m && (m[1].length > 1 || /[ivx]/.test(m[1]) && false)) return { ordered: true, style: "lower-roman", start: romanToInt(m[1]) };
  m = t.match(/^\(?([IVXLCDM]+)[.)]$/); if (m && m[1].length > 1) return { ordered: true, style: "upper-roman", start: romanToInt(m[1]) };
  m = t.match(/^\(?([a-z])[.)]$/); if (m) return { ordered: true, style: "lower-alpha", start: m[1].charCodeAt(0) - 96 };
  m = t.match(/^\(?([A-Z])[.)]$/); if (m) return { ordered: true, style: "upper-alpha", start: m[1].charCodeAt(0) - 64 };
  return { ordered: false, style: null, start: null };
}
function romanToInt(s: string): number {
  const v: any = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }; let n = 0; const a = s.toLowerCase();
  for (let i = 0; i < a.length; i++) { const c = v[a[i]], nx = v[a[i + 1]] ?? 0; n += c < nx ? -c : c; } return n;
}

/** Excel writes blank cells as a single non-breaking space: make them really empty so typing does not start after a stray space. */
export function emptyBlankCells(root: Element) {
  root.querySelectorAll("td,th").forEach((c) => { if (!c.children.length && /^[\s\u00a0]*$/.test(c.textContent ?? "")) c.textContent = ""; });
}

const TEXT_LINK = /\b(?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]]|[^\s@<>()"',;:]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
/** Turn web and email addresses in pasted text into links. Existing links and code are left alone. */
export function linkifyText(root: Element) {
  const doc = root.ownerDocument as Document; const w = doc.createTreeWalker(root, 4 /* SHOW_TEXT */); const texts: Text[] = [];
  while (w.nextNode()) { const t = w.currentNode as Text; if (/@|www\.|https?:/i.test(t.data) && t.data.length < 20_000 && !t.parentElement?.closest("a,code,pre,[data-mention-id],[data-ue-embed]")) texts.push(t); }
  for (const t of texts) {
    const parts: (string | Element)[] = []; let last = 0;
    for (const m of t.data.matchAll(TEXT_LINK)) {
      const a = doc.createElement("a"); a.setAttribute("href", /^https?:/i.test(m[0]) ? m[0] : /^www\./i.test(m[0]) ? "https://" + m[0] : "mailto:" + m[0]); a.textContent = m[0];
      parts.push(t.data.slice(last, m.index), a); last = m.index! + m[0].length;
    }
    if (parts.length) t.replaceWith(...parts, t.data.slice(last));
  }
}

/** A link card is a block: take it out of the paragraph around it, splitting the paragraph so both halves keep their formatting. */
export function liftEmbeds(root: Element) {
  root.querySelectorAll("[data-ue-embed]").forEach((el) => {
    for (let p = el.parentElement; p && p !== root && !/^(DIV|TD|TH|LI|BLOCKQUOTE|BODY)$/.test(p.tagName); p = el.parentElement) {
      const rest = p.cloneNode(false) as Element; while (el.nextSibling) rest.appendChild(el.nextSibling);
      p.after(el); if (rest.childNodes.length) el.after(rest); if (!p.childNodes.length) p.remove();
    }
  });
}
/** Images: local file paths / cid cannot be read; report rather than silently drop. */
export function handleImages(root: Element, ctx: Ctx) {
  root.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (/^file:|^[a-z]:\\|^\\\\/i.test(src)) {
      note(ctx.unavailable, "image", "Image references a local file path the browser cannot read. Use direct DOCX/file import to keep images.");
      img.remove();
    } else if (/^cid:/i.test(src)) {
      note(ctx.unavailable, "image", "Image uses a cid: reference; the attachment was not part of the clipboard.");
      img.remove();
    } else if (!src) img.remove();
  });
}

const LEGACY_ATTRS = ["class", "width", "height", "valign", "border", "cellpadding", "cellspacing", "bgcolor", "align", "x:num", "x:fmla", "x:str", "sdval", "sdnum", "data-sheets-value", "data-sheets-formula", "lang"];
/** Remove presentational attributes after their meaning has been moved into inline styles / schema attrs. */
export function stripConsumedAttributes(root: Element) {
  root.querySelectorAll("*").forEach((el) => {
    for (const a of LEGACY_ATTRS) if (!(a === "width" || a === "height") || el.tagName !== "IMG") el.removeAttribute(a);
    for (const a of Array.from(el.attributes)) if (/^(aria-|role$|id$|xmlns)/i.test(a.name)) el.removeAttribute(a.name);
  });
}
