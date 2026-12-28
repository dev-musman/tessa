import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { closeHistory } from "prosemirror-history";
import { Fragment, type Mark, type Node as PMNode } from "prosemirror-model";
import type { EditorPlugin, Tessa } from "@dev-usma-07/core";

export type FindOptions = {
  caseSensitive?: boolean; wholeWord?: boolean;
  /** Treat the query as a regular expression (guarded: see `checkRegex`). Replacement then understands $1…$99, $& and $$. */
  regex?: boolean;
  /** Only search/replace inside the selection that was active when this option was switched on. */
  inSelection?: boolean;
  /** Replacement copies the capitalisation of what it replaces (ALL CAPS, Capitalised, lower). */
  preserveCase?: boolean;
};
export type Match = { from: number; to: number; text: string; groups?: string[] };
export type FindSummary = { count: number; current: number; error?: string; truncated?: boolean };
type Range = { from: number; to: number } | null;
type FindState = { query: string; opts: FindOptions; matches: Match[]; current: number; error?: string; truncated?: boolean; range: Range };
const key = new PluginKey<FindState>("ips-find");
const MAX_MATCHES = 5000, MAX_QUERY = 500, MAX_PATTERN = 200, MAX_BLOCK = 100_000, BUDGET_MS = 250;
const WORD = /[\p{L}\p{N}_]/u;
const LEAF = "￼";

/**
 * A user-supplied regular expression can hang the main thread (catastrophic backtracking) and JavaScript cannot interrupt a running match, so patterns are
 * limited before they are compiled: bounded length, no back-references, and no quantified group that itself contains a quantifier ("(a+)+", "(.*)*", "(a|b*)+").
 * A time budget also stops the scan between text blocks. This is a heuristic, not a proof — it is documented in KNOWN_LIMITATIONS.
 */
export function checkRegex(src: string): string | null {
  if (src.length > MAX_PATTERN) return "Pattern is too long";
  if (/\\[1-9]|\\k</.test(src)) return "Back-references are not supported";
  const noEsc = src.replace(/\\./g, "x").replace(/\[(?:[^\]\\]|\\.)*\]/g, "x");
  if (/\((?:[^()]|\([^()]*\))*(?:[*+]|\{\d*,\d*\})(?:[^()]|\([^()]*\))*\)\s*(?:[*+]|\{\d+,\d*\})/.test(noEsc)) return "Nested repetition is not supported";
  if (/(?:[*+]|\{\d*,\d*\})\??(?:[*+]|\{\d*,\d*\})/.test(noEsc.replace(/\)\s*/g, ")"))) return "Nested repetition is not supported";
  return null;
}

/** Build the compiled matcher once per query. Returns an error string instead of throwing. */
function compile(query: string, opts: FindOptions): { re: RegExp } | { error: string } {
  if (!opts.regex) return { re: new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gu" + (opts.caseSensitive ? "" : "i")) };
  const bad = checkRegex(query); if (bad) return { error: bad };
  try { return { re: new RegExp(query, "gu" + (opts.caseSensitive ? "" : "i")) }; } catch { return { error: "Invalid pattern" }; }
}

/**
 * Search the document. Matches never span two text blocks, but they do span inline formatting (so "he**llo**" is found as one match). Leaves
 * (images, mentions, breaks) count as one non-matching character. `range` restricts the search (used for "in selection").
 */
export function findMatches(doc: EditorState["doc"], query: string, opts: FindOptions = {}, range: Range = null, out: { error?: string; truncated?: boolean } = {}): Match[] {
  if (!query || query.length > MAX_QUERY) return [];
  const c = compile(query, opts); if ("error" in c) { out.error = c.error; return []; }
  const re = c.re; const matches: Match[] = []; const t0 = Date.now();
  const from = range?.from ?? 0, to = range?.to ?? doc.content.size;
  doc.nodesBetween(from, to, (node, pos) => {
    if (matches.length >= MAX_MATCHES) { out.truncated = true; return false; }
    if (!node.isTextblock) return true;
    if (Date.now() - t0 > BUDGET_MS) { out.truncated = true; return false; }
    const start = pos + 1; const text = node.textBetween(0, node.content.size, LEAF, LEAF);
    if (text.length > MAX_BLOCK) { out.truncated = true; return false; }
    // when searching inside a selection only the part of the block inside the range counts
    const lo = Math.max(0, from - start), hi = Math.min(text.length, to - start);
    re.lastIndex = lo; let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && matches.length < MAX_MATCHES) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      const i = m.index, end = i + m[0].length; if (end > hi) break;
      if (opts.wholeWord && ((i > 0 && WORD.test(text[i - 1])) || (end < text.length && WORD.test(text[end])))) continue;
      matches.push({ from: start + i, to: start + end, text: m[0], groups: opts.regex ? Array.from(m).slice(1).map((g) => g ?? "") : undefined });
    }
    return false;
  });
  return matches;
}

