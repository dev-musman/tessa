import type { EditorPlugin } from "@dev-usma-07/core";

/** Image gallery: toggleGallery turns a paragraph that contains only images into a wrapping gallery row (and back). */
export function gallery(): EditorPlugin {
  return {
    name: "gallery", version: "0.1.0",
    initialize(ctx) {
      ctx.registerCommand("toggleGallery", () => {
        const v = ctx.editor.view, { $from } = v.state.selection, parent = $from.parent, { gallery, paragraph, image } = v.state.schema.nodes;
        if (parent.type === gallery) { v.dispatch(v.state.tr.setBlockType($from.before(), $from.after(), paragraph)); return true; }
        if (parent.type !== paragraph) return false;
        let onlyImages = parent.childCount > 0; parent.forEach((c) => { if (c.type !== image && !(c.isText && !c.text!.trim())) onlyImages = false; });
        if (!onlyImages) return false;
        const tr = v.state.tr; // drop whitespace-only text between images, then retype
        const kept: any[] = []; parent.forEach((c) => { if (c.type === image) kept.push(c); });
        tr.replaceWith($from.before(), $from.after(), gallery.create(null, kept)); v.dispatch(tr); return true;
      });
    },
  };
}
