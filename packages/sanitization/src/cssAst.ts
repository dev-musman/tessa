import { parseStyle } from "./css";

export type CssNode =
  | { type: "rule"; selector: string; decl: Record<string, string> }
  | { type: "at"; name: string; prelude: string; children?: CssNode[]; decl?: Record<string, string> };

/** Minimal tolerant CSS parser: style rules, nested @media/@supports, declaration-only at-rules (@font-face/@page) and statement at-rules (@import/@charset). */
export function parseCss(input: string): CssNode[] {
  const css = input.replace(/<!--|-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  let i = 0;
  const readBlock = (): string => { // at css[i] === "{"; returns inner text, advances past matching "}"
    let depth = 1, j = i + 1, quote = "";
    for (; j < css.length && depth; j++) {
      const ch = css[j];
      if (quote) { if (ch === "\\") j++; else if (ch === quote) quote = ""; continue; }
      if (ch === '"' || ch === "'") quote = ch; else if (ch === "{") depth++; else if (ch === "}") depth--;
    }
    const inner = css.slice(i + 1, depth ? css.length : j - 1); i = j; return inner;
  };
  const out: CssNode[] = [];
  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i])) i++;
    if (i >= css.length) break;
    let j = i, quote = "", paren = 0;
    for (; j < css.length; j++) {
      const ch = css[j];
      if (quote) { if (ch === "\\") j++; else if (ch === quote) quote = ""; continue; }
      if (ch === '"' || ch === "'") quote = ch; else if (ch === "(") paren++; else if (ch === ")") paren = Math.max(0, paren - 1);
      else if (paren === 0 && (ch === "{" || ch === ";")) break;
    }
    const head = css.slice(i, j).trim(); i = j;
    if (css[i] === ";") { i++; if (head.startsWith("@")) { const m = /^@([\w-]+)\s*(.*)$/s.exec(head); if (m) out.push({ type: "at", name: m[1].toLowerCase(), prelude: m[2].trim() }); } continue; }
    if (i >= css.length) break;
    const body = readBlock();
    if (head.startsWith("@")) {
      const m = /^@([\w-]+)\s*(.*)$/s.exec(head)!; const name = m[1].toLowerCase();
      if (name === "media" || name === "supports" || name === "document") out.push({ type: "at", name, prelude: m[2].trim(), children: parseCss(body) });
      else out.push({ type: "at", name, prelude: m[2].trim(), decl: parseStyle(body, true) });
    } else if (head) out.push({ type: "rule", selector: head, decl: parseStyle(body, true) });
  }
  return out;
}

const decls = (d: Record<string, string>) => Object.entries(d).map(([k, v]) => `${k}:${v}`).join(";");
export function stringifyCss(nodes: CssNode[]): string {
  return nodes.map((n) => {
    if (n.type === "rule") return `${n.selector}{${decls(n.decl)}}`;
    if (n.children) return `@${n.name}${n.prelude ? " " + n.prelude : ""}{${stringifyCss(n.children)}}`;
    if (n.decl) return `@${n.name}${n.prelude ? " " + n.prelude : ""}{${decls(n.decl)}}`;
    return `@${n.name} ${n.prelude};`;
  }).join("\n");
}
