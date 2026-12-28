import { parseStyle, stringifyStyle } from "./css";
import { parseCss, stringifyCss, type CssNode } from "./cssAst";

type Rule = { selector: string; decl: Record<string, string>; spec: number; order: number };

function specificity(sel: string): number {
  const s = sel.replace(/:not\(([^)]*)\)/g, " $1 ");
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const cls = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
  const tags = (s.replace(/\[[^\]]*\]/g, "").match(/(^|[\s>+~])[a-z][\w:-]*/gi) ?? []).length;
  return ids * 10000 + cls * 100 + tags;
}

/** Selectors that depend on user/agent state or generated content cannot be inlined. */
const NOT_INLINEABLE = /:(?:hover|focus|active|visited|link|target|focus-within|focus-visible|checked|disabled|first-letter|first-line|before|after|selection|placeholder)|::|:root/i;

export type ParsedSheet = { inlineable: Rule[]; residual: CssNode[] };
/** Split stylesheet text into inlineable style rules and residual nodes (@media, pseudo-class rules, @font-face...). */
export function splitStyleSheet(cssText: string): ParsedSheet {
  const inlineable: Rule[] = []; const residual: CssNode[] = []; let order = 0;
  for (const n of parseCss(cssText)) {
    if (n.type !== "rule") { residual.push(n); continue; }
    const keep: string[] = [];
    for (const sel of n.selector.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (NOT_INLINEABLE.test(sel)) keep.push(sel); else inlineable.push({ selector: sel, decl: n.decl, spec: specificity(sel), order: order++ });
    }
    if (keep.length) residual.push({ type: "rule", selector: keep.join(","), decl: n.decl });
  }
  return { inlineable, residual };
}
export const residualToCss = (r: CssNode[]) => stringifyCss(r);

/** Back-compat helper: parse all top-level style rules (at-rules are ignored). */
export function parseStyleSheets(cssText: string): Rule[] { return splitStyleSheet(cssText).inlineable.concat(); }

/** Resolve applicable rules into inline style attributes (existing inline wins). Returns count of elements touched. */
export function inlineRules(root: Element, rules: Rule[], opts: { keepImportant?: boolean } = {}): number {
  if (!rules.length) return 0;
  const sorted = [...rules].sort((a, b) => a.spec - b.spec || a.order - b.order);
  let touched = 0;
  root.querySelectorAll("*").forEach((el) => {
    const merged: Record<string, string> = {};
    for (const r of sorted) { let ok = false; try { ok = el.matches(r.selector); } catch { ok = false; } if (ok) Object.assign(merged, r.decl); }
    if (!Object.keys(merged).length) return;
    const keep = !!opts.keepImportant; const imp = (v: string) => /!important\s*$/i.test(v);
    const own = parseStyle(el.getAttribute("style"), keep); const out: Record<string, string> = { ...merged };
    for (const [k, v] of Object.entries(own)) if (!(k in merged) || !imp(merged[k]) || imp(v)) out[k] = v;
    if (!keep) for (const k of Object.keys(out)) out[k] = out[k].replace(/\s*!\s*important\s*$/i, "");
    el.setAttribute("style", stringifyStyle(out));
    touched++;
  });
  return touched;
}
