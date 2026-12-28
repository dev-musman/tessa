import { Plugin, PluginKey } from "prosemirror-state";
import type { EditorPlugin, Tessa } from "@dev-usma-07/core";

export type LimitOptions = { maxWords?: number; maxChars?: number; onLimit?: (info: { words: number; chars: number; maxWords?: number; maxChars?: number }) => void };
const wordsOf = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const key = new PluginKey("ips-limit");

/** Hard limit on document size in words/characters. A transaction that would push the document over the limit (typing, paste, import) is refused; edits that shrink or keep the size are always allowed. */
export function wordLimit(o: LimitOptions): EditorPlugin & { counts(): { words: number; chars: number } } {
  let editor: Tessa | null = null;
  const measure = (doc: any) => { const t = doc.textBetween(0, doc.content.size, " ", " "); return { words: wordsOf(t), chars: t.replace(/\s/g, "").length }; };
  return {
    name: "word-limit", version: "0.1.0",
    counts: () => (editor ? measure(editor.view.state.doc) : { words: 0, chars: 0 }),
    initialize(ctx) {
      editor = ctx.editor;
      ctx.addProseMirrorPlugin(new Plugin({
        key,
        filterTransaction(tr, state) {
          if (!tr.docChanged) return true;
          const before = measure(state.doc), after = measure(tr.doc);
          const over = (o.maxWords !== undefined && after.words > o.maxWords && after.words > before.words) || (o.maxChars !== undefined && after.chars > o.maxChars && after.chars > before.chars);
          if (over) { o.onLimit?.({ ...after, maxWords: o.maxWords, maxChars: o.maxChars }); return false; }
          return true;
        },
      }));
      return () => { editor = null; };
    },
  };
}
