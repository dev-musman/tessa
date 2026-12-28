import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { HtmlEditor } from "@dev-usma-07/html-fidelity";
import { diagnose, type SourceDiagnostic } from "./diagnostics";
import { formatHtml } from "./format";

export type SourceEditorOptions = {
  value?: string; readOnly?: boolean; onChange?: (value: string) => void; maxBytes?: number;
  /** Mount a live preview (sandboxed, remote resources blocked) next to the code. Updated debounced from the source. */
  preview?: HTMLElement | null; previewDebounceMs?: number;
};
export class SourceEditor {
  readonly view: EditorView; private ro = new Compartment(); private preview: HtmlEditor | null = null; private timer: ReturnType<typeof setTimeout> | null = null; private destroyed = false;
  constructor(host: HTMLElement, private opts: SourceEditorOptions = {}) {
    const lint = linter((v) => this.toLint(diagnose(v.state.doc.toString())), { delay: 300 });
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: opts.value ?? "", extensions: [lineNumbers(), lintGutter(), history(), drawSelection(), highlightActiveLine(), highlightSelectionMatches(), closeBrackets(), autocompletion(), html({ matchClosingTags: true, autoCloseTags: true }), lint, keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]), EditorView.lineWrapping, this.ro.of(EditorState.readOnly.of(!!opts.readOnly)),
        EditorView.contentAttributes.of({ "aria-label": "HTML source", spellcheck: "false" }),
        EditorView.updateListener.of((u) => { if (u.docChanged) { opts.onChange?.(this.getValue()); this.schedulePreview(); } })] }),
    });
    if (opts.preview) { this.preview = new HtmlEditor(opts.preview, { content: opts.value ?? "", readOnly: true, remoteResources: "block", height: "100%" }); }
  }
  private toLint(ds: SourceDiagnostic[]): Diagnostic[] { const n = this.view.state.doc.length; return ds.map((d) => ({ from: Math.min(d.from, n), to: Math.min(Math.max(d.to, d.from), n), severity: d.severity, message: d.message, source: d.source })); }
  private schedulePreview() { if (!this.preview) return; if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { if (this.destroyed) return; try { this.preview!.setHTML(this.getValue()); } catch { /* invalid input keeps the last good preview */ } }, this.opts.previewDebounceMs ?? 250); }
  getValue(): string { return this.view.state.doc.toString(); }
  setValue(v: string) { this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: v } }); }
  setReadOnly(v: boolean) { this.view.dispatch({ effects: this.ro.reconfigure(EditorState.readOnly.of(v)) }); }
  diagnostics(): SourceDiagnostic[] { return diagnose(this.getValue()); }
  /** Replace the source by its pretty-printed form (one undo step in the source editor). */
  format() { this.setValue(formatHtml(this.getValue())); }
  focus() { this.view.focus(); }
  destroy() { this.destroyed = true; if (this.timer) clearTimeout(this.timer); this.preview?.destroy(); this.view.destroy(); }
}
