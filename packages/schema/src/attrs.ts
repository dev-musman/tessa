import { parseStyle, stringifyStyle, normalizeColor, firstColor } from "@dev-usma-07/sanitization";

/** Block-level formatting carried by paragraphs, headings and list-item paragraphs. */
export const blockAttrSpec = {
  align: { default: null as string | null },
  marginLeft: { default: null as string | null },
  textIndent: { default: null as string | null },
  lineHeight: { default: null as string | null },
  marginTop: { default: null as string | null },
  marginBottom: { default: null as string | null },
  dir: { default: null as string | null },
  background: { default: null as string | null },
};

const meaningful = (v?: string) => (v && v !== "general" && v !== "auto" && v !== "normal" && v !== "inherit" ? v : null);
const zero = (v: string | null) => (v && /^0(\.0+)?(px|pt|cm|mm|in|em)?$/.test(v) ? null : v);

export function blockAttrsFromDom(dom: HTMLElement): Record<string, string | null> {
  const s = parseStyle(dom.getAttribute("style"));
  const align = meaningful(s["text-align"] ?? dom.getAttribute("align") ?? undefined);
  const bg = s["background-color"] ?? s["background"];
  return {
    align: align && ["left", "right", "center", "justify"].includes(align) ? align : null,
    marginLeft: zero(meaningful(s["margin-left"]) ?? null),
    textIndent: zero(meaningful(s["text-indent"]) ?? null),
    lineHeight: meaningful(s["line-height"]) ?? null,
    marginTop: zero(meaningful(s["margin-top"]) ?? null),
    marginBottom: zero(meaningful(s["margin-bottom"]) ?? null),
    dir: dom.getAttribute("dir") === "rtl" || s["direction"] === "rtl" ? "rtl" : dom.getAttribute("dir") === "ltr" ? "ltr" : null,
    background: bg && !/^(none|transparent|auto)$/i.test(bg) ? firstColor(bg) : null,
  };
}

export function blockStyle(a: Record<string, any>): string {
  return stringifyStyle({
    "text-align": a.align, "margin-left": a.marginLeft, "text-indent": a.textIndent, "line-height": a.lineHeight,
    "margin-top": a.marginTop, "margin-bottom": a.marginBottom, "background-color": a.background,
  });
}

export function blockDomAttrs(a: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  const st = blockStyle(a);
  if (st) out.style = st;
  if (a.dir) out.dir = a.dir;
  return out;
}

export const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

/** Expand `border` shorthands into per-side strings (empty string = none). */
export function borderAttrsFromStyle(s: Record<string, string>): Record<string, string | null> {
  const res: Record<string, string | null> = { borderTop: null, borderRight: null, borderBottom: null, borderLeft: null };
  const norm = (v: string) => {
    const t = v.trim();
    if (!t) return null;
    if (/^(none|hidden)$/i.test(t) || /(^|\s)(none|hidden)(\s|$)/i.test(t) || /^0(px|pt)?(\s|$)/.test(t)) return "none";
    return t.replace(/windowtext/gi, "#000000").replace(/rgba?\([^)]*\)/gi, (m) => normalizeColor(m));
  };
  if (s["border"]) for (const k of Object.keys(res)) res[k] = norm(s["border"]);
  for (const side of SIDES) {
    const v = s["border-" + side.toLowerCase()];
    if (v) res["border" + side] = norm(v);
    const w = s[`border-${side.toLowerCase()}-width`], st = s[`border-${side.toLowerCase()}-style`], c = s[`border-${side.toLowerCase()}-color`];
    if (w || st || c) {
      const prev = res["border" + side] && res["border" + side] !== "none" ? res["border" + side] : "";
      const parts = [w, st, c].filter(Boolean).join(" ");
      res["border" + side] = norm(parts || (prev as string));
    }
  }
  return res;
}
