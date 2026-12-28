import createDOMPurify from "dompurify";
import { filterStyle, parseStyle, stringifyStyle, isSafeUrl, cssUrlOk, parseCss, stringifyCss, EMAIL_EXTRA_PROPS, type CssNode, type Removal } from "@dev-usma-07/sanitization";

export class FidelityError extends Error {
  constructor(public code: "LIMIT_EXCEEDED" | "INVALID_INPUT", message: string) { super(message); this.name = "FidelityError"; }
}
export type FidelityLimits = { maxBytes: number; maxNodes: number; maxDepth: number };
export const DEFAULT_LIMITS: FidelityLimits = { maxBytes: 5 * 1024 * 1024, maxNodes: 250_000, maxDepth: 256 };

export type FidelityReport = {
  removed: Removal[];
  /** Outlook conditional comments kept (inert, tokenised and validated) */ conditionalComments: number;
  styleBlocks: number; styleRulesDropped: number;
  /** remote http(s) resources referenced; stored but never fetched by the editor unless the host allows */ remoteResources: string[];
  vmlElements: number; unsupported: string[];
};
export type FidelityOptions = { limits?: Partial<FidelityLimits>; win?: Window & typeof globalThis };

const TAGS = ["html", "head", "body", "title", "meta", "style", "a", "abbr", "address", "article", "aside", "b", "big", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i", "img", "ins", "kbd", "li", "main", "mark", "nav", "ol", "p", "pre", "q", "s", "samp", "section", "small", "span", "strike", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "tt", "u", "ul", "var", "wbr"];
const ATTRS = ["align", "alt", "background", "bgcolor", "border", "bordercolor", "cellpadding", "cellspacing", "charset", "class", "color", "colspan", "content", "dir", "face", "height", "href", "http-equiv", "id", "lang", "name", "nowrap", "rel", "role", "rowspan", "size", "src", "style", "target", "title", "type", "valign", "width", "start", "span", "scope", "headers", "abbr", "hspace", "vspace", "marginwidth", "marginheight", "leftmargin", "topmargin", "link", "vlink", "alink", "text", "summary", "valuetype", "clear", "compact", "noshade", "usemap", "xmlns", "xml:lang"];
const URI_RE = /^(?:(?:https?|mailto|tel|cid):|data:image\/(?:png|jpe?g|gif|webp);base64,|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;
const XMLNS_OK = /^(?:urn:schemas-microsoft-com:[a-z:]+|http:\/\/www\.w3\.org\/(?:1999\/xhtml|TR\/REC-html40|2000\/svg)|http:\/\/schemas\.microsoft\.com\/[\w/.]+)$/i;

export const cssPolicy = { allowMso: true, urlOk: cssUrlOk, extraProps: EMAIL_EXTRA_PROPS };

// --- Conditional comment handling ------------------------------------------------------------------------------------
const CC_ALLOWED_TAGS = new Set(["table", "tbody", "thead", "tfoot", "tr", "td", "th", "col", "colgroup", "div", "p", "span", "a", "img", "br", "center", "font", "b", "i", "u", "strong", "em", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "hr", "style", "xml", "noscript"]);
const CC_PREFIXES = ["v:", "o:", "w:", "x:", "m:", "p:"];
const CC_TAG_OK = (n: string) => CC_ALLOWED_TAGS.has(n) || CC_PREFIXES.some((p) => n.startsWith(p));
const CC_ATTR_BAD = /^(on|formaction|srcdoc|ping|action)/i;
const COND_OK = /^[\w\s!&|()<>=.,-]+$/;
const TAG_RE = /<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`]+))?)*)\s*(\/?)>/g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;

/** Tokenise + validate the *inside* of a conditional comment without building a DOM (Outlook content is often unbalanced). */
export function sanitizeConditionalContent(raw: string, removed: Removal[]): { html: string; vml: number } {
  let vml = 0;
  let s = raw.replace(/<(script|iframe|object|embed|applet|form|frame|frameset|base|link|meta)\b[\s\S]*?<\/\1\s*>/gi, (_m, t) => { removed.push({ kind: "element", name: String(t).toLowerCase(), reason: "removed-in-conditional-comment" }); return ""; });
  let out = ""; let last = 0; let m: RegExpExecArray | null; TAG_RE.lastIndex = 0;
  const esc = (t: string) => t.replace(/<!--|--!?>|-->/g, (x) => x.replace(/</g, "&lt;").replace(/>/g, "&gt;")).replace(/</g, "&lt;");
  // `style` content is plain text that must be CSS-sanitised
  while ((m = TAG_RE.exec(s))) {
    out += esc(s.slice(last, m.index)); last = m.index + m[0].length;
    const close = m[1] === "/", name = m[2].toLowerCase();
    if (!CC_TAG_OK(name)) { removed.push({ kind: "element", name, reason: "tag-not-allowed-in-conditional-comment" }); continue; }
    if (CC_PREFIXES.some((p) => name.startsWith(p))) vml++;
    if (close) { out += `</${name}>`; continue; }
    let attrs = ""; let am: RegExpExecArray | null; ATTR_RE.lastIndex = 0;
    while ((am = ATTR_RE.exec(m[3]))) {
      const an = am[1].toLowerCase(); let av = am[2] ?? am[3] ?? am[4] ?? "";
      if (CC_ATTR_BAD.test(an) || !/^[a-z][\w:.-]*$/.test(an)) { removed.push({ kind: "attribute", name: an, reason: "unsafe-attribute-in-conditional-comment" }); continue; }
      if (an === "style") { const f = filterStyle(parseStyle(av), cssPolicy); av = stringifyStyle(f.safe); f.rejected.forEach((r) => removed.push({ kind: "css", name: r.property, detail: r.value, reason: r.reason })); }
      else if (["href", "src", "background", "xlink:href"].includes(an) && !(isSafeUrl(av, an === "href" ? "link" : "image"))) { removed.push({ kind: "url", name: an, detail: av.slice(0, 60), reason: "unsafe-scheme" }); continue; }
      else if (an === "fillcolor" || an === "strokecolor" || an === "color") { /* plain values */ }
      else if (/^(?:javascript|vbscript|data):/i.test(av.trim())) { removed.push({ kind: "url", name: an, reason: "unsafe-scheme" }); continue; }
      attrs += ` ${an}="${av.replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`;
    }
    out += `<${name}${attrs}${m[4] ? " /" : ""}>`;
  }
  out += esc(s.slice(last));
  // sanitise <style> bodies kept inside the comment
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_x, a, body, c) => `${a}${sanitizeCssText(body.replace(/&lt;/g, "<"), removed).css}${c}`);
  s = out; return { html: s, vml };
}

