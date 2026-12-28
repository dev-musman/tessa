/** Undo/redo for a live DOM, built on MutationObserver records. Undo restores the *same* nodes, so unrelated content is untouched. */
export class DomHistory {
  private undoStack: MutationRecord[][] = []; private redoStack: MutationRecord[][] = [];
  private obs: MutationObserver; private current: MutationRecord[] = []; private lastAt = 0; private paused = false;
  constructor(private root: Node, MO: typeof MutationObserver, private opts: { depth?: number; groupMs?: number; onChange?: () => void } = {}) {
    this.obs = new MO((recs) => this.onRecords(recs));
    this.obs.observe(root, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true });
  }
  private onRecords(recs: MutationRecord[]) {
    if (this.paused || !recs.length) return;
    const now = Date.now(); const textOnly = recs.every((r) => r.type === "characterData") && this.current.every((r) => r.type === "characterData");
    if (this.current.length && !(textOnly && now - this.lastAt < (this.opts.groupMs ?? 700))) this.commit();
    this.current.push(...recs); this.lastAt = now; this.redoStack = []; this.opts.onChange?.();
  }
  /** Close the current group (call before/after discrete commands). */
  commit() { this.sync(); if (this.current.length) { this.undoStack.push(this.current); this.current = []; if (this.undoStack.length > (this.opts.depth ?? 200)) this.undoStack.shift(); } }
  private sync() { const r = this.obs.takeRecords(); if (r.length) this.onRecords(r); }
  /** Run `fn`; its DOM changes form exactly one history step. */
  transact(fn: () => void) { this.commit(); fn(); this.commit(); }
  /** Apply DOM changes without recording them (UI chrome such as contenteditable toggles). */
  silent(fn: () => void) { this.sync(); this.paused = true; try { fn(); } finally { this.obs.takeRecords(); this.paused = false; } }
  canUndo() { this.sync(); return this.undoStack.length > 0 || this.current.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo(): Node | null { this.commit(); const g = this.undoStack.pop(); if (!g) return null; const { touched, inverse } = this.applyInverse(g); this.redoStack.push(inverse); this.opts.onChange?.(); return touched; }
  redo(): Node | null { const g = this.redoStack.pop(); if (!g) return null; const { touched, inverse } = this.applyInverse(g); this.undoStack.push(inverse); this.opts.onChange?.(); return touched; }
  private applyInverse(group: MutationRecord[]): { touched: Node | null; inverse: MutationRecord[] } {
    this.sync(); this.paused = true; let touched: Node | null = null;
    try {
      for (let i = group.length - 1; i >= 0; i--) {
        const r = group[i];
        if (r.type === "characterData") { (r.target as CharacterData).data = r.oldValue ?? ""; touched = r.target; }
        else if (r.type === "attributes") { const el = r.target as Element; if (r.oldValue === null) el.removeAttribute(r.attributeName!); else el.setAttribute(r.attributeName!, r.oldValue); touched = el; }
        else {
          r.addedNodes.forEach((n) => { if (n.parentNode === r.target) r.target.removeChild(n); });
          const ref = r.nextSibling && r.nextSibling.parentNode === r.target ? r.nextSibling : null;
          r.removedNodes.forEach((n) => { r.target.insertBefore(n, ref); }); touched = r.target;
        }
      }
    } finally { /* capture what we just did so the opposite stack can reverse it */ }
    const inverse = this.obs.takeRecords(); this.paused = false;
    return { touched, inverse };
  }
  clear() { this.undoStack = []; this.redoStack = []; this.current = []; this.obs.takeRecords(); }
  destroy() { this.obs.disconnect(); this.undoStack = []; this.redoStack = []; this.current = []; }
}
