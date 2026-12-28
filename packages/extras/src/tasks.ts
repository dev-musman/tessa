import { Plugin } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import { wrapInList } from "prosemirror-schema-list";
import type { EditorPlugin } from "@dev-usma-07/core";

class TaskItemView implements NodeView {
  dom: HTMLElement; contentDOM: HTMLElement; private box?: HTMLInputElement; private task: boolean;
  constructor(private node: PMNode, private view: EditorView, private getPos: () => number | undefined) {
    this.task = node.attrs.checked !== null;
    if (!this.task) { this.dom = this.contentDOM = document.createElement("li"); return; }
    this.dom = document.createElement("li"); this.dom.style.cssText = "list-style:none;display:flex;gap:8px;align-items:baseline"; this.dom.setAttribute("data-ue-task", node.attrs.checked ? "done" : "todo");
    const box = (this.box = document.createElement("input")); box.type = "checkbox"; box.checked = !!node.attrs.checked; box.contentEditable = "false"; box.setAttribute("aria-label", "Task done");
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("change", () => { const pos = this.getPos(); if (pos === undefined || !this.view.editable) { box.checked = !box.checked; return; } this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, checked: box.checked })); });
    this.contentDOM = document.createElement("div"); this.contentDOM.style.flex = "1"; this.dom.append(box, this.contentDOM);
  }
  update(node: PMNode) {
    if (node.type !== this.node.type || (node.attrs.checked !== null) !== this.task) return false;
    this.node = node; if (this.task && this.box) { this.box.checked = !!node.attrs.checked; this.dom.setAttribute("data-ue-task", node.attrs.checked ? "done" : "todo"); this.dom.style.textDecoration = ""; this.contentDOM.style.opacity = node.attrs.checked ? ".6" : ""; }
    return true;
  }
  stopEvent(e: Event) { return e.target === this.box; }
  ignoreMutation(m: any) { return !this.contentDOM.contains(m.target) && m.type !== "selection"; }
}

/** Checklists: list items carry `checked: null | boolean`. Commands: taskList (toggle selection into/out of a checklist), toggleTask (tick the item at the cursor). */
export function tasks(): EditorPlugin {
  return {
    name: "tasks", version: "0.1.0",
    initialize(ctx) {
      const v = () => ctx.editor.view;
      ctx.registerCommand("taskList", () => {
        const view = v(); let { state } = view; const { from, to } = state.selection;
        const items: { pos: number; node: PMNode }[] = [];
        state.doc.nodesBetween(from, to, (n, pos) => { if (n.type.name === "list_item") items.push({ pos, node: n }); });
        if (!items.length) { if (!wrapInList(state.schema.nodes.bullet_list)(state, view.dispatch)) return false; state = view.state; items.length = 0; state.doc.nodesBetween(state.selection.from, state.selection.to, (n, pos) => { if (n.type.name === "list_item") items.push({ pos, node: n }); }); }
        const allTasks = items.every((i) => i.node.attrs.checked !== null);
        const tr = state.tr; for (const i of items) tr.setNodeMarkup(i.pos, undefined, { ...i.node.attrs, checked: allTasks ? null : (i.node.attrs.checked ?? false) });
        view.dispatch(tr); return true;
      });
      ctx.registerCommand("toggleTask", () => {
        const view = v(), { $from } = view.state.selection;
        for (let d = $from.depth; d > 0; d--) { const n = $from.node(d); if (n.type.name === "list_item" && n.attrs.checked !== null) { view.dispatch(view.state.tr.setNodeMarkup($from.before(d), undefined, { ...n.attrs, checked: !n.attrs.checked })); return true; } }
        return false;
      });
      ctx.registerShortcut("Mod-Alt-Enter", "toggleTask");
      ctx.addProseMirrorPlugin(new Plugin({ props: { nodeViews: { list_item: (node, view, getPos) => new TaskItemView(node, view, getPos) } } }));
    },
  };
}
