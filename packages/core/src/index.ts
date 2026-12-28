import { EditorState, Plugin, TextSelection, NodeSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { history, undo, redo, undoDepth, closeHistory } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, chainCommands, createParagraphNear, liftEmptyBlock, newlineInCode, splitBlockKeepMarks } from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { CellSelection, columnResizing, tableEditing, fixTables, handlePaste as pasteCells, isInTable } from "prosemirror-tables";
import { DOMParser as PMParser, Fragment, Slice, type Node as PMNode } from "prosemirror-model";
import { schema, SCHEMA_VERSION } from "@dev-usma-07/schema";
import { isSafeUrl } from "@dev-usma-07/sanitization";
import { toEmailHtml, type EmailOptions, type EmailResult } from "@dev-usma-07/email";
import { toPortableHtml, toPlainText, countWords, toEnvelope, migrateJson, tableToTsv, type DocumentEnvelope } from "@dev-usma-07/serialization";
import { capturePayload, processClipboard, htmlToSlice, looksLikeFroala, sanitizeHtmlOnly, type FidelityReport, type PasteMode } from "@dev-usma-07/clipboard";
import { collectMentions, collectAssets, type AssetRef, type MentionRef } from "@dev-usma-07/serialization";
import { MentionController, createMentionPlugin, insertMentionAt, type MentionsConfig, type MentionEntity, type MentionState } from "@dev-usma-07/mentions";
import { MediaController, createMediaPlugin, type MediaConfig, type UploadTask, type MediaError } from "@dev-usma-07/media";
import { createAutolinkPlugin, setLinkCommand, removeLinkCommand, checkLink, openLink, type LinksConfig, type LinkCheck } from "@dev-usma-07/links";
import type { ConversionReport } from "@dev-usma-07/import-export";
import * as F from "@dev-usma-07/formatting";
import * as T from "@dev-usma-07/tables";

export type EditorErrorCode = "DESTROYED" | "UNKNOWN_COMMAND" | "INVALID_ARGUMENT" | "INVALID_JSON" | "SCHEMA_TOO_NEW" | "SAVE_FAILED" | "CONFLICT" | "PLUGIN_ERROR" | "PLUGIN_DEPENDENCY" | "PASTE_FAILED" | "UPLOADS_PENDING" | "MEDIA_REJECTED" | "INVALID_LINK" | "NOT_CONFIGURED" | "IMPORT_FAILED";
export class EditorError extends Error {
  constructor(public code: EditorErrorCode, message: string, public cause?: unknown) { super(message); this.name = "EditorError"; }
}

export type EditorEvents = {
  change: { envelope: DocumentEnvelope };
  selectionChange: { active: F.ActiveState };
  paste: { report: FidelityReport };
  /** A link was clicked while editing (and not opened). "pos" is the document position where the link starts. */
  linkClick: { href: string; pos: number };
  save: { envelope: DocumentEnvelope };
  saveStatus: { status: "saved" | "dirty" | "saving" | "error" };
  mentionInsert: { mention: MentionRef }; mentionRemove: { mention: MentionRef }; mentionState: MentionState; upload: { task: UploadTask };
  error: EditorError;
  imported: { report: ConversionReport; kind: string };
  focus: void; blur: void; destroy: void;
};

export type CommandFn = (payload?: any) => boolean;
export type PluginContext = {
  editor: Tessa;
  registerCommand(name: string, fn: CommandFn, canRun?: (payload?: any) => boolean): void;
  registerShortcut(key: string, command: string, payload?: any): void;
  addProseMirrorPlugin(p: Plugin): void;
  /** Remove the built-in local undo history (a plugin such as collaboration supplies its own undo/redo commands). */
  disableBuiltinHistory(): void;
  on<K extends keyof EditorEvents>(e: K, cb: (p: EditorEvents[K]) => void): () => void;
};
export type EditorPlugin = {
  name: string; version: string; dependencies?: string[];
  initialize(ctx: PluginContext): void | (() => void);
};

export type EditorOptions = {
  content?: string; json?: unknown; readOnly?: boolean; placeholder?: string; documentId?: string; historyDepth?: number;
  paste?: { defaultMode?: PasteMode; showOptions?: boolean };
  mentions?: MentionsConfig; media?: MediaConfig; links?: LinksConfig;
  plugins?: EditorPlugin[];
  /** Native browser spell-check: true (default), false, or a BCP-47 language such as "fr". (A server-side spell-check service is not provided.) */
  spellcheck?: boolean | string;
  events?: { onChange?: (e: EditorEvents["change"]) => void; onSave?: (e: EditorEvents["save"]) => void | Promise<void>; onError?: (e: EditorError) => void; onPaste?: (e: EditorEvents["paste"]) => void; onMentionInsert?: (e: EditorEvents["mentionInsert"]) => void; onMentionRemove?: (e: EditorEvents["mentionRemove"]) => void; onUpload?: (e: EditorEvents["upload"]) => void };
  /** Called on save(); must resolve with the new revision id. Rejecting with code CONFLICT is surfaced as such. */
  saveAdapter?: (env: DocumentEnvelope, baseRevision: string | null) => Promise<{ revision: string }>;
  autosaveMs?: number;
  /** Debounce for change events (ms). */
  changeDebounceMs?: number;
};

