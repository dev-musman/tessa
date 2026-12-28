import fs from "node:fs";
import path from "node:path";
import type { Node as PMNode } from "prosemirror-model";
import type { ClipboardPayload } from "@dev-usma-07/clipboard";

const ROOT = path.resolve(__dirname, "../../../fixtures");
export function loadFixture(rel: string): string { return fs.readFileSync(path.join(ROOT, rel), "utf8"); }
export function htmlPayload(html: string, text: string | null = null): ClipboardPayload {
  return { html, text, rtf: null, files: [], types: ["text/html", ...(text ? ["text/plain"] : [])] };
}

const NAMED: Record<string, string> = { black: "#000000", white: "#ffffff", red: "#ff0000", yellow: "#ffff00", windowtext: "#000000" };
/** Value-level canonicalisation: equivalent CSS spellings compare equal (counted as "normalized", not lost). */
export function canonValue(v: string): string {
  return v.toLowerCase()
    .replace(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*\)/g, (_m, r, g, b) => "#" + [r, g, b].map((n: string) => (+n).toString(16).padStart(2, "0")).join(""))
    .replace(/\b(black|white|red|yellow|windowtext)\b/g, (m) => NAMED[m])
    .replace(/(^|[^\d.])\.(\d)/g, "$10.$2")
    .replace(/(\d+)\.0+(?=[a-z%]|\b)/g, "$1")
    .replace(/(\d+\.\d*?)0+(?=[a-z%]|\b)/g, "$1").replace(/\s+/g, " ").trim();
}
export type Property = { path: string; value: string };
/** Flatten supported formatting properties of a document, keyed by structural path. */
export function extractProperties(doc: PMNode): Property[] {
  const out: Property[] = [];
  let ti = 0;
  doc.descendants((n, pos) => {
    const base = `${n.type.name}@${pos}`;
    if (n.isText) {
      n.marks.forEach((m) => out.push({ path: `text[${ti}]/${m.type.name}`, value: JSON.stringify(m.attrs) }));
      out.push({ path: `text[${ti}]`, value: n.text! }); ti++;
      return;
    }
    for (const [k, v] of Object.entries(n.attrs)) if (v != null && v !== "" && !(k === "colspan" || k === "rowspan") || (k === "colspan" || k === "rowspan") && v > 1)
      out.push({ path: `${base}/${k}`, value: JSON.stringify(v) });
  });
  return out;
}

export type FidelityComparison = { preserved: number; lost: Property[]; added: Property[]; score: number };
/** Compare by property *value multiset per attribute name* so position shifts do not count as loss. */
export function compareFidelity(before: PMNode, after: PMNode): FidelityComparison {
  const key = (p: Property) => p.path.replace(/@\d+/g, "").replace(/\[\d+\]/g, "") + "=" + canonValue(p.value);
  const count = (ps: Property[]) => { const m = new Map<string, number>(); ps.forEach((p) => m.set(key(p), (m.get(key(p)) ?? 0) + 1)); return m; };
  const a = extractProperties(before), b = extractProperties(after);
  const cb = count(b), lost: Property[] = [];
  let preserved = 0;
  for (const p of a) { const k = key(p), n = cb.get(k) ?? 0; if (n > 0) { cb.set(k, n - 1); preserved++; } else lost.push(p); }
  const added = b.filter((p) => (cb.get(key(p)) ?? 0) > 0);
  return { preserved, lost, added, score: a.length ? preserved / a.length : 1 };
}

/** Canonicalise inline CSS so assertions are independent of browser/jsdom serialisation (rgb() vs hex, spacing). */
export function canonCss(html: string): string {
  return html
    .replace(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)/g, (_m, r, g, b) => "#" + [r, g, b].map((n: string) => (+n).toString(16).padStart(2, "0")).join(""))
    .replace(/style="([^"]*)"/g, (_m, s: string) => `style="${s.replace(/\s*:\s*/g, ":").replace(/;\s*/g, ";").replace(/;$/, "")}"`);
}
