import { NodeSelection, Plugin } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import katex from "katex";
import type { EditorPlugin } from "@dev-usma-07/core";

const MAX_LATEX = 2000;
/** Render LaTeX to MathML (rendered natively by current Chrome/Firefox/Safari, so no fonts or CSS are needed). Never throws; `trust` is off so \href/\includegraphics etc. are inert. */
export function renderMath(latex: string, display = false): { html: string; error: string | null } {
  if (latex.length > MAX_LATEX) return { html: "", error: `Formula is longer than ${MAX_LATEX} characters` };
  try { return { html: katex.renderToString(latex, { output: "mathml", displayMode: display, throwOnError: true, trust: false, strict: "ignore", maxSize: 20, maxExpand: 200 }), error: null }; }
  catch (e) { return { html: "", error: e instanceof Error ? e.message.replace(/^KaTeX parse error: /, "") : "Invalid formula" }; }
}

class MathView implements NodeView {
  dom: HTMLElement;
  constructor(private node: PMNode, private onEdit: (pos: number, node: PMNode) => void, private getPos: () => number | undefined) {
    this.dom = document.createElement("span"); this.dom.className = "ue-math"; this.dom.contentEditable = "false"; this.dom.style.cssText = "cursor:pointer;padding:0 2px"; this.dom.addEventListener("dblclick", () => { const p = this.getPos(); if (p !== undefined) this.onEdit(p, this.node); });
    this.paint();
  }
  private paint() {
    const r = renderMath(this.node.attrs.latex, this.node.attrs.display);
    this.dom.title = this.node.attrs.latex; this.dom.setAttribute("role", "math"); this.dom.setAttribute("aria-label", this.node.attrs.latex);
    if (r.error) { this.dom.textContent = "⚠ " + this.node.attrs.latex; this.dom.style.color = "#b91c1c"; this.dom.title = r.error; } else { this.dom.style.color = ""; this.dom.innerHTML = r.html; }
  }
  update(node: PMNode) { if (node.type !== this.node.type) return false; this.node = node; this.paint(); return true; }
  stopEvent() { return false; }
}

/** Inline/display formulas. Commands: insertMath {latex, display}, editMath {latex, display} (replaces the selected formula). Double-click a formula to edit via the host-supplied `edit` callback. */
type EditFn = (current: { latex: string; display: boolean }) => Promise<{ latex: string; display: boolean } | null>;
export function math(opts: { edit?: EditFn } = {}): EditorPlugin & { setEditHandler(fn: EditFn | undefined): void } {
  return {
    name: "math", version: "0.1.0", setEditHandler(fn) { opts.edit = fn; },
    initialize(ctx) {
      const v = () => ctx.editor.view;
      const valid = (p: any) => typeof p?.latex === "string" && p.latex.trim() && !renderMath(p.latex).error;
      ctx.registerCommand("insertMath", (p) => { if (!valid(p)) return false; const n = v().state.schema.nodes.math.create({ latex: p.latex.trim(), display: !!p.display }); v().dispatch(v().state.tr.replaceSelectionWith(n).scrollIntoView()); return true; });
      ctx.registerCommand("editMath", (p) => { const s = v().state.selection; if (!(s instanceof NodeSelection) || s.node.type.name !== "math" || !valid(p)) return false; v().dispatch(v().state.tr.setNodeMarkup(s.from, undefined, { latex: p.latex.trim(), display: !!p.display })); return true; });
      const edit = async (pos: number, node: PMNode) => {
        if (!opts.edit) return; const r = await opts.edit({ latex: node.attrs.latex, display: node.attrs.display }); if (!r || !valid(r)) return;
        const cur = v().state.doc.nodeAt(pos); if (cur?.type.name === "math") v().dispatch(v().state.tr.setNodeMarkup(pos, undefined, { latex: r.latex.trim(), display: !!r.display }));
      };
      ctx.addProseMirrorPlugin(new Plugin({ props: { nodeViews: { math: (node, _view, getPos) => new MathView(node, edit, getPos) } } }));
    },
  };
}
