import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { ySyncPlugin, yCursorPlugin, yUndoPlugin, undo as yUndo, redo as yRedo, prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import type { Node as PMNode } from "prosemirror-model";
import { schema } from "@dev-usma-07/schema";
import { htmlToDoc } from "@dev-usma-07/clipboard";
import { CollabProvider, type ProviderOptions } from "@dev-usma-07/collab";
import type { EditorPlugin } from "@dev-usma-07/core";

export type CollabUser = { name: string; color: string; id?: string };
export type CollaborationOptions = {
  ydoc: Y.Doc; awareness?: Awareness; user: CollabUser;
  /** Name of the shared XML fragment that holds the document. Default "content". */
  field?: string; showCursors?: boolean;
};
export type CollaborationPlugin = EditorPlugin & { ydoc: Y.Doc; awareness: Awareness; setUser(u: CollabUser): void; users(): (CollabUser & { clientId: number; self: boolean })[] };

const SAFE_COLOR = /^#[0-9a-f]{3,8}$|^(rgb|hsl)a?\([\d\s.,%]+\)$/i;
const cleanUser = (u: CollabUser): CollabUser => ({ ...u, name: String(u.name ?? "Anonymous").slice(0, 80), color: SAFE_COLOR.test(u.color) ? u.color : "#6366f1" });

/**
 * Editor plugin: binds the document to a Yjs shared type. Replaces local undo with a per-user undo manager
 * (Undo only reverts your own changes, never a collaborator's). The Y.Doc is transport-agnostic: connect it with
 * CollabProvider (WebSocket), LocalRelay (same page) or any Yjs provider.
 */
export function collaboration(opts: CollaborationOptions): CollaborationPlugin {
  const field = opts.field ?? "content";
  const awareness = opts.awareness ?? new Awareness(opts.ydoc);
  const fragment = opts.ydoc.getXmlFragment(field);
  const setUser = (u: CollabUser) => awareness.setLocalStateField("user", cleanUser(u));
  const plugin: CollaborationPlugin = {
    name: "collaboration", version: "0.1.0", ydoc: opts.ydoc, awareness, setUser,
    users: () => Array.from(awareness.getStates().entries()).filter(([, s]) => (s as any)?.user).map(([id, s]) => ({ ...cleanUser((s as any).user), clientId: id, self: id === opts.ydoc.clientID })),
    initialize(ctx) {
      ctx.disableBuiltinHistory();
      setUser(opts.user);
      ctx.addProseMirrorPlugin(ySyncPlugin(fragment));
      if (opts.showCursors !== false) ctx.addProseMirrorPlugin(yCursorPlugin(awareness));
      ctx.addProseMirrorPlugin(yUndoPlugin());
      ctx.registerCommand("undo", () => yUndo(ctx.editor.view.state));
      ctx.registerCommand("redo", () => yRedo(ctx.editor.view.state));
      return () => { awareness.setLocalState(null); };
    },
  };
  return plugin;
}

/**
 * Put initial content into an EMPTY shared document (once, by whoever creates the room). Returns false if the document already has content.
 * HTML goes through the paste sanitiser. Without this, a new room starts empty: the editor's own `content` option is replaced by the shared state.
 */
const SEED_CLIENT_ID = 1;
export function seedYDoc(ydoc: Y.Doc, source: string | PMNode, field = "content"): boolean {
  const fragment = ydoc.getXmlFragment(field);
  if (fragment.length > 0) return false;
  const node = typeof source === "string" ? htmlToDoc(source) : source;
  // Deterministic seed: built in a scratch doc with a FIXED client id, so two clients that seed the same content concurrently produce
  // byte-identical items (same client+clock) and Yjs merges them as one — no duplicated initial content.
  const scratch = new Y.Doc(); scratch.clientID = SEED_CLIENT_ID; prosemirrorToYXmlFragment(node, scratch.getXmlFragment(field));
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(scratch), "seed"); scratch.destroy();
  return true;
}
/** Read the shared document as a ProseMirror node (server-side snapshots, exports, tests). */
export function ydocToNode(ydoc: Y.Doc, field = "content"): PMNode { return yXmlFragmentToProseMirrorRootNode(ydoc.getXmlFragment(field), schema) as PMNode; }

export type SessionOptions = Omit<ProviderOptions, "doc" | "awareness"> & { user: CollabUser; field?: string; seedHtml?: string; showCursors?: boolean };
/** Convenience: Y.Doc + WebSocket provider + editor plugin in one object. Pass `session.plugin` in the editor's `plugins`. */
export function createCollabSession(o: SessionOptions) {
  const ydoc = new Y.Doc(); const awareness = new Awareness(ydoc);
  const provider = new CollabProvider({ ...o, doc: ydoc, awareness });
  const plugin = collaboration({ ydoc, awareness, user: o.user, field: o.field, showCursors: o.showCursors });
  // seed only after the first sync so a joining client never overwrites an existing document
  if (o.seedHtml) provider.on("synced", () => { seedYDoc(ydoc, o.seedHtml!, o.field); });
  return { ydoc, awareness, provider, plugin, destroy() { provider.destroy(); awareness.destroy(); ydoc.destroy(); } };
}
export { CollabProvider, LocalRelay, Room } from "@dev-usma-07/collab";
export type { ProviderStatus } from "@dev-usma-07/collab";

/** Structural twin of the comment store in @dev-usma-07/extras (kept here so this package does not depend on it). */
export type YjsCommentStore = { get(): any[]; set(t: any): void; remove(id: string): void; subscribe(cb: () => void): () => void };
/**
 * Comment threads shared through the same Y.Doc as the text, so every collaborator sees and can answer them, and they persist with the room.
 * Threads are stored as one JSON value per id, so two people editing different threads never clash; two people editing the *same* thread at the same instant → last writer wins for that thread
 * (replies typed at the same instant can be lost — a known limit).
 */
export function createYjsCommentStore(ydoc: Y.Doc, field = "comments"): YjsCommentStore {
  const m = ydoc.getMap<string>(field);
  const read = () => { const out: any[] = []; m.forEach((v) => { try { out.push(JSON.parse(v)); } catch { /* ignore a malformed remote value */ } }); return out; };
  return {
    get: read,
    set: (t) => { m.set(String(t.id), JSON.stringify(t)); },
    remove: (id) => { m.delete(id); },
    subscribe(cb) { const h = () => cb(); m.observe(h); return () => m.unobserve(h); },
  };
}
