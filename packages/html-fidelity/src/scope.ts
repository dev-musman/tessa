import { parseCss, stringifyCss, type CssNode } from "@dev-usma-07/sanitization";

/** Prefix every selector with `scope`; html/body/:root map to the scope itself, so imported styles cannot leak into the host page. */
export function scopeCss(css: string, scope: string): string {
  const mapSel = (sel: string) => {
    const s = sel.trim(); if (!s) return "";
    if (/^(html|body|:root)$/i.test(s)) return scope;
    return `${scope} ${s.replace(/^(html|body|:root)\s+/i, "")}`;
  };
  const walk = (nodes: CssNode[]): CssNode[] => nodes.flatMap((n): CssNode[] => {
    if (n.type === "rule") return [{ ...n, selector: n.selector.split(",").map(mapSel).filter(Boolean).join(",") }];
    if (n.name === "media" || n.name === "supports") return [{ ...n, children: walk(n.children ?? []) }];
    return [n]; // @font-face / @page are global by nature
  });
  return stringifyCss(walk(parseCss(css)));
}