const matchCase = (orig: string, repl: string): string => {
  const letters = orig.replace(/[^\p{L}]/gu, ""); if (!letters) return repl;
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return repl.toUpperCase();
  if (letters[0] === letters[0].toUpperCase() && letters[0] !== letters[0].toLowerCase() && letters.slice(1) === letters.slice(1).toLowerCase()) return repl.charAt(0).toUpperCase() + repl.slice(1);
  return repl;
};
/** Expand $1…$99, $& and $$ for regex replacements; plain replacements are taken literally. */
export function expandReplacement(repl: string, m: Match, opts: FindOptions): string {
  let r = repl;
  if (opts.regex) r = repl.replace(/\$(\$|&|\d{1,2})/g, (_s, t: string) => t === "$" ? "$" : t === "&" ? m.text : (m.groups?.[Number(t) - 1] ?? ""));
  return opts.preserveCase ? matchCase(m.text, r) : r;
}

export type FindPlugin = EditorPlugin & {
  find(query: string, opts?: FindOptions): FindSummary;
  next(): FindSummary; prev(): FindSummary;
  /** Replace the current match, then move to the next one. The replacement takes the formatting (bold, colour, link…) of the first replaced character. */
  replace(replacement: string): boolean;
  /** Replace every match in one undo step. Returns how many were replaced. */
  replaceAll(replacement: string): number;
  clear(): void;
  /** Remember the current selection as the "in selection" scope (the find panel does this when it opens over a multi-word selection, before searching moves the selection). */
  captureScope(): boolean;
  state(): { query: string; count: number; current: number; error?: string; truncated?: boolean; inSelection: boolean };
};

/** Replace [from,to) with `text`, keeping the formatting of the first replaced character (and turning "\n" into line breaks). */
function replaceRange(tr: Transaction, from: number, to: number, text: string): Transaction {
  const doc = tr.doc; const schema = doc.type.schema; let marks: readonly Mark[] = doc.resolve(from).marks();
  const first = doc.nodeAt(from); if (first && first.isText) marks = first.marks;
  if (!text) return tr.delete(from, to);
  const br = schema.nodes.hard_break; const parts = text.split(/\r?\n/); const nodes: PMNode[] = [];
  parts.forEach((p, i) => { if (i && br) nodes.push(br.create()); if (p) nodes.push(schema.text(p, marks)); });
  return tr.replaceWith(from, to, Fragment.from(nodes));
}