type Listener = (p: any) => void;
const globalPlugins = new Map<string, EditorPlugin>();

let idCounter = 0;
export type MentionPatch = { label?: string; url?: string | null; status?: "active" | "deleted" | "inaccessible" };
export class Tessa {
  static registerPlugin(p: EditorPlugin) { globalPlugins.set(p.name, p); }
  static readonly schemaVersion = SCHEMA_VERSION;

  readonly view: EditorView;
  readonly root: HTMLElement;
  private listeners = new Map<string, Set<Listener>>();
  private commands = new Map<string, { run: CommandFn; can?: (p?: any) => boolean }>();
  private extraPlugins: Plugin[] = [];
  private shortcuts: Record<string, any> = {};
  private cleanups: (() => void)[] = [];
  private destroyed = false;
  private savedDoc: PMNode;
  private revision: string | null = null;
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private pasteMode: PasteMode;
  private lastPaste: { payload: ReturnType<typeof capturePayload>; from: number; to: number } | null = null;
  readonly mentions: MentionController | null = null;
  readonly media: MediaController | null = null;
  documentId: string;
  lastPasteReport: FidelityReport | null = null;

  constructor(target: string | HTMLElement, private opts: EditorOptions = {}) {
    const el = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
    if (!el) throw new EditorError("INVALID_ARGUMENT", `Editor target not found: ${String(target)}`);
    this.root = el;
    this.documentId = opts.documentId ?? `doc_${Date.now().toString(36)}_${++idCounter}`;
    this.pasteMode = opts.paste?.defaultMode ?? "keep-source";
    this.runPlugins();
    const builtin: Plugin[] = [];
    if (opts.mentions && opts.mentions.enabled !== false) { (this as any).mentions = new MentionController(opts.mentions, () => (this as any).view ?? null); builtin.push(createMentionPlugin(opts.mentions, this.mentions!)); }
    if (opts.media) { (this as any).media = new MediaController(opts.media, () => (this as any).view ?? null); builtin.push(createMediaPlugin(this.media!)); this.media!.reportRejected = (e: MediaError) => { const err = new EditorError("MEDIA_REJECTED", e.message, e); this.opts.events?.onError?.(err); this.emit("error", err); }; }
    if (opts.links?.autolink !== false) builtin.push(createAutolinkPlugin(opts.links ?? {}));
    const doc = this.initialDoc();
    this.savedDoc = doc;
    const state = EditorState.create({
      doc,
      plugins: [
        ...builtin,
        ...(this.builtinHistory ? [history({ depth: opts.historyDepth ?? 200, newGroupDelay: 500 })] : []),
        keymap({
          "Mod-z": () => this.undo(), "Mod-y": () => this.redo(), "Shift-Mod-z": () => this.redo(),
          "Mod-b": F.toggleBold, "Mod-i": F.toggleItalic, "Mod-u": F.toggleUnderline, Tab: (s, d) => T.goToNextCell(1)(s, d) || F.indent(s, d), "Shift-Tab": (s, d) => T.goToNextCell(-1)(s, d) || F.outdent(s, d),
          ...Object.fromEntries(Object.entries(this.shortcuts).map(([k, v]) => [k, () => this.executeCommand(v.command, v.payload)])),
        }),
        keymap({ Enter: chainCommands(newlineInCode, F.splitList, createParagraphNear, liftEmptyBlock, splitBlockKeepMarks), "Shift-Enter": F.insertLineBreak }),
        keymap(baseKeymap),
        columnResizing({ cellMinWidth: 40 }), tableEditing(), dropCursor(), gapCursor(),
        placeholderPlugin(opts.placeholder),
        ...this.extraPlugins,
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.view = new EditorView(el, {
      state, editable: () => !this.readOnly,
      attributes: { class: "ue-content", role: "textbox", "aria-multiline": "true", spellcheck: this.opts.spellcheck === false ? "false" : "true", ...(typeof this.opts.spellcheck === "string" ? { lang: this.opts.spellcheck } : {}) },
      dispatchTransaction: function (this: EditorView, tr) { self.dispatch(tr, this); }, // plugins (e.g. collaboration) may dispatch while the view is still being constructed
      handlePaste: (_v, event) => this.handlePaste(event),
      handleDOMEvents: { click: (_v, e) => this.handleLinkClick(e as MouseEvent), focus: () => { this.emit("focus", undefined); return false; }, blur: () => { this.emit("blur", undefined); return false; } },
    });
    this.readOnly = !!opts.readOnly;
    this.mentions?.subscribe((s) => this.emit("mentionState", s));
    this.media?.subscribe((task) => { this.opts.events?.onUpload?.({ task }); this.emit("upload", { task }); });
    this.commands.set("imageAttrs", { run: (p) => this.setImageAttrs(p ?? {}), can: () => !!this.selectedImage() });
    this.commands.set("insertMention", { run: (p) => { this.insertMention(p); return true; } });
    this.view.setProps({ editable: () => !this.readOnly });
    this.fixTablesNow();
  }

  private readOnly = false;
  private builtinHistory = true;

  private initialDoc(): PMNode {
    try {
      if (this.opts.json) return this.docFromJson(this.opts.json);
      if (this.opts.content) return looksLikeFroala(this.opts.content) ? this.docFromHtmlSafe(this.opts.content).doc : this.docFromHtml(sanitizeHtmlOnly(this.opts.content)); // Froala / legacy markup is converted first (see clipboard/froala.ts); everything else is at least sanitised
    } catch (e) { this.fail(e); }
    return schema.nodes.doc.createAndFill()!;
  }
  private docFromHtml(html: string): PMNode {
    return PMParser.fromSchema(schema).parse(new window.DOMParser().parseFromString(html, "text/html").body);
  }
  private docFromJson(json: any): PMNode {
    try {
      const wrapped = json && typeof json === "object" && "content" in json && "schemaVersion" in json ? json : { schemaVersion: SCHEMA_VERSION, content: json };
      if (wrapped.schemaVersion > SCHEMA_VERSION) throw new EditorError("SCHEMA_TOO_NEW", `Document schema v${wrapped.schemaVersion} is newer than v${SCHEMA_VERSION}`);
      const n = schema.nodeFromJSON(migrateJson(wrapped.content, wrapped.schemaVersion));
      n.check();
      return n;
    } catch (e) { throw e instanceof EditorError ? e : new EditorError("INVALID_JSON", "Invalid document JSON", e); }
  }

  // ---- plugins -------------------------------------------------------------------------------------------------
  private runPlugins() {
    const all = new Map<string, EditorPlugin>(); const initd = new Set<string>();
    for (const p of [...globalPlugins.values(), ...(this.opts.plugins ?? [])]) all.set(p.name, p);
    const init = (p: EditorPlugin, stack: string[] = []) => {
      if (initd.has(p.name)) return;
      if (stack.includes(p.name)) throw new EditorError("PLUGIN_DEPENDENCY", `Circular plugin dependency: ${[...stack, p.name].join(" -> ")}`);
      for (const d of p.dependencies ?? []) { const dep = all.get(d); if (!dep) throw new EditorError("PLUGIN_DEPENDENCY", `Plugin "${p.name}" requires missing plugin "${d}"`); init(dep, [...stack, p.name]); }
      const ctx: PluginContext = {
        editor: this,
        registerCommand: (n, fn, can) => this.commands.set(n, { run: fn, can }),
        registerShortcut: (key, command, payload) => { this.shortcuts[key] = { command, payload }; },
        addProseMirrorPlugin: (pl) => this.extraPlugins.push(pl),
        disableBuiltinHistory: () => { this.builtinHistory = false; },
        on: (e, cb) => this.on(e, cb),
      };
      try { const c = p.initialize(ctx); if (typeof c === "function") this.cleanups.push(c); } catch (e) { throw new EditorError("PLUGIN_ERROR", `Plugin "${p.name}" failed to initialize`, e); }
      initd.add(p.name);
    };
    all.forEach((p) => init(p)); this.pluginMap = all;
  }
  private pluginMap = new Map<string, EditorPlugin>();
  /** The plugin instance registered under `name` (e.g. "find-replace"), for plugin-specific APIs. */
  getPlugin<T extends EditorPlugin = EditorPlugin>(name: string): T | undefined { return this.pluginMap.get(name) as T | undefined; }

  // ---- events --------------------------------------------------------------------------------------------------
  on<K extends keyof EditorEvents>(event: K, cb: (p: EditorEvents[K]) => void): () => void {
    let s = this.listeners.get(event); if (!s) this.listeners.set(event, (s = new Set()));
    s.add(cb as Listener);
    return () => this.off(event, cb);
  }
  off<K extends keyof EditorEvents>(event: K, cb: (p: EditorEvents[K]) => void) { this.listeners.get(event)?.delete(cb as Listener); }
  private emit<K extends keyof EditorEvents>(event: K, payload: EditorEvents[K]) {
    this.listeners.get(event)?.forEach((cb) => { try { cb(payload); } catch (e) { console.error(e); } });
  }
  private fail(e: unknown): never {
    const err = e instanceof EditorError ? e : new EditorError("INVALID_ARGUMENT", e instanceof Error ? e.message : String(e), e);
    this.opts.events?.onError?.(err); this.emit("error", err); throw err;
  }
  private assertLive() { if (this.destroyed) throw new EditorError("DESTROYED", "Editor has been destroyed"); }

  // ---- dispatch ------------------------------------------------------------------------------------------------
  private dispatch(tr: Transaction, view: EditorView = this.view) {
    if (this.destroyed) return;
    const prev = view.state;
    view.updateState(prev.apply(tr));
    if (tr.docChanged) {
      this.emit("saveStatus", { status: "dirty" });
      if (this.changeTimer) clearTimeout(this.changeTimer);
      this.changeTimer = setTimeout(() => { this.changeTimer = null; if (!this.destroyed) { const e = { envelope: this.getEnvelope() }; this.opts.events?.onChange?.(e); this.emit("change", e); } }, this.opts.changeDebounceMs ?? 150);
      if (this.opts.autosaveMs && this.opts.saveAdapter) {
        if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
        this.autosaveTimer = setTimeout(() => { this.save().catch(() => {}); }, this.opts.autosaveMs);
      }
    }
    if (tr.docChanged && this.opts.mentions) this.diffMentions(prev.doc, view.state.doc);
    if (tr.docChanged || tr.selectionSet || tr.storedMarksSet) this.emit("selectionChange", { active: F.activeState(view.state) });
  }
  private diffMentions(a: PMNode, b: PMNode) {
    const key = (m: MentionRef) => m.entityType + "\u0000" + m.id;
    const ma = new Map(collectMentions(a).map((m) => [key(m), m])), mb = new Map(collectMentions(b).map((m) => [key(m), m]));
    for (const [k, m] of mb) if (!ma.has(k)) { const e = { mention: m }; this.opts.events?.onMentionInsert?.(e); this.emit("mentionInsert", e); }
    for (const [k, m] of ma) if (!mb.has(k)) { const e = { mention: m }; this.opts.events?.onMentionRemove?.(e); this.emit("mentionRemove", e); }
  }
  private fixTablesNow() {
    const tr = fixTables(this.view.state);
    if (tr) this.view.dispatch(tr.setMeta("addToHistory", false));
  }

  // ---- clipboard -----------------------------------------------------------------------------------------------
  private handleLinkClick(e: MouseEvent): boolean {
    const a = e.button === 0 ? (e.target as Element | null)?.closest?.("a[href]") : null; if (!a || !this.view.dom.contains(a)) return false;
    const href = a.getAttribute("href")!;
    // never let the browser follow the link itself: it could replace the page the editor is in
    if (this.readOnly || e.ctrlKey || e.metaKey || this.opts.links?.openOnClick) { e.preventDefault(); openLink(href, this.opts.links); return true; }
    if (this.view.state.selection.empty) this.emit("linkClick", { href, pos: this.view.posAtDOM(a, 0) });
    return false;
  }
  /** Insert processed clipboard content at the selection. It is its own undo step, so the paste options replace exactly this paste. */
  private applyPaste(res: Exclude<ReturnType<typeof processClipboard>, { kind: "none" }>): void {
    const send = (tr: Transaction) => this.view.dispatch(closeHistory(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste")));
    const { state } = this.view; const { $from, empty } = state.selection;
    if (res.kind === "text") return send(state.tr.replaceSelectionWith(schema.text(res.text), true));
    const slice = htmlToSlice(res.html); const nodes = slice.content; const isTable = (n?: PMNode | null) => n?.type.name === "table";
    // cells pasted into a table fill the cells from the cursor on, like a spreadsheet; a single cell is inserted as text
    if (nodes.childCount === 1 && isTable(nodes.firstChild) && isInTable(state)) {
      let cells = 0; nodes.firstChild!.descendants((n) => { if (n.type.spec.tableRole === "cell" || n.type.spec.tableRole === "header_cell") cells++; return cells < 2; });
      if ((cells > 1 || state.selection instanceof CellSelection) && pasteCells({ state, dispatch: send } as unknown as EditorView, null as unknown as ClipboardEvent, slice)) return;
    }
    // a table pasted on an empty line takes the place of that line, with a line after it to go on typing
    const line = $from.parent; const endsInTable = isTable(nodes.lastChild);
    if (empty && $from.depth && line.isTextblock && !line.content.size && (isTable(nodes.firstChild) || endsInTable)) {
      const parent = $from.node(-1), at = $from.index(-1); const add = endsInTable && at === parent.childCount - 1;
      const whole = this.docFromHtml(res.html).content; // unlike a slice, complete nodes: a blank last cell gets its paragraph
      const all = add ? whole.append(Fragment.from(schema.nodes.paragraph.create())) : whole;
      if (parent.canReplace(at, at + 1, all)) {
        const tr = state.tr.replaceWith($from.before(), $from.after(), all); const end = $from.before() + all.size;
        // Chromium keeps a stale caret when a table is inserted before the line that holds it, and would put the next typed letter
        // in front of the table. Placing the cursor in the pasted content first, then on the line, makes it start afresh.
        send(tr.setSelection(TextSelection.near(tr.doc.resolve($from.before()), 1)));
        this.view.dispatch(this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(end), endsInTable && !add ? 1 : -1)).scrollIntoView());
        return;
      }
    }
    send(state.tr.replaceSelection(slice));
  }
  private handlePaste(event: ClipboardEvent): boolean {
    if (this.readOnly) return true;
    const payload = capturePayload(event.clipboardData);
    if (this.media && payload.files.length && !payload.html && !payload.text) return false; // media plugin handles pure file pastes
    const inCode = this.view.state.selection.$from.parent.type.spec.code;
    if (inCode) return false; // plain paste into code blocks
    let res: ReturnType<typeof processClipboard>;
    try { res = processClipboard(payload, { mode: this.pasteMode, linkify: this.opts.links?.autolink !== false }); }
    catch (e) {
      // never lose the user's paste: report and fall back to plain text
      const err = new EditorError("PASTE_FAILED", "Clipboard processing failed; pasted as plain text", e);
      this.opts.events?.onError?.(err); this.emit("error", err);
      if (payload.text) { event.preventDefault(); this.view.dispatch(this.view.state.tr.insertText(payload.text).scrollIntoView()); return true; }
      return false;
    }
    this.lastPasteReport = res.report;
    event.preventDefault();
    if (res.kind === "none") { this.emit("paste", { report: res.report }); return true; }
    const before = this.view.state.selection.from;
    this.applyPaste(res);
    this.lastPaste = { payload, from: before, to: this.view.state.selection.to };
    this.opts.events?.onPaste?.({ report: res.report });
    this.emit("paste", { report: res.report });
    return true;
  }
  /** Re-apply the last paste under a different paste option (undoes it first). */
  repasteAs(mode: PasteMode): FidelityReport | null {
    this.assertLive();
    if (!this.lastPaste) return null;
    const { payload, from } = this.lastPaste;
    undo(this.view.state, (tr) => this.view.dispatch(tr));
    this.view.dispatch(this.view.state.tr.setSelection(TextSelection.near(this.view.state.doc.resolve(Math.min(from, this.view.state.doc.content.size)))));
    const res = processClipboard(payload, { mode, linkify: this.opts.links?.autolink !== false });
    this.lastPasteReport = res.report;
    if (res.kind !== "none") this.applyPaste(res);
    this.lastPaste = { payload, from, to: this.view.state.selection.to };
    this.emit("paste", { report: res.report });
    return res.report;
  }
  setPasteMode(m: PasteMode) { this.pasteMode = m; }

  // ---- content API ---------------------------------------------------------------------------------------------
  get doc() { return this.view.state.doc; }
  getHTML(): string { this.assertLive(); return toPortableHtml(this.doc); }
  /** Email-ready export (inlined CSS, Outlook attributes, plain-text alternative, compatibility report) of the current rich-text document. Mentions become links. */
  getEmailHTML(options: EmailOptions = {}): EmailResult { this.assertLive(); return toEmailHtml(toPortableHtml(this.doc, { fullDocument: true, title: options.title ?? "", mentions: "link" }), options); }
  getFullHTML(title = ""): string { this.assertLive(); return toPortableHtml(this.doc, { fullDocument: true, title }); }
  /** Replace the document from untrusted HTML. Returns the same fidelity/sanitisation report as paste (what was kept, normalised, removed). */
  setHTML(html: string) { this.assertLive(); const r = this.docFromHtmlSafe(html); this.replaceDoc(r.doc); return r.report; }
  getJSON(): unknown { this.assertLive(); return this.doc.toJSON(); }
  setJSON(json: unknown) { this.assertLive(); this.replaceDoc(this.docFromJson(json)); }
  getText(): string { this.assertLive(); return toPlainText(this.doc); }
  getSelectedText(): string { const { from, to } = this.view.state.selection; return this.doc.textBetween(from, to, "\n"); }
  getSelectedHTML(): string {
    const { from, to } = this.view.state.selection;
    return toPortableHtml(schema.nodes.doc.create(null, this.doc.slice(from, to).content.firstChild?.type.name ? (this.doc.slice(from, to).content as any) : undefined) as PMNode);
  }
  insertText(text: string) { this.assertLive(); this.view.dispatch(this.view.state.tr.insertText(text).scrollIntoView()); }
  insertHTML(html: string) {
    this.assertLive();
    const res = processClipboard({ html, text: null, rtf: null, files: [], types: ["text/html"] }, { mode: "keep-source" });
    if (res.kind === "html") this.view.dispatch(this.view.state.tr.replaceSelection(htmlToSlice(res.html)).scrollIntoView());
    return res.report;
  }
  private docFromHtmlSafe(html: string) {
    const res = processClipboard({ html, text: null, rtf: null, files: [], types: ["text/html"] }, { mode: "keep-source" });
    return { doc: this.docFromHtml(res.kind === "html" ? res.html : ""), report: res.report };
  }
  private replaceDoc(doc: PMNode) {
    const { state } = this.view;
    this.view.dispatch(state.tr.replaceWith(0, state.doc.content.size, doc.content).setMeta("addToHistory", true));
    this.fixTablesNow();
  }
  getEnvelope(): DocumentEnvelope { return toEnvelope(this.doc, { documentId: this.documentId, revision: this.revision ?? "0" }); }
  getWordCount(): number { return countWords(this.getText()); }
  getCharacterCount(): number { return this.getText().replace(/\s/g, "").length; }
  getSelection() { const { from, to } = this.view.state.selection; return { from, to }; }
  setSelection(s: { from: number; to?: number }) {
    this.assertLive();
    const max = this.doc.content.size; const a = Math.max(0, Math.min(s.from, max)), b = Math.max(0, Math.min(s.to ?? s.from, max));
    this.view.dispatch(this.view.state.tr.setSelection(TextSelection.between(this.doc.resolve(a), this.doc.resolve(b))));
  }
  /** Insert a mention at the selection. */
  insertMention(entity: MentionEntity, trigger = "@") {
    this.assertLive();
    if (!entity?.id || !entity.label) throw new EditorError("INVALID_ARGUMENT", "Mention needs id and label");
    const { from, to } = this.view.state.selection; insertMentionAt(this.view, entity, { character: trigger, entityType: entity.type }, from, to);
  }
  getMentions(): MentionRef[] { this.assertLive(); return collectMentions(this.doc); }
  getAssets(): AssetRef[] { this.assertLive(); return collectAssets(this.doc); }
  /** Re-resolve mentions against the host directory. Return null for inaccessible, {status:"deleted"} for removed, or new label/url for renamed; undefined/throw leaves it unchanged. */
  async refreshMentions(resolve: (m: MentionRef) => Promise<MentionPatch | null | undefined> | MentionPatch | null | undefined): Promise<number> {
    this.assertLive(); const out = new Map<string, MentionPatch>();
    for (const m of collectMentions(this.doc)) { let r: MentionPatch | null | undefined; try { r = await resolve(m); } catch { r = undefined; } if (r === undefined) continue; out.set(m.entityType + "\u0000" + m.id, r === null ? { status: "inaccessible" } : r); }
    this.assertLive(); const tr = this.view.state.tr; let n = 0;
    this.doc.descendants((node, pos) => { if (node.type.name !== "mention") return; const r = out.get(node.attrs.entityType + "\u0000" + node.attrs.id); if (!r) return; const next = { ...node.attrs, label: r.label ?? node.attrs.label, url: r.url !== undefined ? r.url : node.attrs.url, status: r.status ?? "active" }; if (JSON.stringify(next) !== JSON.stringify(node.attrs)) { tr.setNodeMarkup(pos, undefined, next); n++; } });
    if (n) this.view.dispatch(tr); return n;
  }
  /** Insert an image from a URL. Works without an upload adapter; unsafe URLs are refused. */
  insertImageUrl(url: string, alt = "") { this.assertLive(); if (this.media) return this.media.insertImageUrl(url, alt); if (this.readOnly || !isSafeUrl(url, "image")) return false; this.view.dispatch(closeHistory(this.view.state.tr.replaceSelectionWith(schema.nodes.image.create({ src: url, alt: alt || null })).scrollIntoView())); return true; }
  selectedImage(): { pos: number; node: PMNode } | null { const s = this.view.state.selection; return s instanceof NodeSelection && s.node.type.name === "image" ? { pos: s.from, node: s.node } : this.media?.selectedImage() ?? null; }
  setImageAttrs(attrs: Record<string, any>): boolean {
    if (this.media) return this.media.setImageAttrs(attrs);
    const sel = this.selectedImage(); if (!sel || this.readOnly) return false;
    const allowed = ["alt", "title", "width", "height", "align", "border", "radius"]; const next: Record<string, any> = {};
    for (const k of allowed) if (k in attrs) next[k] = attrs[k] === "" ? null : attrs[k];
    if (next.align && !["left", "center", "right"].includes(next.align)) return false;
    const tr = this.view.state.tr.setNodeMarkup(sel.pos, undefined, { ...sel.node.attrs, ...next });
    this.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, sel.pos))); return true;
  }
  insertFiles(files: File[]) { this.assertLive(); if (!this.media) throw new EditorError("NOT_CONFIGURED", "Configure the media option first"); const r = this.media.insertFiles(files); r.rejected.forEach((e) => this.media!.reportRejected(e)); return r; }
  checkLink(href: string): LinkCheck { return checkLink(href, this.opts.links); }
  async pickLink() { const p = this.opts.links?.pick; if (!p) throw new EditorError("NOT_CONFIGURED", "links.pick is not configured"); const r = await p(); if (r) this.executeCommand("link", r); return r; }
  // ---- import / export (lazy: the converters are only loaded when used) -----------------------------------------------
  /** Export to a file format. docx/xlsx return bytes plus a report of what could not be carried over; the editor content is never changed. */
  async exportAs(format: "docx" | "xlsx" | "csv" | "markdown", opts: { title?: string; resolveImage?: (src: string) => any } = {}): Promise<{ data: ArrayBuffer | string; mime: string; extension: string; report: ConversionReport }> {
    this.assertLive();
    const m = await import("@dev-usma-07/import-export");
    if (format === "docx") { const r = await m.exportDocx(this.doc, opts); return { data: r.data, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extension: "docx", report: r.report }; }
    if (format === "xlsx") { const r = await m.exportXlsx(this.doc); return { data: r.data, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx", report: r.report }; }
    if (format === "csv") { const r = m.exportCsv(this.doc); return { data: r.csv, mime: "text/csv;charset=utf-8", extension: "csv", report: r.report }; }
    if (format === "markdown") { const r = m.exportMarkdown(this.doc); return { data: r.markdown, mime: "text/markdown", extension: "md", report: r.report }; }
    throw new EditorError("INVALID_ARGUMENT", `Unknown export format: ${String(format)}`);
  }
  /** Import a user-selected file (.docx .xlsx .xlsm .doc .xls .csv .rtf .pdf .md .html .txt). The result goes through the same sanitiser as paste. One undo step. "insert" with the cursor in a table adds the content after that table. */
  async importFile(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }, opts: { mode?: "replace" | "insert" } = {}): Promise<ConversionReport> {
    this.assertLive();
    const m = await import("@dev-usma-07/import-export");
    let r: Awaited<ReturnType<typeof m.importFile>>;
    try { r = await m.importFile(file); } catch (e) { const err = new EditorError("IMPORT_FAILED", e instanceof Error ? e.message : "Import failed", e); this.opts.events?.onError?.(err); this.emit("error", err); throw err; }
    this.assertLive();
    const st = this.view.state;
    this.view.dispatch(closeHistory((opts.mode === "insert" && T.findTable(st.selection.$from) ? st.tr.insert(st.selection.$from.after(1), r.doc.content) : opts.mode === "insert" ? st.tr.replaceSelection(new Slice(r.doc.content, 0, 0)) : st.tr.replaceWith(0, st.doc.content.size, r.doc.content)).scrollIntoView().setMeta("uiEvent", "import")));
    this.fixTablesNow();
    this.emit("imported", { report: r.report, kind: r.kind });
    return r.report;
  }
  copyTableTsv(): string | null { const t = T.findTable(this.view.state.selection.$from); return t ? tableToTsv(t.node) : null; }

  // ---- commands ------------------------------------------------------------------------------------------------
  private builtin(name: string, p: any): F.Command | null {
    const t = T as any;
    const map: Record<string, F.Command> = {
      bold: F.toggleBold, italic: F.toggleItalic, underline: F.toggleUnderline, strike: F.toggleStrike, superscript: F.toggleSuperscript,
      subscript: F.toggleSubscript, code: F.toggleCode, fontFamily: F.setFontFamily(p), fontSize: F.setFontSize(p), color: F.setTextColor(p),
      highlight: F.setHighlight(p), letterSpacing: F.setLetterSpacing(p), align: F.setAlign(p), lineHeight: F.setLineHeight(p),
      paragraphSpacing: F.setParagraphSpacing(p?.before ?? null, p?.after ?? null), direction: F.setDirection(p), paragraphBackground: F.setParagraphBackground(p),
      firstLineIndent: F.setFirstLineIndent(p), indent: F.indent, outdent: F.outdent, heading: F.setHeading(p ?? 0), bulletList: F.toggleBulletList,
      orderedList: F.toggleOrderedList(p ?? null), listStyle: F.setListStyle(p ?? null), restartNumbering: F.restartNumbering(p ?? 1),
      blockquote: F.toggleBlockquote, codeBlock: F.toggleCodeBlock, horizontalRule: F.insertHorizontalRule,
      link: setLinkCommand(p ?? { href: "" }, this.opts.links), unlink: removeLinkCommand, clearFormatting: F.clearFormatting,
      uppercase: F.changeCase("upper"), lowercase: F.changeCase("lower"), titleCase: F.changeCase("title"),
      undo, redo,
      insertTable: T.insertTable(p ?? { rows: 3, cols: 3 }), addRowBefore: t.addRowBefore, addRowAfter: t.addRowAfter, addColumnBefore: t.addColumnBefore, addColumnAfter: t.addColumnAfter,
      deleteRow: t.deleteRow, deleteColumn: t.deleteColumn, deleteTable: t.deleteTable, mergeCells: t.mergeCells, splitCell: t.splitCell,
      toggleHeaderRow: t.toggleHeaderRow, toggleHeaderColumn: t.toggleHeaderColumn, duplicateRow: T.duplicateRow, selectTable: T.selectTable,
      cellBackground: T.setCellBackground(p ?? null), rowBackground: T.setRowBackground(p ?? null), cellVerticalAlign: T.setCellVerticalAlign(p ?? null), cellHorizontalAlign: T.setCellHorizontalAlign(p ?? null),
      cellPadding: T.setCellPadding(p ?? null), cellBorders: T.setCellBorders(p?.target ?? "all", p?.border ?? null), tableAttrs: T.setTableAttrs(p ?? {}), stripes: T.applyStripes(p?.even ?? null, p?.odd ?? null),
      moveRowUp: T.moveRow(-1), moveRowDown: T.moveRow(1), moveColumnLeft: T.moveColumn(-1), moveColumnRight: T.moveColumn(1), columnWidth: T.setColumnWidth(p?.width ?? null), tablePreset: T.applyTablePreset(p),
    };
    return map[name] ?? null;
  }
  executeCommand(name: string, payload?: any): boolean {
    this.assertLive();
    const custom = this.commands.get(name);
    if (custom) { if (this.readOnly && !/^(find|undo$|redo$|aiCancel$)/.test(name)) return false; try { if (!/^(find|undo$|redo$|aiCancel$|formatPainter$)/.test(name)) this.view.dispatch(closeHistory(this.view.state.tr)); return custom.run(payload); } catch (e) { throw new EditorError("PLUGIN_ERROR", `Command "${name}" failed`, e); } }
    const cmd = this.builtin(name, payload);
    if (!cmd) throw new EditorError("UNKNOWN_COMMAND", `Unknown command: ${name}`);
    if (this.readOnly && name !== "undo" && name !== "redo") return false;
    // every explicit command is its own undo step
    this.view.dispatch(closeHistory(this.view.state.tr));
    return cmd(this.view.state, (tr) => this.view.dispatch(tr));
  }
  /** True when `name` is a built-in or plugin-registered command (use it to show/hide optional toolbar buttons). */
  hasCommand(name: string): boolean { return this.commands.has(name) || this.builtin(name, undefined) !== null; }
  canExecute(name: string, payload?: any): boolean {
    this.assertLive();
    const custom = this.commands.get(name); if (custom) return custom.can ? custom.can(payload) : true;
    const cmd = this.builtin(name, payload); if (!cmd) return false;
    return !this.readOnly && cmd(this.view.state);
  }
  getActiveState() { return F.activeState(this.view.state); }

  undo() { const c = this.commands.get("undo"); return c ? c.run() : undo(this.view.state, (tr) => this.view.dispatch(tr)); }
  redo() { const c = this.commands.get("redo"); return c ? c.run() : redo(this.view.state, (tr) => this.view.dispatch(tr)); }
  undoDepth() { return this.builtinHistory ? undoDepth(this.view.state) : 0; }
  focus() { this.view.focus(); }
  blur() { (this.view.dom as HTMLElement).blur(); }
  setReadOnly(v: boolean) { this.readOnly = v; this.view.setProps({ editable: () => !v }); this.root.classList.toggle("ue-readonly", v); }
  isReadOnly() { return this.readOnly; }

  // ---- persistence ---------------------------------------------------------------------------------------------
  get isDirty(): boolean { return !this.doc.eq(this.savedDoc); }
  async save(): Promise<DocumentEnvelope> {
    this.assertLive();
    if (this.media?.hasUnsettled()) { const e = new EditorError("UPLOADS_PENDING", "Uploads are still running or failed; finish, retry or remove them before saving"); this.opts.events?.onError?.(e); this.emit("error", e); throw e; }
    const env = this.getEnvelope();
    this.emit("saveStatus", { status: "saving" });
    try {
      if (this.opts.saveAdapter) { const r = await this.opts.saveAdapter(env, this.revision); this.revision = r.revision; env.revision = r.revision; }
      else { this.revision = String(Number(this.revision ?? 0) + 1); env.revision = this.revision; }
      this.savedDoc = this.doc;
      await this.opts.events?.onSave?.({ envelope: env });
      this.emit("save", { envelope: env }); this.emit("saveStatus", { status: "saved" });
      return env;
    } catch (e) {
      this.emit("saveStatus", { status: "error" });
      const err = e instanceof EditorError ? e : new EditorError("SAVE_FAILED", "Save failed", e);
      this.opts.events?.onError?.(err); this.emit("error", err); throw err;
    }
  }
  reset() { this.assertLive(); this.replaceDoc(this.savedDoc); }

  destroy() {
    if (this.destroyed) return;
    this.emit("destroy", undefined);
    this.destroyed = true;
    if (this.changeTimer) clearTimeout(this.changeTimer);
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.media?.dispose(); this.mentions?.close();
    this.cleanups.forEach((c) => { try { c(); } catch (e) { console.error(e); } });
    this.view.destroy();
    this.listeners.clear(); this.commands.clear();
  }
}

function placeholderPlugin(text?: string) {
  return new Plugin({
    props: {
      attributes: (state): { [k: string]: string } => (text && state.doc.childCount === 1 && state.doc.firstChild!.isTextblock && state.doc.firstChild!.content.size === 0 ? { "data-placeholder": text, class: "ue-content ue-empty" } : {}),
    },
  });
}
export { schema, SCHEMA_VERSION, F as formatting, T as tables };
export type { Slice };
