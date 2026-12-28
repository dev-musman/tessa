import { Plugin, PluginKey } from "prosemirror-state";
import type { Mark } from "prosemirror-model";
import type { EditorPlugin, Tessa } from "@dev-usma-07/core";

const key = new PluginKey<{ armed: boolean }>("ips-painter");
export type PainterPlugin = EditorPlugin & { arm(): boolean; cancel(): void; readonly armed: boolean };

/** Format painter: arm() copies the character formatting (and alignment) at the cursor; the next non-empty selection receives it. Links and mentions are never copied. */
export function formatPainter(): PainterPlugin {
  let editor: Tessa | null = null; let marks: readonly Mark[] = []; let align: string | null = null; let armed = false;
  const ed = () => editor!;
  const apply = () => {
    const v = ed().view, { from, to, empty } = v.state.selection; if (empty) return;
    const tr = v.state.tr; const mt = v.state.schema.marks;
    for (const name of Object.keys(mt)) if (name !== "link") tr.removeMark(from, to, mt[name]);
    for (const m of marks) tr.addMark(from, to, m);
    if (align !== null) v.state.doc.nodesBetween(from, to, (n, pos) => { if (n.isTextblock && "align" in n.type.spec.attrs!) tr.setNodeMarkup(pos, undefined, { ...n.attrs, align }); });
    armed = false; v.dispatch(tr.setMeta(key, { armed: false }).scrollIntoView());
  };
  return {
    name: "format-painter", version: "0.1.0",
    get armed() { return armed; },
    arm() {
      const v = ed().view, { $from, empty } = v.state.selection;
      const src = empty ? (v.state.storedMarks ?? $from.marks()) : $from.marksAcross(v.state.selection.$to) ?? $from.marks();
      marks = src.filter((m) => m.type.name !== "link"); align = $from.parent.attrs?.align ?? null; armed = true;
      v.dispatch(v.state.tr.setMeta(key, { armed: true })); return true;
    },
    cancel() { armed = false; if (editor) editor.view.dispatch(editor.view.state.tr.setMeta(key, { armed: false })); },
    initialize(ctx) {
      editor = ctx.editor;
      ctx.registerCommand("formatPainter", () => (armed ? (this.cancel(), true) : this.arm()), () => true);
      ctx.addProseMirrorPlugin(new Plugin({
        key, state: { init: () => ({ armed: false }), apply: (tr, s) => tr.getMeta(key) ?? s },
        view: () => ({ update(view, prev) { if (armed && !view.state.selection.empty && !view.state.selection.eq(prev.selection)) queueMicrotask(() => { if (armed && editor) apply(); }); } }),
        props: { attributes: () => (armed ? { class: "ue-content ue-painting" } : {}) as any },
      }));
      return () => { editor = null; };
    },
  } as PainterPlugin;
}