export function sanitizeCssText(css: string, removed: Removal[]): { css: string; dropped: number } {
  let dropped = 0;
  const walk = (nodes: CssNode[], inMedia: boolean): CssNode[] => {
    const res: CssNode[] = [];
    for (const n of nodes) {
      if (n.type === "rule") {
        if (/[\\<>]|expression|javascript:/i.test(n.selector)) { dropped++; removed.push({ kind: "css", name: "selector", detail: n.selector.slice(0, 60), reason: "unsafe-selector" }); continue; }
        const f = filterStyle(n.decl, cssPolicy); f.rejected.forEach((r) => removed.push({ kind: "css", name: r.property, detail: r.value.slice(0, 60), reason: r.reason }));
        res.push({ ...n, decl: f.safe }); continue;
      }
      if (n.name === "media" && !inMedia && /^[\w\s(),:.\-\/%]*$/.test(n.prelude)) { res.push({ ...n, children: walk(n.children ?? [], true) }); continue; }
      if (n.name === "font-face") {
        const src = n.decl?.src ?? ""; const urls = [...src.matchAll(/url\(\s*["']?(.*?)["']?\s*\)/gi)].map((m) => m[1]);
        if (urls.every((u) => /^https:\/\//i.test(u) || /^data:font\//i.test(u))) { res.push({ ...n, decl: Object.fromEntries(Object.entries(n.decl ?? {}).filter(([k]) => ["font-family", "src", "font-weight", "font-style", "unicode-range", "font-display"].includes(k))) }); continue; }
      }
      if (n.name === "page") { res.push(n); continue; }
      dropped++; removed.push({ kind: "css", name: "@" + n.name, reason: n.name === "import" ? "external-stylesheet" : "at-rule-not-allowed" });
    }
    return res;
  };
  return { css: stringifyCss(walk(parseCss(css), false)), dropped };
}

/** Pre-parse: replace conditional comments by placeholders (<meta> so they survive in <head> as well). */
function extractConditionals(html: string, nonce: string, store: { kind: string; cond?: string; html?: string }[], removed: Removal[], rep: { vml: number }): string {
  const ph = (i: number) => `<meta data-ue-cc-${nonce}="${i}">`;
  const push = (e: { kind: string; cond?: string; html?: string }) => store.push(e) - 1;
  let s = html.replace(/<!--\[if([^\]]*)\]><!-->/gi, (_m, cond) => (COND_OK.test(cond) ? ph(push({ kind: "open", cond: cond.trim() })) : ""));
  s = s.replace(/<!--<!\[endif\]-->/gi, () => ph(push({ kind: "close" })));
  s = s.replace(/<!--\[if([^\]]*)\]>([\s\S]*?)<!\[endif\]-->/gi, (_m, cond, body) => {
    if (!COND_OK.test(cond)) return "";
    const r = sanitizeConditionalContent(body, removed); rep.vml += r.vml;
    return ph(push({ kind: "hidden", cond: cond.trim(), html: r.html }));
  });
  return s;
}
function restoreConditionals(doc: Document, nonce: string, store: { kind: string; cond?: string; html?: string }[]): number {
  let n = 0; const attr = `data-ue-cc-${nonce}`;
  doc.querySelectorAll(`meta[${attr}]`).forEach((m) => {
    const e = store[+(m.getAttribute(attr) ?? -1)]; if (!e) { m.remove(); return; }
    const data = e.kind === "open" ? `[if${e.cond ? " " + e.cond : ""}]><!` : e.kind === "close" ? `<![endif]` : `[if ${e.cond}]>${e.html}<![endif]`;
    m.replaceWith(doc.createComment(data)); n++;
  });
  return n;
}

/** Outlook conditional comments render as DOM Comment nodes; the open/close "revealed" forms differ from the hidden form on serialisation. */
export function serializeComment(data: string): string {
  if (data === "<![endif]") return "<!--<![endif]-->";
  if (/^\[if[^\]]*\]><!$/.test(data)) return `<!--${data}-->`;
  return `<!--${data}-->`;
}

export type SanitizedParts = { doc: Document; doctype: string | null; report: FidelityReport };

export function sanitizeFidelityHtml(input: string, opts: FidelityOptions = {}): SanitizedParts {
  const win: Window & typeof globalThis = opts.win ?? (globalThis as any).window;
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  if (typeof input !== "string") throw new FidelityError("INVALID_INPUT", "HTML must be a string");
  if (new Blob([input]).size > limits.maxBytes) throw new FidelityError("LIMIT_EXCEEDED", `HTML larger than ${limits.maxBytes} bytes`);
  const removed: Removal[] = []; const rep = { vml: 0 };
  const report: FidelityReport = { removed, conditionalComments: 0, styleBlocks: 0, styleRulesDropped: 0, remoteResources: [], vmlElements: 0, unsupported: [] };
  const dt = /^\s*(<!DOCTYPE[^>]*>)/i.exec(input)?.[1] ?? null;
  const doctype = dt && /^<!DOCTYPE\s+html(\s+PUBLIC\s+"[^"<>]*"(\s+"[^"<>]*")?)?\s*>$/i.test(dt) ? dt : null;
  const nonce = Math.random().toString(36).slice(2, 10);
  const store: { kind: string; cond?: string; html?: string }[] = [];
  const pre = extractConditionals(input, nonce, store, removed, rep);

  const purify = createDOMPurify(win);
  purify.addHook("uponSanitizeElement", ((_n: Element, data: any) => { if (data.tagName && !data.allowedTags[data.tagName] && data.tagName !== "#text" && data.tagName !== "#comment") removed.push({ kind: "element", name: data.tagName, reason: "tag-not-allowed" }); }) as any);
  purify.addHook("uponSanitizeAttribute", ((node: Element, data: any) => {
    const name: string = data.attrName;
    if (name.startsWith("xmlns")) { if (XMLNS_OK.test(String(data.attrValue).trim())) data.forceKeepAttr = true; else { data.keepAttr = false; removed.push({ kind: "attribute", name, reason: "unknown-namespace" }); } return; }
    if (name === `data-ue-cc-${nonce}`) { data.forceKeepAttr = true; return; }
    if (name === "style") {
      const f = filterStyle(parseStyle(data.attrValue, true), cssPolicy); f.rejected.forEach((r) => removed.push({ kind: "css", name: r.property, detail: r.value.slice(0, 60), reason: r.reason }));
      for (const v of Object.values(f.safe)) for (const m of v.matchAll(/url\(\s*["']?(https?:[^"')]+)/gi)) report.remoteResources.push(m[1]);
      data.attrValue = stringifyStyle(f.safe); if (!data.attrValue) data.keepAttr = false; return;
    }
    if (name === "href" || name === "src" || name === "background") {
      const kind = name === "href" ? "link" : "image";
      if (!isSafeUrl(String(data.attrValue), kind)) { removed.push({ kind: "url", name, detail: String(data.attrValue).slice(0, 80), reason: "unsafe-scheme" }); data.keepAttr = false; return; }
      if (kind === "image" && /^https?:/i.test(String(data.attrValue).trim())) report.remoteResources.push(String(data.attrValue).trim());
    }
    void node;
  }) as any);
  purify.addHook("afterSanitizeAttributes", ((node: Element) => { if (node.tagName === "A" && node.getAttribute("target")) node.setAttribute("rel", "noopener noreferrer"); }) as any);
  let cleaned: string;
  try {
    cleaned = purify.sanitize(pre, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: [...ATTRS, `data-ue-cc-${nonce}`], WHOLE_DOCUMENT: true, ALLOW_DATA_ATTR: true, ALLOW_ARIA_ATTR: true, ALLOWED_URI_REGEXP: URI_RE, KEEP_CONTENT: true, ADD_TAGS: ["meta", "style", "title", "head", "html", "body"] }) as string;
    for (const r of purify.removed as any[]) if (r.attribute && !removed.some((x) => x.kind === "attribute" && x.name === r.attribute.name) && !/^data-ue-cc-/.test(r.attribute.name)) removed.push({ kind: "attribute", name: r.attribute.name, reason: "attribute-not-allowed" });
  } finally { purify.removeAllHooks(); }
  const doc = new win.DOMParser().parseFromString(cleaned, "text/html");

  // <style>: sanitise CSS text, enforce position (kept where authored)
  doc.querySelectorAll("style").forEach((st) => {
    report.styleBlocks++; const r = sanitizeCssText(st.textContent ?? "", removed); report.styleRulesDropped += r.dropped;
    for (const m of r.css.matchAll(/url\(\s*["']?(https?:[^"')]+)/gi)) report.remoteResources.push(m[1]);
    if (!r.css.trim()) st.remove(); else st.textContent = r.css;
  });
  doc.querySelectorAll("base").forEach((b) => b.remove());
  doc.querySelectorAll("meta[http-equiv]").forEach((m) => { const v = (m.getAttribute("http-equiv") ?? "").toLowerCase(); if (!["content-type", "x-ua-compatible", "content-language"].includes(v)) { removed.push({ kind: "element", name: "meta http-equiv=" + v, reason: "not-allowed" }); m.remove(); } });
  doc.querySelectorAll("link, script, form, input, button, select, textarea, iframe, object, embed, svg, math, video, audio, canvas").forEach((e) => { report.unsupported.push(e.tagName.toLowerCase()); e.remove(); });
  report.conditionalComments = restoreConditionals(doc, nonce, store);
  report.vmlElements = rep.vml; report.remoteResources = [...new Set(report.remoteResources)];

  // limits
  let nodes = 0, maxDepth = 0;
  const walk = (el: Element, d: number) => { nodes++; if (nodes > limits.maxNodes) throw new FidelityError("LIMIT_EXCEEDED", "Document has too many nodes"); if (d > maxDepth) maxDepth = d; if (d > limits.maxDepth) throw new FidelityError("LIMIT_EXCEEDED", "Document nesting is too deep"); for (const c of Array.from(el.children)) walk(c, d + 1); };
  walk(doc.documentElement, 0);
  return { doc, doctype, report };
}
