import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { EditorPlugin, Tessa } from "@dev-usma-07/core";

export type CommentMessage = { id: string; author: string; text: string; at: string };
export type CommentThread = { id: string; anchor: string; messages: CommentMessage[]; resolved: boolean; createdAt: string };
/** Where threads live. The document only carries the anchor id; the host (or Yjs, see @dev-usma-07/collaboration) owns the content. */
export type CommentStore = { get(): CommentThread[]; set(t: CommentThread): void; remove(id: string): void; subscribe(cb: () => void): () => void };
export function createMemoryCommentStore(): CommentStore {
  const m = new Map<string, CommentThread>(); const subs = new Set<() => void>(); const ping = () => subs.forEach((f) => f());
  return { get: () => [...m.values()].map((t) => JSON.parse(JSON.stringify(t))), set: (t) => { m.set(t.id, JSON.parse(JSON.stringify(t))); ping(); }, remove: (id) => { m.delete(id); ping(); }, subscribe: (cb) => { subs.add(cb); return () => subs.delete(cb); } };
}

const MAX_TEXT = 5000;
let seq = 0; const uid = (p: string) => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const key = new PluginKey("ips-comments");

export type CommentsPlugin = EditorPlugin & {
  add(text: string, author: string): CommentThread | null; reply(id: string, text: string, author: string): boolean; resolve(id: string, resolved?: boolean): boolean;
  remove(id: string): boolean; list(opts?: { includeResolved?: boolean }): (CommentThread & { present: boolean })[]; focus(id: string): boolean; onChange(cb: () => void): () => void;
};

/** Comment threads anchored to text. Deleting the anchored text orphans the thread (kept, flagged present:false) rather than losing the discussion. */
export function comments(o: { store?: CommentStore; activeId?: () => string | null } = {}): CommentsPlugin {
  const store = o.store ?? createMemoryCommentStore(); let editor: Tessa | null = null; let active: string | null = null; const listeners = new Set<() => void>();
  const ed = () => { if (!editor) throw new Error("comments plugin is not attached"); return editor; };
  const anchors = () => { const out = new Map<string, { from: number; to: number }>(); ed().doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === "comment") { const r = out.get(m.attrs.id); out.set(m.attrs.id, { from: r?.from ?? pos, to: pos + n.nodeSize }); } }); return out; };
  const fire = () => listeners.forEach((f) => f());
  const plugin: CommentsPlugin = {
    name: "comments", version: "0.1.0",
    add(text, author) {
      const e = ed(); const v = e.view; const { from, to, empty } = v.state.selection; const t = text.trim();
      if (empty || !t || t.length > MAX_TEXT || e.isReadOnly()) return null;
      const id = uid("c"); const now = new Date().toISOString();
      const th: CommentThread = { id, anchor: v.state.doc.textBetween(from, to, " ", " ").slice(0, 200), resolved: false, createdAt: now, messages: [{ id: uid("m"), author: author.slice(0, 100), text: t, at: now }] };
      store.set(th); v.dispatch(v.state.tr.addMark(from, to, v.state.schema.marks.comment.create({ id })).setMeta("uiEvent", "comment")); return th;
    },
    reply(id, text, author) { const th = store.get().find((x) => x.id === id); const t = text.trim(); if (!th || !t || t.length > MAX_TEXT) return false; th.messages.push({ id: uid("m"), author: author.slice(0, 100), text: t, at: new Date().toISOString() }); store.set(th); return true; },
    resolve(id, resolved = true) { const th = store.get().find((x) => x.id === id); if (!th) return false; th.resolved = resolved; store.set(th); return true; },
    remove(id) {
      const th = store.get().find((x) => x.id === id); if (!th) return false; const v = ed().view; const tr = v.state.tr;
      v.state.doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === "comment" && m.attrs.id === id) tr.removeMark(pos, pos + n.nodeSize, m); });
      if (tr.docChanged) v.dispatch(tr); store.remove(id); return true;
    },
    list(opts = {}) { const a = anchors(); return store.get().filter((t) => opts.includeResolved !== false || !t.resolved).map((t) => ({ ...t, present: a.has(t.id) })).sort((x, y) => (a.get(x.id)?.from ?? 1e9) - (a.get(y.id)?.from ?? 1e9)); },
    focus(id) { const r = anchors().get(id); if (!r) return false; active = id; ed().setSelection({ from: r.from, to: r.to }); fire(); return true; },
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    initialize(ctx) {
      editor = ctx.editor; const off = store.subscribe(() => { fire(); if (editor) editor.view.dispatch(editor.view.state.tr.setMeta(key, { ping: 1 })); });
      ctx.addProseMirrorPlugin(new Plugin({
        key, state: { init: () => 0, apply: (tr, v) => (tr.getMeta(key) ? v + 1 : v) },
        view: () => ({ update(_v, prev) { if (!prev.doc.eq(editor?.view.state.doc ?? prev.doc)) fire(); } }),
        props: { decorations(state) { const id = o.activeId?.() ?? active; const ds: Decoration[] = []; const th = new Map(store.get().map((t) => [t.id, t])); state.doc.descendants((n, pos) => { for (const m of n.marks) if (m.type.name === "comment") { const t = th.get(m.attrs.id); ds.push(Decoration.inline(pos, pos + n.nodeSize, { class: "ue-comment" + (t?.resolved ? " ue-comment-resolved" : "") + (m.attrs.id === id ? " ue-comment-active" : ""), "data-thread": m.attrs.id })); } }); return ds.length ? DecorationSet.create(state.doc, ds) : null; } },
      }));
      ctx.registerCommand("comment", (p) => !!plugin.add(String(p?.text ?? ""), String(p?.author ?? "")));
      return () => { off(); editor = null; };
    },
  };
  return plugin;
}
