import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import type { Mark, Node as PMNode } from "prosemirror-model";
import type { EditorPlugin, Tessa } from "@dev-usma-07/core";

export type Suggestion = { id: string; type: "add" | "del"; author: string; at: string; text: string; from: number; to: number };
const key = new PluginKey<{ on: boolean }>("ips-track");
let seq = 0; const uid = () => `s_${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export type TrackPlugin = EditorPlugin & {
  setSuggesting(on: boolean): void; readonly suggesting: boolean; setAuthor(name: string): void;
  list(): Suggestion[]; accept(id: string): boolean; reject(id: string): boolean; acceptAll(): number; rejectAll(): number; onChange(cb: () => void): () => void;
};

/**
 * Suggesting mode ("track changes") for TEXT edits inside a single paragraph/heading/cell: typing, paste, cut, Backspace/Delete, replacing a selection.
 * Insertions are marked (ins), deletions stay visible and are marked (del). Structural edits (Enter, list/table operations, multi-block deletes)
 * and formatting changes are NOT tracked and apply directly — see KNOWN_LIMITATIONS.
 */
export function trackChanges(o: { author?: string } = {}): TrackPlugin {
  let editor: Tessa | null = null; let author = o.author ?? "Anonymous"; const listeners = new Set<() => void>();
  const ed = () => { if (!editor) throw new Error("track-changes plugin is not attached"); return editor; };
  const on = () => (editor ? !!key.getState(editor.view.state)?.on : false);

  const collect = (doc: PMNode): Suggestion[] => {
    const out = new Map<string, Suggestion>();
    doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === "suggestion") { const s = out.get(m.attrs.id + m.attrs.type); if (s) { s.text += n.text ?? ""; s.to = pos + n.nodeSize; } else out.set(m.attrs.id + m.attrs.type, { id: m.attrs.id, type: m.attrs.type, author: m.attrs.author, at: m.attrs.at, text: n.text ?? "", from: pos, to: pos + n.nodeSize }); } });
    return [...out.values()];
  };
  const resolveOne = (tr: Transaction, ranges: { from: number; to: number; mark: Mark }[], accept: boolean) => {
    for (const r of ranges.sort((a, b) => b.from - a.from)) {
      const removeText = (r.mark.attrs.type === "add") !== accept; // accept add -> keep, reject add -> drop; accept del -> drop, reject del -> keep
      if (removeText) tr.delete(r.from, r.to); else tr.removeMark(r.from, r.to, r.mark);
    }
  };
  const apply = (id: string, accept: boolean) => {
    const e = ed(); if (e.isReadOnly()) return false; const ranges: { from: number; to: number; mark: Mark }[] = [];
    e.doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === "suggestion" && m.attrs.id === id) ranges.push({ from: pos, to: pos + n.nodeSize, mark: m }); });
    if (!ranges.length) return false; const tr = e.view.state.tr; resolveOne(tr, ranges, accept); e.view.dispatch(tr.setMeta(key, { skip: true }).setMeta("uiEvent", "suggestion")); notify(); return true;
  };
  const all = (accept: boolean) => { const ids = [...new Set(collect(ed().doc).map((s) => s.id))]; const e = ed(); const ranges: { from: number; to: number; mark: Mark }[] = []; e.doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === "suggestion") ranges.push({ from: pos, to: pos + n.nodeSize, mark: m }); }); if (!ranges.length || e.isReadOnly()) return 0; const tr = e.view.state.tr; resolveOne(tr, ranges, accept); e.view.dispatch(tr.setMeta(key, { skip: true })); notify(); return ids.length; };
  const notify = () => listeners.forEach((f) => f());

  /** Rewrite a plain-text single-paragraph ReplaceStep into marked insertion/deletion on `nt` (which starts as the document before the edit). Returns false when the edit is not trackable. */
  const rewrite = (tr: Transaction, state: EditorState, nt: Transaction): boolean => {
    const steps = tr.steps; if (steps.length !== 1 || !(steps[0] instanceof ReplaceStep)) return false;
    const st = steps[0] as ReplaceStep & { from: number; to: number; slice: any };
    const { from, to, slice } = st; const doc = state.doc; if (slice.openStart || slice.openEnd) return false;
    const $f = doc.resolve(from), $t = doc.resolve(to); if (!$f.parent.isTextblock || !$f.sameParent($t)) return false;
    let inlineOnly = true; slice.content.forEach((n: PMNode) => { if (!n.isInline) inlineOnly = false; }); if (!inlineOnly) return false;
    if (from === to && slice.size === 0) return false;
    const schema = state.schema, sm = schema.marks.suggestion;
    // consecutive typing / consecutive Backspace by the same author extends the neighbouring suggestion instead of creating one per keystroke
    const neighbour = (n: PMNode | null | undefined, type: "add" | "del") => n?.marks.find((m) => m.type === sm && m.attrs.type === type && m.attrs.author === author);
    const joined = from === to ? neighbour($t.nodeBefore, "add") : slice.size === 0 ? neighbour($f.nodeBefore, "del") ?? neighbour($t.nodeAfter, "del") : undefined;
    const id = joined?.attrs.id ?? uid(); const at: string = joined?.attrs.at ?? new Date().toISOString();   // same id AND time => identical marks => one <ins> element
    const mine = (m: Mark) => m.type === sm && m.attrs.type === "add" && m.attrs.author === author;
    let cursorBackspace = state.selection.empty && state.selection.from === to; // caret was after the deleted text -> Backspace
    // 1. deletion part: own insertions are really removed, everything else is marked as deleted (and stays visible)
    const del: { from: number; to: number }[] = [];
    if (to > from) doc.nodesBetween(from, to, (n, pos) => { if (!n.isText) return true; const a = Math.max(pos, from), b = Math.min(pos + n.nodeSize, to); if (n.marks.some((m) => m.type === sm && m.attrs.type === "del")) return false; if (n.marks.some(mine)) del.push({ from: a, to: b }); else nt.addMark(a, b, sm.create({ type: "del", id, author, at })); return false; });
    // 2. insertion part, placed after the (marked) deleted text so replacement reads "old~~ new"
    let insertedLen = 0;
    if (slice.size > 0) {
      const base = state.storedMarks ?? $f.marks(); const clean = base.filter((m) => m.type !== sm && m.type.name !== "comment");
      const content = slice.content.mapFirst ? slice.content : slice.content; const nodes: PMNode[] = []; content.forEach((n: PMNode) => nodes.push(n.isText ? n.mark(clean.concat(n.marks.filter((m) => m.type !== sm)).concat([sm.create({ type: "add", id, author, at })])) : n.mark(n.marks.concat([sm.create({ type: "add", id, author, at })]))));
      nt.insert(to, nodes); insertedLen = slice.size;
    }
    for (const d of del.sort((a, b) => b.from - a.from)) { nt.delete(d.from, d.to); insertedLen -= 0; }
    const removed = del.reduce((n, d) => n + (d.to - d.from), 0);
    const caret = insertedLen > 0 ? to + insertedLen - removed : (cursorBackspace ? from : to);
    if (insertedLen === 0 && removed > 0 && removed === to - from) { /* pure own-insertion deletion */ nt.setSelection(TextSelection.near(nt.doc.resolve(Math.min(from, nt.doc.content.size)))); }
    else nt.setSelection(TextSelection.near(nt.doc.resolve(Math.max(0, Math.min(caret, nt.doc.content.size)))));
    cursorBackspace = false;
    nt.setMeta("uiEvent", tr.getMeta("uiEvent") ?? "suggest");
    return true;
  };

  const plugin: TrackPlugin = {
    name: "track-changes", version: "0.1.0",
    get suggesting() { return on(); },
    setSuggesting(v) { ed().view.dispatch(ed().view.state.tr.setMeta(key, { on: v })); notify(); },
    setAuthor(n) { author = n.slice(0, 100) || "Anonymous"; },
    list: () => collect(ed().doc), accept: (id) => apply(id, true), reject: (id) => apply(id, false), acceptAll: () => all(true), rejectAll: () => all(false),
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    initialize(ctx) {
      editor = ctx.editor;
      ctx.addProseMirrorPlugin(new Plugin<{ on: boolean }>({
        key,
        state: { init: () => ({ on: false }), apply: (tr, v) => { const m = tr.getMeta(key); return m && "on" in m ? { on: m.on } : v; } },
        // In suggesting mode a trackable text edit is undone and re-applied as marked insertion/deletion (same history event).
        appendTransaction(trs, oldState, newState) {
          if (!key.getState(newState)?.on || editor?.isReadOnly()) return null;
          if (trs.length !== 1) return null; const tr = trs[0]; if (!tr.docChanged || tr.getMeta(key)?.skip || tr.getMeta("y-sync$") || tr.getMeta("remote")) return null;
          const nt = newState.tr; nt.step(tr.steps[0].invert(oldState.doc));
          return rewrite(tr, oldState, nt) ? nt.setMeta(key, { skip: true }) : null;
        },
      }));
      ctx.registerCommand("suggestingMode", (p) => { plugin.setSuggesting(p === undefined ? !on() : !!p); return true; });
      ctx.registerCommand("acceptSuggestion", (p) => plugin.accept(String(p?.id ?? ""))); ctx.registerCommand("rejectSuggestion", (p) => plugin.reject(String(p?.id ?? "")));
      ctx.registerCommand("acceptAllSuggestions", () => plugin.acceptAll() > 0); ctx.registerCommand("rejectAllSuggestions", () => plugin.rejectAll() > 0);
      return () => { editor = null; };
    },
  };
  return plugin;
}

/** True for the transaction suggesting mode produces when it rewrites a text edit as a marked insertion/deletion. */
export const isTrackRewrite = (tr: Transaction): boolean => !!tr.getMeta(key)?.skip;

/** Turn suggesting mode on/off for a view directly (used by the permissions plugin while the editor is still being constructed). */
export const setSuggestingOnView = (view: { state: EditorState; dispatch(tr: Transaction): void }, on: boolean) => view.dispatch(view.state.tr.setMeta(key, { on }));
