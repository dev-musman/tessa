import { Schema, type NodeSpec, type MarkSpec } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";
import { parseStyle, stringifyStyle, normalizeColor, firstColor } from "@dev-usma-07/sanitization";
import { blockAttrSpec, blockAttrsFromDom, blockDomAttrs, borderAttrsFromStyle, SIDES } from "./attrs";

export * from "./attrs";
export * from "./embed";
export const SCHEMA_VERSION = 1;

export function formatBytes(n: number): string { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB"; }
const px = (v: any) => (v == null ? null : /^\d+(\.\d+)?$/.test(String(v)) ? v + "px" : String(v));
/** Shared by export (toDOM) and the editing NodeView so both render identically. */
export function imageDomAttrs(a: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = { src: a.src };
  if (a.alt != null) out.alt = a.alt;
  if (a.title) out.title = a.title;
  if (a.assetId) out["data-asset-id"] = a.assetId;
  if (a.align) out["data-ue-align"] = a.align;
  const st = stringifyStyle({ width: px(a.width), height: px(a.height), border: a.border, "border-radius": a.radius,
    ...(a.align === "center" ? { display: "block", "margin-left": "auto", "margin-right": "auto" } : a.align === "left" ? { float: "left", margin: "0 1em 0.5em 0" } : a.align === "right" ? { float: "right", margin: "0 0 0.5em 1em" } : {}) });
  if (st) out.style = st;
  return out;
}
export function mentionDomAttrs(a: Record<string, any>): Record<string, string> {
  const gone = a.status && a.status !== "active";
  return { class: "ue-mention" + (gone ? " ue-mention-" + a.status : ""), "data-mention-id": String(a.id), "data-mention-type": a.entityType, "data-mention-trigger": a.trigger ?? "@",
    ...(a.url ? { "data-mention-url": a.url } : {}), ...(gone ? { "data-mention-status": a.status } : {}), ...(a.metadata ? { "data-mention-meta": JSON.stringify(a.metadata) } : {}),
    style: "background-color:" + (gone ? "#f2f4f7" : "#e0e7ff") + ";color:" + (gone ? "#667085" : "#1d4ed8") + ";border-radius:3px;padding:0 2px" + (a.status === "deleted" ? ";text-decoration:line-through" : "") };
}
const block = (extra: Partial<NodeSpec>): NodeSpec => extra as NodeSpec;

const listStyleOf = (dom: HTMLElement): string | null => {
  const t = dom.getAttribute("data-ue-list-style") || parseStyle(dom.getAttribute("style"))["list-style-type"] || dom.getAttribute("type");
  return t ? ({ a: "lower-alpha", A: "upper-alpha", i: "lower-roman", I: "upper-roman", "1": "decimal" } as any)[t] ?? t : null;
};

const baseNodes: Record<string, NodeSpec> = {
  doc: { content: "block+" },
  paragraph: block({
    content: "inline*", group: "block", attrs: blockAttrSpec,
    parseDOM: [{ tag: "p", getAttrs: (d) => blockAttrsFromDom(d as HTMLElement) }],
    toDOM: (n) => ["p", blockDomAttrs(n.attrs), 0],
  }),
  heading: block({
    content: "inline*", group: "block", defining: true, attrs: { level: { default: 1 }, ...blockAttrSpec },
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: "h" + level, getAttrs: (d: any) => ({ level, ...blockAttrsFromDom(d) }) })),
    toDOM: (n) => ["h" + n.attrs.level, blockDomAttrs(n.attrs), 0],
  }),
  blockquote: block({
    content: "block+", group: "block", defining: true,
    parseDOM: [{ tag: "blockquote" }],
    toDOM: () => ["blockquote", { style: "margin:0 0 0 1em;padding-left:1em;border-left:3px solid #cccccc" }, 0],
  }),
  code_block: block({
    content: "text*", marks: "", group: "block", code: true, defining: true, attrs: { language: { default: null } },
    parseDOM: [{ tag: "pre", preserveWhitespace: "full", getAttrs: (d) => ({ language: (d as HTMLElement).getAttribute("data-language") || null }) }],
    toDOM: (n) => ["pre", { style: "font-family:monospace;background-color:#f5f5f5;padding:8px;white-space:pre-wrap", ...(n.attrs.language ? { "data-language": n.attrs.language } : {}) }, ["code", 0]],
  }),
  /** A row of images that wraps (a paragraph that contains only images). */
  gallery: block({
    content: "inline*", marks: "", group: "block", defining: true,
    parseDOM: [{ tag: "div[data-ue-gallery]", priority: 60 }],
    toDOM: () => ["div", { "data-ue-gallery": "1", style: "text-align:left" }, 0],
  }),
  horizontal_rule: block({ group: "block", parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] }),
  bullet_list: block({
    content: "list_item+", group: "block", attrs: { listStyle: { default: null } },
    parseDOM: [{ tag: "ul", getAttrs: (d) => ({ listStyle: listStyleOf(d as HTMLElement) }) }],
    toDOM: (n) => ["ul", n.attrs.listStyle ? { style: `list-style-type:${n.attrs.listStyle}`, "data-ue-list-style": n.attrs.listStyle } : {}, 0],
  }),
  ordered_list: block({
    content: "list_item+", group: "block", attrs: { order: { default: 1 }, listStyle: { default: null } },
    parseDOM: [{ tag: "ol", getAttrs: (d) => ({ order: (d as HTMLElement).hasAttribute("start") ? +(d as HTMLElement).getAttribute("start")! : 1, listStyle: listStyleOf(d as HTMLElement) }) }],
    toDOM: (n) => ["ol", {
      ...(n.attrs.order !== 1 ? { start: String(n.attrs.order) } : {}),
      ...(n.attrs.listStyle ? { style: `list-style-type:${n.attrs.listStyle}`, "data-ue-list-style": n.attrs.listStyle } : {}),
    }, 0],
  }),
  /** checked: null = ordinary item; true/false = checklist (task) item. Exported as <li data-ue-task="done|todo"> so it survives any HTML round trip. */
  list_item: block({
    content: "paragraph block*", defining: true, attrs: { checked: { default: null } },
    parseDOM: [{ tag: "li[data-ue-task]", priority: 60, getAttrs: (d) => ({ checked: (d as HTMLElement).getAttribute("data-ue-task") === "done" }) }, { tag: "li" }],
    toDOM: (n) => (n.attrs.checked === null ? ["li", 0] : ["li", { "data-ue-task": n.attrs.checked ? "done" : "todo", style: "list-style:none" }, 0]),
  }),
  text: { group: "inline" },
  hard_break: { inline: true, group: "inline", selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
  image: {
    inline: true, group: "inline", draggable: true,
    attrs: { src: {}, alt: { default: null }, title: { default: null }, width: { default: null }, height: { default: null },
      assetId: { default: null }, align: { default: null }, border: { default: null }, radius: { default: null }, uploadId: { default: null } },
    parseDOM: [{ tag: "img[src]", getAttrs: (d) => {
      const el = d as HTMLElement; const s = parseStyle(el.getAttribute("style"));
      // alignment: our own attribute first, then what other editors write (float, or block + auto margins)
      const fl = s["float"]; const auto = /\bauto\b/.test(s["margin"] ?? "") || (s["margin-left"] === "auto" && s["margin-right"] === "auto");
      const al = el.getAttribute("data-ue-align") || (fl === "left" || fl === "right" ? fl : s["display"] === "block" && auto ? "center" : null);
      return { src: el.getAttribute("src"), alt: el.getAttribute("alt"), title: el.getAttribute("title"),
        width: s["width"] ?? el.getAttribute("width"), height: s["height"] ?? el.getAttribute("height"),
        assetId: el.getAttribute("data-asset-id"), align: al && ["left", "center", "right"].includes(al) ? al : null,
        border: s["border"] ?? null, radius: s["border-radius"] ?? null };
    } }],
    toDOM: (n) => ["img", imageDomAttrs(n.attrs)],
  },
  mention: {
    inline: true, group: "inline", atom: true, selectable: true, draggable: false,
    attrs: { id: {}, entityType: { default: "entity" }, label: {}, url: { default: null }, trigger: { default: "@" }, status: { default: "active" }, metadata: { default: null } },
    leafText: (n) => (n.attrs.trigger ?? "@") + n.attrs.label,
    parseDOM: [{ tag: "[data-mention-id]", priority: 60, getAttrs: (d) => {
      const el = d as HTMLElement; const trig = el.getAttribute("data-mention-trigger") ?? "@";
      let label = (el.textContent ?? "").trim(); if (label.startsWith(trig)) label = label.slice(trig.length);
      let metadata = null; try { const m = el.getAttribute("data-mention-meta"); if (m) metadata = JSON.parse(m); } catch { /* ignore */ }
      return { id: el.getAttribute("data-mention-id"), entityType: el.getAttribute("data-mention-type") ?? "entity", label, trigger: trig,
        url: el.getAttribute("data-mention-url") ?? el.getAttribute("href"), status: el.getAttribute("data-mention-status") ?? "active", metadata };
    } }],
    toDOM: (n) => ["span", mentionDomAttrs(n.attrs), (n.attrs.trigger ?? "@") + n.attrs.label],
  },
  video: {
    group: "block", atom: true, selectable: true, draggable: true,
    attrs: { src: {}, title: { default: "" }, width: { default: null } },
    parseDOM: [{ tag: "video[src]", getAttrs: (d) => { const e = d as HTMLElement; return /^https:\/\//i.test(e.getAttribute("src") ?? "") ? { src: e.getAttribute("src"), title: e.getAttribute("title") ?? "", width: e.getAttribute("width") } : false; } }],
    toDOM: (n) => ["video", { src: n.attrs.src, controls: "controls", preload: "none", title: n.attrs.title || undefined, ...(n.attrs.width ? { width: String(n.attrs.width) } : {}), style: "max-width:100%;display:block" }],
  },
  audio: {
    group: "block", atom: true, selectable: true, draggable: true,
    attrs: { src: {}, title: { default: "" } },
    parseDOM: [{ tag: "audio[src]", getAttrs: (d) => { const e = d as HTMLElement; return /^https:\/\//i.test(e.getAttribute("src") ?? "") ? { src: e.getAttribute("src"), title: e.getAttribute("title") ?? "" } : false; } }],
    toDOM: (n) => ["audio", { src: n.attrs.src, controls: "controls", preload: "none", title: n.attrs.title || undefined, style: "display:block;width:100%" }],
  },
  /** Rich link card (Embedly-style): thumbnail + title linking to the page. Email-safe: only <div>/<a>/<img>/<span> with inline styles, no iframe. */
  embed: {
    group: "block", atom: true, selectable: true, draggable: true,
    attrs: { url: {}, provider: { default: "link" }, title: { default: "" }, thumbnail: { default: null } },
    leafText: (n) => (n.attrs.title ? n.attrs.title + " " : "") + n.attrs.url,
    parseDOM: [{ tag: "div[data-ue-embed]", priority: 60, getAttrs: (d) => {
      const el = d as HTMLElement; const a = el.querySelector("a"); const url = a?.getAttribute("href") ?? "";
      if (!/^https:\/\//i.test(url)) return false;
      const img = el.querySelector("img")?.getAttribute("src") ?? null;
      return { url, provider: el.getAttribute("data-ue-embed") || "link", title: el.getAttribute("data-name") ?? "", thumbnail: img && /^https:\/\//i.test(img) ? img : null };
    } }],
    toDOM: (n) => {
      let host = ""; try { host = new URL(n.attrs.url).hostname.replace(/^www\./, ""); } catch { /* keep empty */ }
      const title = n.attrs.title || host;
      return ["div", { "data-ue-embed": n.attrs.provider || "link", "data-name": n.attrs.title ?? "", style: "border:1px solid #d0d5dd;border-radius:6px;margin:8px 0;max-width:480px;overflow:hidden;background-color:#ffffff" },
        ["a", { href: n.attrs.url, target: "_blank", rel: "noopener noreferrer", style: "display:block;color:#101828;text-decoration:none" },
          ...(n.attrs.thumbnail ? [["img", { src: n.attrs.thumbnail, alt: title, width: "480", style: "display:block;width:100%;max-width:480px;height:auto;border:0" }]] : []),
          ["span", { style: "display:block;padding:8px 12px;font-family:Arial,sans-serif;font-size:14px;font-weight:bold" }, "\u25B6 " + title],
          ["span", { style: "display:block;padding:0 12px 8px;font-family:Arial,sans-serif;font-size:12px;color:#667085" }, host]]];
    },
  },
  math: {
    group: "inline", inline: true, atom: true, selectable: true,
    attrs: { latex: { default: "" }, display: { default: false } },
    parseDOM: [{ tag: "span[data-ue-math]", getAttrs: (d) => ({ latex: (d as HTMLElement).getAttribute("data-ue-math") ?? "", display: (d as HTMLElement).getAttribute("data-ue-display") === "1" }) }],
    toDOM: (n) => ["span", { "data-ue-math": n.attrs.latex, ...(n.attrs.display ? { "data-ue-display": "1" } : {}), class: "ue-math", title: n.attrs.latex }, (n.attrs.display ? "\\[" : "\\(") + n.attrs.latex + (n.attrs.display ? "\\]" : "\\)")],
  },
  attachment: {
    group: "block", atom: true, selectable: true, draggable: true,
    attrs: { assetId: { default: null }, name: { default: "file" }, size: { default: null }, mime: { default: null }, url: { default: null }, uploadId: { default: null } },
    parseDOM: [{ tag: "div[data-ue-attachment]", priority: 60, getAttrs: (d) => {
      const el = d as HTMLElement; const a = el.querySelector("a");
      return { assetId: el.getAttribute("data-asset-id"), name: el.getAttribute("data-name") ?? a?.textContent ?? "file", size: el.getAttribute("data-size") ? +el.getAttribute("data-size")! : null,
        mime: el.getAttribute("data-mime"), url: a?.getAttribute("href") ?? null };
    } }],
    toDOM: (n) => ["div", { "data-ue-attachment": "1", ...(n.attrs.assetId ? { "data-asset-id": n.attrs.assetId } : {}), "data-name": n.attrs.name, ...(n.attrs.size != null ? { "data-size": String(n.attrs.size) } : {}),
      ...(n.attrs.mime ? { "data-mime": n.attrs.mime } : {}), style: "border:1px solid #d0d5dd;border-radius:4px;padding:6px 10px;margin:4px 0;display:block;background-color:#f8fafc" },
      n.attrs.url ? ["a", { href: n.attrs.url, download: n.attrs.name }, "\u{1F4CE} " + n.attrs.name + (n.attrs.size != null ? " (" + formatBytes(n.attrs.size) + ")" : "")]
        : ["span", "\u{1F4CE} " + n.attrs.name]],
  },
};

const cellStyle = (attrs: Record<string, any>) => {
  const st: Record<string, any> = {
    "background-color": attrs.background, "vertical-align": attrs.vAlign, "text-align": attrs.hAlign, padding: attrs.padding, height: attrs.height,
  };
  for (const side of SIDES) { const b = attrs["border" + side]; st["border-" + side.toLowerCase()] = b; }
  return st;
};

function buildTableNodes(): Record<string, NodeSpec> {
  const t = tableNodes({
    tableGroup: "block", cellContent: "block+",
    cellAttributes: {
      background: {
        default: null,
        getFromDOM(dom) {
          const s = parseStyle(dom.getAttribute("style"));
          const v = s["background-color"] ?? s["background"] ?? dom.getAttribute("bgcolor");
          return v && !/^(none|transparent|auto)$/i.test(v) ? firstColor(v) : null;
        },
        setDOMAttr(v, attrs) { if (v) attrs.style = ((attrs.style as string) || "") + `background-color:${v};`; },
      },
      vAlign: {
        default: null,
        getFromDOM(dom) { const v = parseStyle(dom.getAttribute("style"))["vertical-align"] ?? dom.getAttribute("valign"); return v && ["top", "middle", "bottom"].includes(v) ? v : null; },
        setDOMAttr(v, attrs) { if (v) attrs.style = ((attrs.style as string) || "") + `vertical-align:${v};`; },
      },
      hAlign: {
        default: null,
        getFromDOM(dom) { const v = parseStyle(dom.getAttribute("style"))["text-align"] ?? dom.getAttribute("align"); return v && ["left", "center", "right", "justify"].includes(v) ? v : null; },
        setDOMAttr(v, attrs) { if (v) attrs.style = ((attrs.style as string) || "") + `text-align:${v};`; },
      },
      padding: {
        default: null,
        getFromDOM(dom) { return parseStyle(dom.getAttribute("style"))["padding"] ?? null; },
        setDOMAttr(v, attrs) { if (v) attrs.style = ((attrs.style as string) || "") + `padding:${v};`; },
      },
      height: {
        default: null,
        getFromDOM(dom) { return parseStyle(dom.getAttribute("style"))["height"] ?? null; },
        setDOMAttr(v, attrs) { if (v) attrs.style = ((attrs.style as string) || "") + `height:${v};`; },
      },
      ...Object.fromEntries(SIDES.map((side) => [
        "border" + side,
        {
          default: null,
          getFromDOM(dom: HTMLElement) {
            const st = borderAttrsFromStyle(parseStyle(dom.getAttribute("style")));
            return st["border" + side];
          },
          setDOMAttr(v: any, attrs: any) { if (v) attrs.style = ((attrs.style as string) || "") + `border-${side.toLowerCase()}:${v};`; },
        },
      ])),
      formula: {
        default: null,
        getFromDOM(dom) { return dom.getAttribute("data-ue-formula"); },
        setDOMAttr(v, attrs) { if (v) attrs["data-ue-formula"] = v; },
      },
      rawValue: {
        default: null,
        getFromDOM(dom) { return dom.getAttribute("data-ue-value"); },
        setDOMAttr(v, attrs) { if (v != null) attrs["data-ue-value"] = v; },
      },
    },
  });
  void cellStyle;
  // Override table + row with formatting attrs
  t.table = {
    ...t.table,
    attrs: { width: { default: null }, background: { default: null }, align: { default: null }, layout: { default: null }, borderCollapse: { default: "collapse" }, borderSpacing: { default: null } },
    parseDOM: [{ tag: "table", getAttrs: (d) => {
      const el = d as HTMLElement; const s = parseStyle(el.getAttribute("style"));
      const bg = s["background-color"] ?? el.getAttribute("bgcolor");
      const ml = s["margin-left"], mr = s["margin-right"];
      return {
        width: s["width"] ?? (el.getAttribute("width") ? (/%$/.test(el.getAttribute("width")!) ? el.getAttribute("width") : el.getAttribute("width") + "px") : null),
        background: bg ? normalizeColor(bg) : null,
        align: ml === "auto" && mr === "auto" ? "center" : ml === "auto" ? "right" : null,
        layout: s["table-layout"] === "fixed" ? "fixed" : null,
        borderCollapse: s["border-collapse"] === "separate" ? "separate" : "collapse",
        borderSpacing: s["border-spacing"] ?? null,
      };
    } }],
    toDOM: (n) => ["table", { style: stringifyStyle({
      "border-collapse": n.attrs.borderCollapse, "border-spacing": n.attrs.borderSpacing, width: n.attrs.width, "background-color": n.attrs.background,
      "table-layout": n.attrs.layout,
      "margin-left": n.attrs.align === "center" || n.attrs.align === "right" ? "auto" : null,
      "margin-right": n.attrs.align === "center" ? "auto" : null,
    }) }, ["tbody", 0]],
  } as NodeSpec;
  t.table_row = {
    ...t.table_row,
    attrs: { background: { default: null }, height: { default: null } },
    parseDOM: [{ tag: "tr", getAttrs: (d) => {
      const s = parseStyle((d as HTMLElement).getAttribute("style"));
      const bg = s["background-color"] ?? (d as HTMLElement).getAttribute("bgcolor");
      return { background: bg ? normalizeColor(bg) : null, height: s["height"] ?? null };
    } }],
    toDOM: (n) => { const st = stringifyStyle({ "background-color": n.attrs.background, height: n.attrs.height }); return ["tr", st ? { style: st } : {}, 0]; },
  } as NodeSpec;
  return t;
}

const tokenMark = (tag: string[]) => tag.map((t) => ({ tag: t }));

const marks: Record<string, MarkSpec> = {
  bold: { parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (d) => (parseStyle((d as HTMLElement).getAttribute("style"))["font-weight"] === "normal" ? false : null) }], toDOM: () => ["strong", 0] },
  italic: { parseDOM: tokenMark(["em", "i"]), toDOM: () => ["em", 0] },
  underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
  strike: { parseDOM: tokenMark(["s", "strike", "del"]), toDOM: () => ["s", 0] },
  sup: { excludes: "sub", parseDOM: [{ tag: "sup" }], toDOM: () => ["sup", 0] },
  sub: { excludes: "sup", parseDOM: [{ tag: "sub" }], toDOM: () => ["sub", 0] },
  code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", { style: "font-family:monospace" }, 0] },
  link: {
    attrs: { href: {}, title: { default: null }, target: { default: null } }, inclusive: false,
    parseDOM: [{ tag: "a[href]", getAttrs: (d) => ({ href: (d as HTMLElement).getAttribute("href"), title: (d as HTMLElement).getAttribute("title"), target: (d as HTMLElement).getAttribute("target") }) }],
    toDOM: (m) => ["a", { href: m.attrs.href, ...(m.attrs.title ? { title: m.attrs.title } : {}), ...(m.attrs.target ? { target: m.attrs.target, rel: "noopener noreferrer" } : {}) }, 0],
  },
  /** A comment thread anchor. The thread (messages, resolved state) lives outside the document; only the id travels with the text. */
  comment: {
    attrs: { id: {} }, inclusive: false, excludes: "",
    parseDOM: [{ tag: "span[data-ue-comment]", getAttrs: (d) => ({ id: (d as HTMLElement).getAttribute("data-ue-comment") }) }],
    toDOM: (m) => ["span", { "data-ue-comment": m.attrs.id, class: "ue-comment" }, 0],
  },
  /** A tracked change: type "add" (suggested insertion) or "del" (suggested deletion; the text stays until accepted). */
  suggestion: {
    attrs: { type: { default: "add" }, id: {}, author: { default: "" }, at: { default: "" } }, inclusive: false, excludes: "",
    parseDOM: [{ tag: "ins[data-ue-suggest]", priority: 100, getAttrs: (d) => ({ type: "add", id: (d as HTMLElement).getAttribute("data-ue-id") ?? "", author: (d as HTMLElement).getAttribute("data-ue-author") ?? "", at: (d as HTMLElement).getAttribute("data-ue-at") ?? "" }) }, { tag: "del[data-ue-suggest]", priority: 100, getAttrs: (d) => ({ type: "del", id: (d as HTMLElement).getAttribute("data-ue-id") ?? "", author: (d as HTMLElement).getAttribute("data-ue-author") ?? "", at: (d as HTMLElement).getAttribute("data-ue-at") ?? "" }) }],
    toDOM: (m) => [m.attrs.type === "del" ? "del" : "ins", { "data-ue-suggest": m.attrs.type, "data-ue-id": m.attrs.id, "data-ue-author": m.attrs.author, "data-ue-at": m.attrs.at, style: m.attrs.type === "del" ? "color:#b91c1c;text-decoration:line-through" : "color:#047857;text-decoration:underline" }, 0],
  },
  /** Collapsed "+N more" / "..." control. `extra` is the hidden text; click toggles it in the editor. */
  collapse: {
    attrs: { extra: { default: "" }, label: { default: "" }, open: { default: false } }, inclusive: false,
    parseDOM: [{ tag: "span[data-ue-more]", getAttrs: (d) => ({ extra: (d as HTMLElement).getAttribute("data-ue-more") ?? "", label: (d as HTMLElement).getAttribute("data-ue-more-label") ?? (d as HTMLElement).textContent ?? "", open: (d as HTMLElement).getAttribute("data-ue-more-open") === "1" }) }],
    toDOM: (m) => ["span", { "data-ue-more": m.attrs.extra, "data-ue-more-label": m.attrs.label, ...(m.attrs.open ? { "data-ue-more-open": "1" } : {}), class: m.attrs.open ? "ue-more ue-more-open" : "ue-more", title: m.attrs.open ? m.attrs.label : m.attrs.extra, role: "button", tabindex: "0" }, 0],
  },
  textStyle: {
    attrs: { color: { default: null }, background: { default: null }, fontFamily: { default: null }, fontSize: { default: null }, letterSpacing: { default: null }, textTransform: { default: null }, doubleUnderline: { default: null } },
    parseDOM: [{ tag: "span", getAttrs: (d) => {
      const s = parseStyle((d as HTMLElement).getAttribute("style"));
      const bg = s["background-color"] ?? s["background"];
      const a = {
        color: s["color"] ? normalizeColor(s["color"]) : null,
        background: bg && !/^(none|transparent|auto)$/i.test(bg) ? firstColor(bg) : null,
        fontFamily: s["font-family"] ?? null, fontSize: s["font-size"] ?? null, letterSpacing: s["letter-spacing"] ?? null,
        textTransform: s["text-transform"] ?? null,
        doubleUnderline: s["text-decoration-style"] === "double" ? "1" : null,
      };
      return Object.values(a).some((v) => v) ? a : false;
    } }],
    toDOM: (m) => ["span", { style: stringifyStyle({
      color: m.attrs.color, "background-color": m.attrs.background, "font-family": m.attrs.fontFamily, "font-size": m.attrs.fontSize,
      "letter-spacing": m.attrs.letterSpacing, "text-transform": m.attrs.textTransform,
      ...(m.attrs.doubleUnderline ? { "text-decoration": "underline", "text-decoration-style": "double" } : {}),
    }) }, 0],
  },
};

export const schema = new Schema({ nodes: { ...baseNodes, ...buildTableNodes() }, marks });
