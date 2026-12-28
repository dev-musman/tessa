import { UI_ATTR } from "./model";

const SKIP_ATTRS = new Set(["contenteditable", "data-ue-island", "spellcheck"]);
export type PatchStats = { attrs: number; text: number; inserted: number; removed: number; replaced: number };

const kids = (p: Node) => Array.from(p.childNodes).filter((n) => !(n.nodeType === 1 && (n as Element).hasAttribute(UI_ATTR)));
const sig = (n: Node) => (n.nodeType === 1 ? "E:" + (n as Element).tagName + ((n as Element).id ? "#" + (n as Element).id : "") : n.nodeType === 3 ? "T" : n.nodeType === 8 ? "C" : "O");

function syncAttrs(a: Element, b: Element, st: PatchStats) {
  for (const at of Array.from(a.attributes)) if (!SKIP_ATTRS.has(at.name) && !b.hasAttribute(at.name)) { a.removeAttribute(at.name); st.attrs++; }
  for (const at of Array.from(b.attributes)) if (!SKIP_ATTRS.has(at.name) && a.getAttribute(at.name) !== at.value) { a.setAttribute(at.name, at.value); st.attrs++; }
}

/** LCS over node signatures, falling back to index pairing for huge lists. */
function match(a: Node[], b: Node[]): [number, number][] {
  const n = a.length, m = b.length; const sa = a.map(sig), sb = b.map(sig);
  if (n * m > 400_000) { const out: [number, number][] = []; for (let i = 0; i < Math.min(n, m); i++) if (sa[i] === sb[i]) out.push([i, i]); return out; }
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = sa[i] === sb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: [number, number][] = []; let i = 0, j = 0;
  while (i < n && j < m) { if (sa[i] === sb[j]) { out.push([i, j]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++; }
  return out;
}

function patchChildren(live: Node, next: Node, st: PatchStats) {
  const a = kids(live), b = kids(next); const pairs = match(a, b);
  const doc = live.ownerDocument!; let ai = 0, bi = 0;
  const flush = (aEnd: number, bEnd: number) => {
    // unmatched region: pair leftovers of the same kind as replacements-in-place, rest inserted/removed
    const oldRegion = a.slice(ai, aEnd), newRegion = b.slice(bi, bEnd);
    const ref: Node | null = aEnd < a.length ? a[aEnd] : null;
    const reuse = Math.min(oldRegion.length, newRegion.length);
    for (let k = 0; k < reuse; k++) { live.replaceChild(doc.importNode(newRegion[k], true), oldRegion[k]); st.replaced++; }
    for (let k = reuse; k < oldRegion.length; k++) { live.removeChild(oldRegion[k]); st.removed++; }
    for (let k = reuse; k < newRegion.length; k++) { live.insertBefore(doc.importNode(newRegion[k], true), ref); st.inserted++; }
  };
  for (const [i, j] of pairs) { flush(i, j); patchNode(a[i], b[j], st); ai = i + 1; bi = j + 1; }
  flush(a.length, b.length);
}

export function patchNode(live: Node, next: Node, st: PatchStats) {
  if (live.nodeType === 3 || live.nodeType === 8) { if (live.nodeValue !== next.nodeValue) { live.nodeValue = next.nodeValue; st.text++; } return; }
  if (live.nodeType !== 1) return;
  syncAttrs(live as Element, next as Element, st);
  if ((live as Element).tagName === "STYLE" && live.textContent !== next.textContent) { live.textContent = next.textContent; st.text++; return; }
  patchChildren(live, next, st);
}

/** Targeted update of a live document to match `next`: unchanged nodes keep their identity (selection, listeners, undo history all survive). */
export function patchDocument(live: Document, next: Document): PatchStats {
  const st: PatchStats = { attrs: 0, text: 0, inserted: 0, removed: 0, replaced: 0 };
  patchNode(live.documentElement, next.documentElement, st);
  return st;
}
