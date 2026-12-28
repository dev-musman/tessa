import { processClipboard, capturePayload } from "@dev-usma-07/clipboard";
import type { LinksConfig } from "@dev-usma-07/links";
import { FidelityDocument, UI_ATTR, htmlText, inventory } from "./model";
import { sanitizeFidelityHtml, type FidelityLimits, type FidelityReport } from "./sanitize";
import { patchDocument, type PatchStats } from "./patch";
import { DomHistory } from "./history";
import * as C from "./commands";

export type HtmlEditorErrorCode = "DESTROYED" | "UNKNOWN_COMMAND" | "INVALID_ARGUMENT" | "LIMIT_EXCEEDED" | "SAVE_FAILED" | "NOT_READY";
export class HtmlEditorError extends Error { constructor(public code: HtmlEditorErrorCode, message: string, public cause?: unknown) { super(message); this.name = "HtmlEditorError"; } }

export type HtmlEnvelope = { documentId: string; schemaVersion: number; mode: "html" | "email"; content: string; html: string; text: string; mentions: never[]; assets: string[]; metadata: Record<string, unknown>; revision: string };
export type HtmlEditorEvents = { change: { envelope: HtmlEnvelope }; selectionChange: { active: HtmlActiveState }; error: HtmlEditorError; saveStatus: { status: "saved" | "dirty" | "saving" | "error" }; ready: void; destroy: void; imported: { report: FidelityReport } };
export type HtmlActiveState = { bold: boolean; italic: boolean; underline: boolean; strike: boolean; link: string | null; editable: boolean };
export type HtmlEditorOptions = {
  mode?: "html" | "email"; content?: string; readOnly?: boolean; documentId?: string; title?: string;
  /** "iframe": sandboxed isolated surface (default). "none": detached DOM only (tests / server-side processing). */
  isolation?: "iframe" | "none";
  /** Remote images/fonts/backgrounds: blocked by default (tracking protection). */
  remoteResources?: "block" | "allow";
  /** cid: -> displayable URL (blob/data) for inline email images. The stored HTML keeps the cid: reference. */
  cidMap?: Record<string, string>;
  viewportWidth?: number | null;
  links?: LinksConfig; limits?: Partial<FidelityLimits>; changeDebounceMs?: number; height?: number | string;
  saveAdapter?: (env: HtmlEnvelope, baseRevision: string | null) => Promise<{ revision: string }>;
  events?: { onChange?: (e: HtmlEditorEvents["change"]) => void; onError?: (e: HtmlEditorError) => void };
};

const ALLOWED_INPUT = new Set(["insertText", "insertCompositionText", "insertReplacementText", "deleteContentBackward", "deleteContentForward", "deleteWordBackward", "deleteWordForward", "deleteSoftLineBackward", "deleteSoftLineForward", "deleteByCut", "deleteContent", "deleteHardLineBackward", "deleteHardLineForward", "deleteByDrag"]);
const UI_STYLE = `[contenteditable=true]{outline:1px dashed transparent;cursor:text}[contenteditable=true]:hover{outline-color:#93c5fd}[contenteditable=true]:focus{outline:2px solid #2563eb;outline-offset:1px}::selection{background:#bfdbfe}`;

export class HtmlEditor {
  readonly mode: "html" | "email";
  readonly ready: Promise<void>;
  private doc: Document; private win: Window & typeof globalThis;
  private doctype: string | null; private isFragment: boolean; private report: FidelityReport;
  private iframe: HTMLIFrameElement | null = null; private host: HTMLElement | null;
  private history: DomHistory | null = null;
  private listeners = new Map<string, Set<(p: any) => void>>();
  private destroyed = false; private readOnly: boolean; private savedHtml = ""; private revision: string | null = null;
  private changeTimer: ReturnType<typeof setTimeout> | null = null; private manualRange: Range | null = null;
  private remote: "block" | "allow"; private cleanup: (() => void)[] = [];
  documentId: string;

