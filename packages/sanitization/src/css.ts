/** CSS helpers: tolerant declaration parser and a safety allowlist. */

export function parseStyle(style: string | null | undefined, keepImportant = false): Record<string, string> {
  const out: Record<string, string> = {};
  if (!style) return out;
  // split on ; not inside parentheses/quotes
  let depth = 0, quote = "", cur = "";
  const parts: string[] = [];
  for (const ch of style) {
    if (quote) { cur += ch; if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  parts.push(cur);
  for (const p of parts) {
    const i = p.indexOf(":");
    if (i < 1) continue;
    const k = p.slice(0, i).trim().toLowerCase();
    const v = p.slice(i + 1).replace(keepImportant ? /\s*!\s*important\s*$/i : /!\s*important\s*$/i, keepImportant ? " !important" : "").trim();
    if (k && v) out[k] = v;
  }
  return out;
}

export function stringifyStyle(s: Record<string, string | null | undefined>): string {
  return Object.entries(s).filter(([, v]) => v != null && v !== "").map(([k, v]) => `${k}:${v}`).join(";");
}

const SAFE_PROPS = new Set([
  "color", "background", "background-color", "font", "font-family", "font-size", "font-style", "font-weight",
  "font-variant", "text-align", "text-decoration", "text-decoration-line", "text-decoration-style", "text-decoration-color",
  "text-indent", "text-transform", "line-height", "letter-spacing", "word-spacing", "white-space", "word-break",
  "overflow-wrap", "vertical-align", "direction", "unicode-bidi", "width", "height", "min-width", "min-height",
  "max-width", "max-height", "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-color", "border-style", "border-width",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-collapse", "border-spacing", "border-radius", "table-layout", "list-style", "list-style-type",
  "display", "float", "text-wrap", "caption-side", "empty-cells", "overflow",
]);

const BAD_VALUE = /url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding|\\|<|>|\/\*/i;
const DISPLAY_OK = new Set(["block", "inline", "inline-block", "table", "table-cell", "table-row", "table-row-group", "table-header-group", "table-footer-group", "table-column", "table-column-group", "inline-table", "none", "list-item"]);

export type CssPolicy = {
  /** keep a safe subset of mso-* declarations (Outlook) */ allowMso?: boolean;
  /** allow url() values when every url passes this check (default: reject all url()) */ urlOk?: (url: string) => boolean;
  /** extra properties beyond the rich-text allowlist */ extraProps?: Set<string>;
};
export const MSO_SAFE = new Set(["mso-line-height-rule", "mso-table-lspace", "mso-table-rspace", "mso-hide", "mso-padding-alt", "mso-text-raise", "mso-font-alt", "mso-border-alt", "mso-margin-top-alt", "mso-margin-bottom-alt", "mso-para-margin", "mso-ansi-font-size", "mso-ansi-font-style", "mso-ansi-font-weight", "mso-color-alt", "mso-element", "mso-element-frame-width", "mso-height-rule", "mso-width-percent", "mso-line-height-alt", "mso-layout-grid-align", "mso-text-indent-alt", "mso-spacerun", "mso-style-priority", "mso-style-type", "mso-style-name", "mso-style-noshow", "mso-fareast-font-family", "mso-bidi-font-family", "mso-fareast-language", "mso-bidi-language", "mso-bidi-font-size", "mso-highlight", "mso-list", "mso-number-format"]);
export const EMAIL_EXTRA_PROPS = new Set(["opacity", "box-shadow", "text-shadow", "background-image", "background-repeat", "background-position", "background-size", "background-clip", "background-origin", "background-attachment", "outline", "outline-color", "outline-style", "outline-width", "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius", "box-sizing", "visibility", "clear", "list-style-position", "overflow-x", "overflow-y", "word-wrap", "text-overflow", "font-stretch", "font-kerning", "-webkit-text-size-adjust", "-ms-text-size-adjust", "-webkit-font-smoothing", "-moz-osx-font-smoothing", "mso-line-height-rule", "text-size-adjust", "object-fit", "aspect-ratio", "page-break-before", "page-break-after", "page-break-inside", "break-before", "break-after", "break-inside", "zoom", "table-layout", "flex", "display"]);
export type CssRejection = { property: string; value: string; reason: string };

/** Filter declarations; returns safe map plus rejections (never silent). */
export function filterStyle(style: Record<string, string>, policy: CssPolicy = {}): { safe: Record<string, string>; rejected: CssRejection[] } {
  const safe: Record<string, string> = {};
  const rejected: CssRejection[] = [];
  for (const [k, rawV] of Object.entries(style)) {
    const imp = /\s*!important\s*$/i.test(rawV); const v = imp ? rawV.replace(/\s*!important\s*$/i, "") : rawV;
    const extra = policy.extraProps?.has(k) ?? false;
    if (k.startsWith("mso-") && policy.allowMso && MSO_SAFE.has(k)) { if (/[<>\\]|url\s*\(|expression|javascript:/i.test(v)) { rejected.push({ property: k, value: v, reason: "unsafe-value" }); continue; } safe[k] = imp ? v + " !important" : v; continue; }
    if ((k.startsWith("mso-") || k.startsWith("-")) && !extra) { rejected.push({ property: k, value: v, reason: "vendor-specific" }); continue; }
    if (!SAFE_PROPS.has(k) && !extra) { rejected.push({ property: k, value: v, reason: "property-not-allowed" }); continue; }
    const hasUrl = /url\s*\(/i.test(v);
    if (hasUrl) {
      const urls = [...v.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)].map((m) => m[2]);
      if (!policy.urlOk || !urls.length || !urls.every((u) => policy.urlOk!(u))) { rejected.push({ property: k, value: v, reason: "unsafe-value" }); continue; }
      if (/expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding|[<>]|\/\*/i.test(v.replace(/url\([^)]*\)/gi, ""))) { rejected.push({ property: k, value: v, reason: "unsafe-value" }); continue; }
    } else if (BAD_VALUE.test(v)) { rejected.push({ property: k, value: v, reason: "unsafe-value" }); continue; }
    if (k === "display" && !DISPLAY_OK.has(v)) { rejected.push({ property: k, value: v, reason: "display-not-allowed" }); continue; }
    safe[k] = imp ? v + " !important" : v;
  }
  return { safe, rejected };
}

/** Normalize colour tokens: windowtext/rgb() -> hex where possible. */
export function normalizeColor(c: string): string {
  const v = c.trim().toLowerCase();
  if (v === "windowtext") return "#000000";
  if (v === "window") return "#ffffff";
  const m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/);
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return "transparent";
    return "#" + [m[1], m[2], m[3]].map((n) => Math.min(255, +n).toString(16).padStart(2, "0")).join("");
  }
  const h3 = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/);
  if (h3) return `#${h3[1]}${h3[1]}${h3[2]}${h3[2]}${h3[3]}${h3[3]}`;
  return v;
}

