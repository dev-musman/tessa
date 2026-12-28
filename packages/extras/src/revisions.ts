import { Node as PMNode } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import { diffArrays, diffWords } from "diff";
import { schema } from "@dev-usma-07/schema";
import type { EditorPlugin, Tessa } from "@dev-usma-07/core";

export type Revision = { id: string; label: string; at: string; by?: string };
export type RevisionStore = {
  list(): Promise<Revision[]>;
  save?(rev: Omit<Revision, "id">, content: unknown): Promise<Revision>;
  load(id: string): Promise<unknown | null>;
};
export function createMemoryRevisionStore(max = 100): RevisionStore {
  const items: { rev: Revision; content: unknown }[] = []; let n = 0;
  return {
    async list() { return items.map((i) => i.rev).reverse(); },
    async save(rev, content) { const r = { ...rev, id: "r" + ++n }; items.push({ rev: r, content: JSON.parse(JSON.stringify(content)) }); if (items.length > max) items.shift(); return r; },
    async load(id) { const i = items.find((x) => x.rev.id === id); return i ? JSON.parse(JSON.stringify(i.content)) : null; },
  };
}
/** Read-only view of the revisions that `@dev-usma-07/server` keeps for a document (the server creates one on every save). */
export function createHttpRevisionStore(o: { baseUrl: string; docId: string; headers?: () => Record<string, string> | Promise<Record<string, string>>; fetch?: typeof fetch }): RevisionStore {
  const f = o.fetch ?? fetch; const url = (s = "") => `${o.baseUrl.replace(/\/$/, "")}/api/documents/${encodeURIComponent(o.docId)}/revisions${s}`;
  const get = async (u: string) => { const r = await f(u, { headers: { ...(await o.headers?.()) } }); if (!r.ok) throw new Error(`Revision service responded ${r.status}`); return r.json() as Promise<any>; };
  return {
    async list() { const j = await get(url()); return (j.revisions as { revision: string; updatedAt: string; updatedBy: string }[]).map((r) => ({ id: r.revision, label: `Revision ${r.revision}`, at: r.updatedAt, by: r.updatedBy })).reverse(); },
    async load(id) { const j = await get(url("/" + encodeURIComponent(id))); return j.content ?? null; },
  };
}

export type DiffSegment = { type: "same" | "added" | "removed"; text: string };
export type RevisionDiff = { blocks: DiffSegment[][]; added: number; removed: number; html: string };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const blocksOf = (doc: PMNode): string[] => { const out: string[] = []; doc.descendants((n) => { if (n.isTextblock) { out.push(n.textBetween(0, n.content.size, "", " ")); return false; } return true; }); return out; };

/** Block-level then word-level diff between two documents (old -> new). Output text is escaped; `html` is ready to show (<ins>/<del>). */
export function diffDocs(oldDoc: PMNode, newDoc: PMNode): RevisionDiff {
  const a = blocksOf(oldDoc), b = blocksOf(newDoc); const blocks: DiffSegment[][] = []; let added = 0, removed = 0;
  const parts = diffArrays(a.slice(0, 5000), b.slice(0, 5000));
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p.added && !p.removed) { for (const t of p.value) blocks.push([{ type: "same", text: t }]); continue; }
    const next = parts[i + 1];
    if (p.removed && next?.added) { // modified blocks: word diff pairwise
      const n = Math.max(p.value.length, next.value.length);
      for (let k = 0; k < n; k++) {
        const o = p.value[k], w = next.value[k];
        if (o !== undefined && w !== undefined) { const seg: DiffSegment[] = diffWords(o, w).map((d) => { if (d.added) added += d.value.split(/\s+/).filter(Boolean).length; if (d.removed) removed += d.value.split(/\s+/).filter(Boolean).length; return { type: d.added ? "added" : d.removed ? "removed" : "same", text: d.value } as DiffSegment; }); blocks.push(seg); }
        else if (o !== undefined) { removed += o.split(/\s+/).filter(Boolean).length; blocks.push([{ type: "removed", text: o }]); }
        else { added += w.split(/\s+/).filter(Boolean).length; blocks.push([{ type: "added", text: w }]); }
      }
      i++; continue;
    }
    for (const t of p.value) { const wc = t.split(/\s+/).filter(Boolean).length; if (p.added) added += wc; else removed += wc; blocks.push([{ type: p.added ? "added" : "removed", text: t }]); }
  }
  const html = blocks.map((seg) => "<p>" + seg.map((s) => s.type === "same" ? esc(s.text) : s.type === "added" ? `<ins>${esc(s.text)}</ins>` : `<del>${esc(s.text)}</del>`).join("") + "</p>").join("");
  return { blocks, added, removed, html };
}

export type RevisionsPlugin = EditorPlugin & {
  snapshot(label?: string, by?: string): Promise<Revision>; list(): Promise<Revision[]>; diff(id: string): Promise<RevisionDiff>; restore(id: string): Promise<boolean>; readonly canSave: boolean;
};
/** Version history: named snapshots, word-level compare against the current document, restore (as one undo step; the pre-restore state is snapshotted first so a restore can itself be undone later). */
export function revisions(o: { store?: RevisionStore; auto?: { everyMs: number } } = {}): RevisionsPlugin {
  const store = o.store ?? createMemoryRevisionStore(); let editor: Tessa | null = null; let timer: any; let lastJson = "";
  const ed = () => { if (!editor) throw new Error("revisions plugin is not attached"); return editor; };
  const load = async (id: string) => { const c = await store.load(id); if (!c) throw new Error("No such revision"); return PMNode.fromJSON(schema, c); };
  const plugin: RevisionsPlugin = {
    name: "revisions", version: "0.1.0", canSave: !!store.save,
    async snapshot(label, by) { if (!store.save) throw new Error("This revision store is read-only"); return store.save({ label: label?.trim() || "Snapshot", at: new Date().toISOString(), by }, ed().doc.toJSON()); },
    list: () => store.list(),
    async diff(id) { return diffDocs(await load(id), ed().doc); },
    async restore(id) {
      const e = ed(); if (e.isReadOnly()) return false; const old = await load(id);
      if (store.save) await plugin.snapshot("Before restore");
      const v = e.view; v.dispatch(closeHistory(v.state.tr.replaceWith(0, v.state.doc.content.size, old.content)).setMeta("uiEvent", "revision-restore")); return true;
    },
    initialize(ctx) {
      editor = ctx.editor;
      if (o.auto && store.save) timer = setInterval(() => { const j = JSON.stringify(ctx.editor.doc.toJSON()); if (j !== lastJson) { lastJson = j; void plugin.snapshot("Auto-save").catch(() => {}); } }, o.auto.everyMs);
      return () => { clearInterval(timer); editor = null; };
    },
  };
  return plugin;
}
