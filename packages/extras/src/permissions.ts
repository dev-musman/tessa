import { Plugin, PluginKey } from "prosemirror-state";
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from "prosemirror-transform";
import type { EditorPlugin } from "@dev-usma-07/core";
import { isTrackRewrite, setSuggestingOnView } from "./track";

export type Role = "viewer" | "commenter" | "suggester" | "editor";
export type PermissionsPlugin = EditorPlugin & { readonly role: Role; setRole(r: Role): void };
const key = new PluginKey<Role>("ips-permissions");

/**
 * Per-user capability level enforced inside the editor:
 *  - viewer: no document changes
 *  - commenter: only comment marks may be added/removed (use with comments())
 *  - suggester: only trackable single-paragraph text edits (use with trackChanges(), which is forced on) and comment marks
 *  - editor: everything
 * This is a UX/safety layer in the browser. Real enforcement of who may write is the server's job (roles + canAccess in @dev-usma-07/server; viewers get read-only collab connections).
 */
export function permissions(o: { role?: Role } = {}): PermissionsPlugin {
  let role: Role = o.role ?? "editor"; let editor: any = null;
  const apply = (view = editor?.view) => { if (!view) return; if (editor?.hasCommand?.("suggestingMode") || role === "suggester") setSuggestingOnView(view, role === "suggester"); view.dispatch(view.state.tr.setMeta(key, role)); };
  const plugin: PermissionsPlugin = {
    name: "permissions", version: "0.1.0",
    get role() { return role; }, setRole(r) { role = r; apply(); },
    initialize(ctx) {
      editor = ctx.editor;
      ctx.addProseMirrorPlugin(new Plugin<Role>({
        key, state: { init: () => role, apply: (tr, v) => tr.getMeta(key) ?? v },
        view(v) { queueMicrotask(() => apply(v)); return {}; },
        filterTransaction(tr) {
          if (!tr.docChanged || role === "editor" || tr.getMeta("y-sync$") || tr.getMeta("remote") || tr.getMeta("addToHistory") === false && tr.getMeta("history$")) return true;
          if (role === "viewer") return false;
          if (isTrackRewrite(tr)) return true;
          const commentOnly = tr.steps.every((s) => (s instanceof AddMarkStep || s instanceof RemoveMarkStep) && (s as any).mark.type.name === "comment");
          if (commentOnly) return true;
          if (role === "commenter") return false;
          // suggester: a single text-only replace inside one textblock (the tracker turns it into a suggestion)
          if (tr.steps.length !== 1 || !(tr.steps[0] instanceof ReplaceStep)) return false;
          const s = tr.steps[0] as ReplaceStep; const $a = tr.docs[0].resolve(s.from), $b = tr.docs[0].resolve(s.to);
          const textOnly = (s.slice.content.childCount === 0 || s.slice.content.content.every((n) => n.isText)) && s.slice.openStart === 0 && s.slice.openEnd === 0;
          return $a.parent.isTextblock && $a.sameParent($b) && textOnly;
        },
      }));
      ctx.registerCommand("setRole", (p) => { if (!["viewer", "commenter", "suggester", "editor"].includes(p)) return false; plugin.setRole(p as Role); return true; });
      return () => { editor = null; };
    },
  };
  return plugin;
}