const URL_OK = /^(https?:|mailto:|tel:|#|\/|\.\/|\.\.\/)/i;
const DATA_IMG = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
/** Policy for url() inside CSS: remote http(s), raster data URIs and cid: only. Never javascript:/vbscript:/data:text. */
export const cssUrlOk = (u: string) => { const t = u.trim().replace(/[\u0000-\u001f]/g, ""); return /^(https?:\/\/|cid:)/i.test(t) || DATA_IMG.test(t); };

export type UrlPolicyKind = "link" | "image";
export function isSafeUrl(url: string, kind: UrlPolicyKind): boolean {
  const u = url.replace(/[\u0000-\u001f\s]+/g, "").trim();
  if (!u) return false;
  if (kind === "image") return DATA_IMG.test(url.trim()) || /^(https?:|blob:|cid:|\/|\.\/|\.\.\/)/i.test(u) || (!/^[a-z][a-z0-9+.-]*:/i.test(u));
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return URL_OK.test(u);
  return true; // relative reference
}

/** First colour token of a `background` value; keeps rgb()/hsl() functions intact (they contain spaces). */
export function firstColor(v: string): string {
  const t = v.trim();
  const fn = /^(?:rgba?|hsla?)\([^)]*\)/i.exec(t);
  return normalizeColor(fn ? fn[0] : t.split(/\s+/)[0]);
}