export function findReplace(): FindPlugin {
  let editor: Tessa | null = null;
  const ed = () => { if (!editor) throw new Error("find plugin is not attached"); return editor; };
  const st = () => key.getState(ed().view.state)!;
  const summary = (): FindSummary => ({ count: st().matches.length, current: st().matches.length ? st().current : -1, error: st().error, truncated: st().truncated });
  const select = (i: number) => {
    const v = ed().view, m = st().matches[i]; if (!m) return;
    v.dispatch(v.state.tr.setMeta(key, { current: i }).setSelection(TextSelection.create(v.state.doc, m.from, m.to)).scrollIntoView());
  };
  const plugin: FindPlugin = {
    name: "find-replace", version: "0.2.0",
    find(query, opts = {}) {
      const v = ed().view; const sel = v.state.selection;
      // "in selection": the scope is captured when the option is first switched on and kept while the query changes
      let range: Range = null;
      if (opts.inSelection) range = st().range ?? (sel.from !== sel.to ? { from: sel.from, to: sel.to } : null);
      v.dispatch(v.state.tr.setMeta(key, { query, opts, range }));
      const ms = st().matches; const i = Math.max(0, ms.findIndex((m) => m.from >= v.state.selection.from));
      if (ms.length) select(i); return summary();
    },
    next() { const n = st().matches.length; if (n) select((st().current + 1) % n); return summary(); },
    prev() { const n = st().matches.length; if (n) select((st().current - 1 + n) % n); return summary(); },
    replace(r) {
      const v = ed().view, s = st(), m = s.matches[s.current]; if (!m || ed().isReadOnly()) return false;
      const tr = replaceRange(v.state.tr, m.from, m.to, expandReplacement(r, m, s.opts)); const after = tr.mapping.map(m.to, 1);
      v.dispatch(closeHistory(tr)); // each replacement is its own undo step
      const ms = st().matches; if (ms.length) { const nx = ms.findIndex((x) => x.from >= after); select(nx < 0 ? 0 : nx); } return true;
    },
    replaceAll(r) {
      const v = ed().view, s = st(), ms = s.matches; if (!ms.length || ed().isReadOnly()) return 0;
      const tr = v.state.tr; for (let i = ms.length - 1; i >= 0; i--) replaceRange(tr, ms[i].from, ms[i].to, expandReplacement(r, ms[i], s.opts)); // back to front keeps earlier positions valid; one transaction = one undo step
      v.dispatch(closeHistory(tr)); return ms.length;
    },
    captureScope() { const v = ed().view, sel = v.state.selection; if (sel.from === sel.to) return false; v.dispatch(v.state.tr.setMeta(key, { range: { from: sel.from, to: sel.to } })); return true; },
    clear() { const v = ed().view; v.dispatch(v.state.tr.setMeta(key, { query: "", range: null })); },
    state() { const s = st(); return { query: s.query, count: s.matches.length, current: s.matches.length ? s.current : -1, error: s.error, truncated: s.truncated, inSelection: !!s.opts.inSelection }; },
    initialize(ctx) {
      editor = ctx.editor;
      const recompute = (doc: PMNode, s: FindState): FindState => { const info: { error?: string; truncated?: boolean } = {}; const matches = findMatches(doc, s.query, s.opts, s.opts.inSelection ? s.range ?? { from: 0, to: 0 } : null, info); return { ...s, matches, error: info.error, truncated: info.truncated }; };
      ctx.addProseMirrorPlugin(new Plugin<FindState>({
        key,
        state: {
          init: () => ({ query: "", opts: {}, matches: [], current: 0, range: null }),
          apply(tr, prev) {
            const m = tr.getMeta(key) as Partial<FindState> | undefined;
            let next = prev;
            if (tr.docChanged && prev.range) next = { ...next, range: { from: tr.mapping.map(prev.range.from, -1), to: tr.mapping.map(prev.range.to, 1) } };
            if (m && ("query" in m || "opts" in m)) next = { ...next, query: m.query ?? next.query, opts: m.opts ?? next.opts, range: "range" in m ? m.range ?? null : next.range, current: 0 };
            else if (m && "range" in m) next = { ...next, range: m.range ?? null };
            if (m && ("query" in m || "opts" in m || "range" in m) || tr.docChanged) { next = recompute(tr.doc, next); next = { ...next, current: Math.min(m?.current ?? next.current, Math.max(0, next.matches.length - 1)) }; }
            else if (m?.current !== undefined) next = { ...next, current: m.current };
            return next;
          },
        },
        props: { decorations(state) { const s = key.getState(state)!; if (!s.matches.length) return null; return DecorationSet.create(state.doc, s.matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === s.current ? "ue-find ue-find-current" : "ue-find" }))); } },
      }));
      ctx.registerCommand("find", (p) => { plugin.find(p?.query ?? "", p); return true; });
      ctx.registerCommand("findNext", () => { plugin.next(); return true; });
      ctx.registerCommand("findPrev", () => { plugin.prev(); return true; });
      ctx.registerCommand("replace", (p) => plugin.replace(p?.replacement ?? ""));
      ctx.registerCommand("replaceAll", (p) => plugin.replaceAll(p?.replacement ?? "") > 0);
      ctx.registerCommand("findClear", () => { plugin.clear(); return true; });
      return () => { editor = null; };
    },
  };
  return plugin;
}