  constructor(target: string | HTMLElement | null, private opts: HtmlEditorOptions = {}) {
    this.mode = opts.mode ?? "html"; this.readOnly = !!opts.readOnly; this.remote = opts.remoteResources ?? "block";
    this.documentId = opts.documentId ?? `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.win = (globalThis as any).window;
    const f = this.parse(opts.content ?? "<p></p>");
    this.doc = f.doc; this.doctype = f.doctype; this.report = f.report; this.isFragment = f.isFragment;
    this.host = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
    if ((opts.isolation ?? "iframe") === "iframe") {
      if (!this.host) throw new HtmlEditorError("INVALID_ARGUMENT", "Editor target not found");
      this.ready = this.mountIframe();
    } else { this.startHistory(this.win); this.savedHtml = this.getHTML(); this.ready = Promise.resolve(); }
  }

  private parse(html: string) {
    try { return FidelityDocument.parse(html, { limits: this.opts.limits, win: this.win }); }
    catch (e: any) { throw new HtmlEditorError(e?.code === "LIMIT_EXCEEDED" ? "LIMIT_EXCEEDED" : "INVALID_ARGUMENT", e?.message ?? "Invalid HTML", e); }
  }
  private csp(): string {
    const r = this.remote === "allow";
    return `default-src 'none'; img-src data: blob:${r ? " https: http:" : ""}; style-src 'unsafe-inline'; font-src data:${r ? " https:" : ""}; media-src 'none'; frame-src 'none'; script-src 'none'; form-action 'none'; base-uri 'none'`;
  }

  // ---- surface ------------------------------------------------------------------------------------------------------
  private mountIframe(): Promise<void> {
    const iframe = (this.iframe = document.createElement("iframe"));
    iframe.setAttribute("sandbox", "allow-same-origin"); // no scripts, forms, popups or top navigation, whatever the content
    iframe.setAttribute("title", this.opts.title ?? "Email content"); iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.style.cssText = `border:0;width:${this.opts.viewportWidth ? this.opts.viewportWidth + "px" : "100%"};display:block;margin:0 auto;background:#fff;height:${typeof this.opts.height === "number" ? this.opts.height + "px" : this.opts.height ?? "480px"}`;
    const shell = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${this.csp()}" ${UI_ATTR}><style ${UI_ATTR}>${UI_STYLE}</style></head><body></body></html>`;
    return new Promise<void>((resolve) => {
      iframe.addEventListener("load", () => { if (this.destroyed) return resolve(); this.populate(iframe); resolve(); }, { once: true });
      iframe.srcdoc = shell; this.host!.appendChild(iframe);
    });
  }
  private populate(iframe: HTMLIFrameElement) {
    const d = iframe.contentDocument!, w = iframe.contentWindow as Window & typeof globalThis;
    const src = this.doc;
    for (const a of Array.from(src.documentElement.attributes)) d.documentElement.setAttribute(a.name, a.value);
    for (const a of Array.from(src.body.attributes)) d.body.setAttribute(a.name, a.value);
    Array.from(src.head.childNodes).forEach((n) => d.head.appendChild(d.importNode(n, true)));
    Array.from(src.body.childNodes).forEach((n) => d.body.appendChild(d.importNode(n, true)));
    this.doc = d; this.win = w; this.applyCidMap();
    this.startHistory(w); this.markIslands(); this.wireEvents(d); this.savedHtml = this.getHTML();
    this.emit("ready", undefined); this.emit("imported", { report: this.report });
  }
  private applyCidMap() {
    const map = this.opts.cidMap; if (!map) return;
    this.history?.silent(() => this.doc.querySelectorAll("img[src^='cid:' i]").forEach((img) => { const cid = img.getAttribute("src")!.slice(4).replace(/^<|>$/g, ""); const u = map[cid]; if (u) { img.setAttribute("data-ue-orig-src", img.getAttribute("src")!); img.setAttribute("src", u); } }));
  }
  private startHistory(win: Window & typeof globalThis) {
    this.history?.destroy();
    this.history = new DomHistory(this.doc.documentElement, win.MutationObserver, { onChange: () => this.scheduleChange() });
  }
  private markIslands() {
    this.history?.silent(() => {
      this.doc.querySelectorAll("[contenteditable]").forEach((e) => e.removeAttribute("contenteditable"));
      if (this.readOnly) return;
      C.findIslands(this.doc.body).forEach((e) => e.setAttribute("contenteditable", "true"));
    });
  }
  private wireEvents(d: Document) {
    const on = <K extends keyof DocumentEventMap>(t: K, fn: (e: DocumentEventMap[K]) => void) => { d.addEventListener(t, fn as any, true); this.cleanup.push(() => d.removeEventListener(t, fn as any, true)); };
    on("click", (e) => { if ((e.target as Element)?.closest?.("a")) e.preventDefault(); });
    on("dragover", (e) => e.preventDefault()); on("drop", (e) => e.preventDefault());
    on("selectionchange", () => this.emit("selectionChange", { active: this.getActiveState() }));
    on("keydown", (e) => {
      if (!(e.ctrlKey || e.metaKey)) return; const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); this.undo(); } else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); this.redo(); }
      else if (k === "b") { e.preventDefault(); this.executeCommand("bold"); } else if (k === "i") { e.preventDefault(); this.executeCommand("italic"); } else if (k === "u") { e.preventDefault(); this.executeCommand("underline"); }
    });
    on("paste", (e) => this.onPaste(e as ClipboardEvent));
    on("beforeinput", (e) => this.onBeforeInput(e as InputEvent));
  }
  private onBeforeInput(e: InputEvent) {
    if (this.readOnly) return e.preventDefault();
    const t = e.inputType;
    if (t === "insertParagraph" || t === "insertLineBreak") { e.preventDefault(); this.insertLineBreak(); return; }
    if (t === "historyUndo") { e.preventDefault(); this.undo(); return; } if (t === "historyRedo") { e.preventDefault(); this.redo(); return; }
    if (t === "insertFromPaste" || t === "insertFromPasteAsQuotation") { e.preventDefault(); return; } // handled by the paste event
    if (!ALLOWED_INPUT.has(t)) e.preventDefault(); // formatting, drops, transposes: only our own commands change structure
  }
  private onPaste(e: ClipboardEvent) {
    e.preventDefault(); if (this.readOnly) return;
    const range = this.currentRange(); if (!range || !this.islandOf(range.startContainer)) return;
    try {
      const res = processClipboard(capturePayload(e.clipboardData), { mode: "keep-source", win: this.win });
      this.history?.transact(() => {
        range.deleteContents();
        if (res.kind === "text") this.insertText(range, res.text);
        else if (res.kind === "html") { const tmp = new this.win.DOMParser().parseFromString(res.html, "text/html").body; const frag = C.flattenToInline(tmp); const imp = this.doc.importNode(frag, true); const last = imp.lastChild; range.insertNode(imp); if (last) range.setStartAfter(last); range.collapse(true); }
      });
      this.restore(range);
    } catch (err) { this.fail(new HtmlEditorError("INVALID_ARGUMENT", "Paste failed", err)); }
  }
  private insertText(range: Range, text: string) {
    const parts = text.replace(/\r\n?/g, "\n").split("\n"); const frag = this.doc.createDocumentFragment();
    parts.forEach((p, i) => { if (i) frag.appendChild(this.doc.createElement("br")); if (p) frag.appendChild(this.doc.createTextNode(p)); });
    const last = frag.lastChild; range.insertNode(frag); if (last) range.setStartAfter(last); range.collapse(true);
  }
  private insertLineBreak() {
    const range = this.currentRange(); if (!range || !this.islandOf(range.startContainer)) return;
    this.history?.transact(() => {
      range.deleteContents(); const br = this.doc.createElement("br"); range.insertNode(br);
      if (!br.nextSibling || (br.nextSibling.nodeType === 3 && !(br.nextSibling as Text).data)) br.after(this.doc.createElement("br")); // ghost br keeps the caret visible
      range.setStartAfter(br); range.collapse(true);
    });
    this.restore(range);
  }
  private islandOf(n: Node | null): Element | null { const e = n && (n.nodeType === 1 ? (n as Element) : n.parentElement); return (e?.closest?.("[contenteditable=true]") as Element | null) ?? null; }

  // ---- selection ----------------------------------------------------------------------------------------------------
  private currentRange(): Range | null {
    if (this.manualRange) return this.manualRange;
    const s = this.win.getSelection?.(); if (!s || !s.rangeCount) return null;
    const r = s.getRangeAt(0); return this.doc.contains(r.commonAncestorContainer) ? r : null;
  }
  /** Programmatic selection (used by tests and host integrations). */
  setRange(range: Range | null) { this.manualRange = range; }
  private restore(r: Range) { if (this.manualRange) { this.manualRange = r; return; } const s = this.win.getSelection?.(); if (s) { s.removeAllRanges(); s.addRange(r); } }
  getActiveState(): HtmlActiveState {
    const r = this.currentRange(); const root = this.doc.body;
    if (!r) return { bold: false, italic: false, underline: false, strike: false, link: null, editable: false };
    const a = r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement; const link = a?.closest("a")?.getAttribute("href") ?? null;
    return { bold: C.isInlineActive(root, r, "bold"), italic: C.isInlineActive(root, r, "italic"), underline: C.isInlineActive(root, r, "underline"), strike: C.isInlineActive(root, r, "strike"), link, editable: !!this.islandOf(r.startContainer) };
  }

  // ---- public API ---------------------------------------------------------------------------------------------------
  private assertLive() { if (this.destroyed) throw new HtmlEditorError("DESTROYED", "Editor has been destroyed"); }
  getHTML(): string { this.assertLive(); return FidelityDocument.serialize(this.doc, this.doctype, { fragment: this.isFragment }); }
  getFullHTML(): string { this.assertLive(); return FidelityDocument.serialize(this.doc, this.doctype); }
  getText(): string { this.assertLive(); return htmlText(this.doc.body); }
  getImportReport(): FidelityReport { return this.report; }
  getDocument(): Document { return this.doc; }
  getSelectedText(): string { return this.currentRange()?.toString() ?? ""; }
  getEnvelope(): HtmlEnvelope {
    const html = this.getHTML();
    return { documentId: this.documentId, schemaVersion: 1, mode: this.mode, content: html, html, text: this.getText(), mentions: [], assets: Array.from(this.doc.querySelectorAll("img[src]")).map((i) => i.getAttribute("data-ue-orig-src") ?? i.getAttribute("src")!).filter(Boolean), metadata: { doctype: this.doctype, fragment: this.isFragment }, revision: this.revision ?? "0" };
  }
  /** Replace content via a targeted DOM patch: unchanged nodes keep identity, and the whole change is one undo step. Throws (changing nothing) if the HTML is rejected. */
  setHTML(html: string): PatchStats {
    this.assertLive(); const f = this.parse(html);
    let st!: PatchStats; this.history?.transact(() => { st = patchDocument(this.doc, f.doc); });
    this.doctype = f.doctype; this.isFragment = f.isFragment; this.report = f.report; this.applyCidMap(); this.markIslands(); this.emit("imported", { report: f.report }); return st;
  }
  /** Insert sanitised HTML (fidelity policy; conditional comments and tables allowed) at the selection or end of body. */
  insertHTML(html: string) {
    this.assertLive(); const f = this.parse(html); const range = this.currentRange();
    this.history?.transact(() => {
      const nodes = Array.from(f.doc.body.childNodes).map((n) => this.doc.importNode(n, true));
      const isl = range && this.islandOf(range.startContainer);
      if (range && isl && nodes.every((n) => n.nodeType === 3 || (n.nodeType === 1 && C.INLINE_TAGS.has((n as Element).tagName)))) { range.deleteContents(); const last = nodes[nodes.length - 1]; nodes.forEach((n) => range.insertNode(n)); void last; }
      else if (range && !this.manualRange && !isl) this.doc.body.appendChild(this.fragment(nodes));
      else { const blk = range ? (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement)?.closest("p,div,td,th,li,h1,h2,h3,h4,h5,h6,table") : null; const anchor = (blk?.closest("table") ?? blk) ?? null; if (anchor && anchor !== this.doc.body) anchor.after(this.fragment(nodes)); else this.doc.body.appendChild(this.fragment(nodes)); }
    });
    this.markIslands();
  }
  private fragment(nodes: Node[]) { const f = this.doc.createDocumentFragment(); nodes.forEach((n) => f.appendChild(n)); return f; }

  executeCommand(name: string, payload?: any): boolean {
    this.assertLive(); if (this.readOnly && name !== "undo" && name !== "redo") return false;
    if (name === "undo") return this.undo(); if (name === "redo") return this.redo();
    if (name === "insertHTML") { this.insertHTML(String(payload)); return true; }
    const range = this.currentRange(); if (!range) return false; const root = this.doc.body;
    const run = (fn: () => boolean) => { let ok = false; this.history?.transact(() => { ok = fn(); }); if (ok) this.restore(range); this.scheduleChange(); return ok; };
    switch (name) {
      case "bold": case "italic": case "underline": case "strike": return run(() => C.toggleInline(root, range, name));
      case "color": return run(() => C.applyTextStyle(root, range, { color: payload ?? null }));
      case "highlight": return run(() => C.applyTextStyle(root, range, { "background-color": payload ?? null }));
      case "fontSize": return run(() => C.applyTextStyle(root, range, { "font-size": payload ?? null }));
      case "fontFamily": return run(() => C.applyTextStyle(root, range, { "font-family": payload ?? null }));
      case "clearFormatting": return run(() => C.clearInline(root, range));
      case "align": return run(() => C.setBlockStyle(root, range, { "text-align": payload ?? null }));
      case "lineHeight": return run(() => C.setBlockStyle(root, range, { "line-height": payload ?? null }));
      case "blockBackground": return run(() => C.setBlockStyle(root, range, { "background-color": payload ?? null }));
      case "link": return run(() => C.setLink(root, range, String(payload?.href ?? ""), { title: payload?.title, target: payload?.target }, this.opts.links));
      case "unlink": return run(() => C.removeLink(root, range));
      default: throw new HtmlEditorError("UNKNOWN_COMMAND", `Unknown command: ${name}`);
    }
  }
  canExecute(name: string): boolean {
    if (this.destroyed) return false; if (name === "undo") return !!this.history?.canUndo(); if (name === "redo") return !!this.history?.canRedo();
    const r = this.currentRange(); if (!r || this.readOnly) return false; const isl = !!this.islandOf(r.startContainer);
    if (["bold", "italic", "underline", "strike", "color", "highlight", "fontSize", "fontFamily", "clearFormatting", "link"].includes(name)) return isl && !r.collapsed;
    return isl || name === "insertHTML";
  }
  undo(): boolean { this.assertLive(); const t = this.history?.undo(); if (!t) return false; this.markIslands(); this.caretAt(t); this.scheduleChange(); return true; }
  redo(): boolean { this.assertLive(); const t = this.history?.redo(); if (!t) return false; this.markIslands(); this.caretAt(t); this.scheduleChange(); return true; }
  private caretAt(n: Node) { if (this.manualRange) return; try { const r = this.doc.createRange(); if (n.isConnected) { r.selectNodeContents(n); r.collapse(false); const s = this.win.getSelection?.(); s?.removeAllRanges(); s?.addRange(r); } } catch { /* ignore */ } }
  setReadOnly(v: boolean) { this.readOnly = v; this.markIslands(); }
  isReadOnly() { return this.readOnly; }
  /** Desktop/mobile preview: resizes the isolated surface so @media rules respond. */
  setViewportWidth(px: number | null) { if (this.iframe) this.iframe.style.width = px ? px + "px" : "100%"; }
  /** Allow or block remote images/fonts. Rebuilds the isolated surface (a CSP cannot be loosened on a loaded document). */
  async setRemoteResources(mode: "block" | "allow") {
    this.assertLive(); if (mode === this.remote) return; this.remote = mode;
    if (!this.iframe) return;
    const html = this.getFullHTML(); const f = this.parse(html); this.iframe.remove(); this.history?.destroy(); this.cleanup.forEach((c) => c()); this.cleanup = [];
    this.doc = f.doc; this.win = (globalThis as any).window; await this.mountIframe();
  }
  get isDirty(): boolean { return this.getHTML() !== this.savedHtml; }
  async save(): Promise<HtmlEnvelope> {
    this.assertLive(); const env = this.getEnvelope(); this.emit("saveStatus", { status: "saving" });
    try { if (this.opts.saveAdapter) { const r = await this.opts.saveAdapter(env, this.revision); this.revision = r.revision; } else this.revision = String(Number(this.revision ?? 0) + 1); env.revision = this.revision!; this.savedHtml = env.html; this.emit("saveStatus", { status: "saved" }); return env; }
    catch (e) { this.emit("saveStatus", { status: "error" }); const err = new HtmlEditorError("SAVE_FAILED", "Save failed", e); this.fail(err); throw err; }
  }
  /** What converting this HTML into the structured rich-text schema would lose (computed by comparing feature inventories). */
  static inventoryOf(html: string, win?: Window & typeof globalThis) { const p = sanitizeFidelityHtml(html, { win }); return inventory(p.doc.documentElement); }

  on<K extends keyof HtmlEditorEvents>(e: K, cb: (p: HtmlEditorEvents[K]) => void): () => void { let s = this.listeners.get(e); if (!s) this.listeners.set(e, (s = new Set())); s.add(cb); return () => s!.delete(cb); }
  private emit<K extends keyof HtmlEditorEvents>(e: K, p: HtmlEditorEvents[K]) { this.listeners.get(e)?.forEach((cb) => { try { cb(p); } catch (x) { console.error(x); } }); }
  private fail(e: HtmlEditorError) { this.opts.events?.onError?.(e); this.emit("error", e); }
  private scheduleChange() {
    this.emit("saveStatus", { status: "dirty" }); if (this.changeTimer) clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => { this.changeTimer = null; if (this.destroyed) return; const e = { envelope: this.getEnvelope() }; this.opts.events?.onChange?.(e); this.emit("change", e); }, this.opts.changeDebounceMs ?? 150);
  }
  focus() { this.iframe?.contentWindow?.focus(); }
  destroy() {
    if (this.destroyed) return; this.emit("destroy", undefined); this.destroyed = true;
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.cleanup.forEach((c) => c()); this.cleanup = []; this.history?.destroy(); this.iframe?.remove(); this.listeners.clear();
  }
}
export function mountViewer(target: HTMLElement, html: string, opts: Omit<HtmlEditorOptions, "readOnly" | "content"> = {}) { return new HtmlEditor(target, { ...opts, content: html, readOnly: true }); }
