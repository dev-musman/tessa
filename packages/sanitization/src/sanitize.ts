import createDOMPurify from "dompurify";
import { filterStyle, isSafeUrl, parseStyle, stringifyStyle } from "./css";

export type Removal = { kind: "element" | "attribute" | "css" | "url"; name: string; detail?: string; reason: string };
export type SanitizeResult = { html: string; removed: Removal[] };

const ALLOWED_TAGS = [
  "a", "abbr", "b", "blockquote", "br", "caption", "code", "col", "colgroup", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
  "hr", "i", "img", "li", "ol", "p", "pre", "s", "span", "strike", "strong", "sub", "sup", "table", "tbody", "td", "tfoot",
  "th", "thead", "tr", "u", "ul", "font", "del", "ins", "mark", "small", "center", "video", "audio",
];
const ALLOWED_ATTR = [
  "href", "title", "target", "rel", "src", "alt", "width", "height", "style", "colspan", "rowspan", "align", "valign", "dir",
  "lang", "start", "type", "class", "bgcolor", "color", "face", "size", "border", "cellpadding", "cellspacing", "span",
  "data-colwidth", "data-ue-formula", "data-ue-value", "data-sheets-value", "data-sheets-formula", "x:num", "x:fmla", "id",
  "data-ue-list-style", "data-mention-id", "data-mention-type", "data-mention-trigger", "data-mention-url", "data-mention-meta", "data-mention-status", "data-asset-id", "data-ue-attachment", "data-ue-embed", "data-ue-align", "data-name", "data-size", "data-mime", "download",
  "data-ue-task", "data-ue-comment", "data-ue-suggest", "data-ue-id", "data-ue-author", "data-ue-at", "data-ue-gallery", "data-language", "data-ue-math", "data-ue-display", "data-ue-more", "data-ue-more-label", "data-ue-more-open", "controls", "preload",
];

/** Sanitise an HTML string using DOMPurify with additional CSS/URL policy. Works in browsers and jsdom. */
export const MAX_NESTING_DEPTH = 100;
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const IMPLIED = new Set(["li", "p", "td", "th", "tr", "dt", "dd", "option"]);
/**
 * Resource limit: element nesting deeper than maxDepth is flattened (the over-deep tags are dropped, their content kept) BEFORE parsing,
 * because recursive parsers/serialisers downstream overflow the stack on pathological input. Linear time, no DOM needed.
 * Returns the number of tags removed so the caller can report it.
 */
export function limitNesting(html: string, maxDepth = MAX_NESTING_DEPTH): { html: string; dropped: number } {
  if (html.length < maxDepth * 3) return { html, dropped: 0 };
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*?(\/?)>/g;
  const stack: { tag: string; keep: boolean }[] = []; let kept = 0; let out = ""; let last = 0; let dropped = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0].startsWith("<!--")) continue;
    const closing = m[1] === "/", tag = m[2].toLowerCase();
    if (VOID.has(tag) || m[3] === "/") continue;
    if (closing) {
      let i = stack.length - 1; while (i >= 0 && stack[i].tag !== tag) i--;
      if (i < 0) continue;
      const target = stack[i]; while (stack.length > i) { if (stack.pop()!.keep) kept--; } // closes everything above as well
      if (!target.keep) { out += html.slice(last, m.index); last = m.index + m[0].length; dropped++; }
    } else {
      if (IMPLIED.has(tag) && stack.length && stack[stack.length - 1].tag === tag && stack.pop()!.keep) kept--;
      const keep = kept < maxDepth; if (keep) kept++;
      stack.push({ tag, keep });
      if (!keep) { out += html.slice(last, m.index); last = m.index + m[0].length; dropped++; }
    }
  }
  return dropped ? { html: out + html.slice(last), dropped } : { html, dropped: 0 };
}

export function createSanitizer(win: Window & typeof globalThis = window) {
  const purify = createDOMPurify(win);
  return function sanitizeHtml(html: string): SanitizeResult {
    const removed: Removal[] = [];
    purify.removed = [];
    const hookEl = (_n: Element, data: any) => {
      if (data.tagName && data.tagName !== "body" && !data.allowedTags[data.tagName]) removed.push({ kind: "element", name: data.tagName, reason: "tag-not-allowed" });
    };
    const hookAttr = (node: Element, data: any) => {
      const name: string = data.attrName;
      if (name === "style") {
        const { safe, rejected } = filterStyle(parseStyle(data.attrValue));
        for (const r of rejected) removed.push({ kind: "css", name: r.property, detail: r.value, reason: r.reason });
        data.attrValue = stringifyStyle(safe);
        if (!data.attrValue) data.keepAttr = false;
      } else if (name === "href" || name === "src") {
        const kind = name === "src" ? "image" : "link";
        if (!isSafeUrl(data.attrValue, kind)) {
          removed.push({ kind: "url", name, detail: String(data.attrValue).slice(0, 80), reason: "unsafe-scheme" });
          data.keepAttr = false;
        }
      }
    };
    purify.addHook("uponSanitizeElement", hookEl as any);
    purify.addHook("uponSanitizeAttribute", hookAttr as any);
    let out: string;
    const lim = limitNesting(html);
    if (lim.dropped) removed.push({ kind: "element", name: "nesting", detail: `${lim.dropped} tags beyond depth ${MAX_NESTING_DEPTH}`, reason: "nesting-too-deep" } as any);
    try {
      out = purify.sanitize(lim.html, {
        ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
        ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|blob):|data:image\/|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
        KEEP_CONTENT: true,
      }) as string;
      for (const r of purify.removed as any[]) {
        if (r.attribute && r.attribute.name !== "style" && !removed.some((x) => x.name === r.attribute.name))
          removed.push({ kind: "attribute", name: r.attribute.name, reason: "attribute-not-allowed" });
      }
    } finally {
      purify.removeHook("uponSanitizeElement");
      purify.removeHook("uponSanitizeAttribute");
    }
    return { html: out, removed };
  };
}
