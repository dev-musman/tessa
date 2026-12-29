import { Tessa, type EditorOptions } from "@dev-usma-07/core";
import type { PasteMode, FidelityReport } from "@dev-usma-07/clipboard";
import type { MentionState, MentionEntity } from "@dev-usma-07/mentions";
import { linkRangeAt, openLink } from "@dev-usma-07/links";
import { resolveLocale, localizeTree, type Translator, type Catalogue } from "@dev-usma-07/i18n";
import css from "./styles.css?raw";
import { createTablePicker, createTablePanel } from "./tableui";
import { createFindPanel, createCharPicker, createSourceView } from "./extrasui";
import { createReviewPanel } from "./reviewui";
import { openImageEditor, IMAGE_EDITOR_STRINGS } from "./imageeditor";
export { openImageEditor, IMAGE_EDITOR_STRINGS };
import { EMOJI, SPECIAL } from "./chars";
import { hasIcon, iconUrl } from "./icons";

type Btn = { id: string; label: string; title: string; cmd: string; payload?: any; active?: (s: ReturnType<Tessa["getActiveState"]>) => boolean };

type Item = Btn | "fontFamily" | "fontSize" | "heading" | "color" | "highlight" | "lineHeight" | "tableInsert" | "link" | "image" | "attachment" | "mentionBtn" | "extras" | "files" | "fullscreen" | "source";
const GROUPS: { name: string; items: Item[]; end?: boolean }[] = [
  { name: "History", items: [{ id: "undo", label: "↶", title: "Undo (Ctrl+Z)", cmd: "undo" }, { id: "redo", label: "↷", title: "Redo (Ctrl+Y)", cmd: "redo" }] },
  { name: "Style", items: ["heading", "fontFamily", "fontSize"] },
  { name: "Text", items: [
    { id: "bold", label: "B", title: "Bold (Ctrl+B)", cmd: "bold", active: (s) => s.bold }, { id: "italic", label: "I", title: "Italic (Ctrl+I)", cmd: "italic", active: (s) => s.italic },
    { id: "underline", label: "U", title: "Underline (Ctrl+U)", cmd: "underline", active: (s) => s.underline }, { id: "strike", label: "S", title: "Strikethrough", cmd: "strike", active: (s) => s.strike },
    { id: "sup", label: "x²", title: "Superscript", cmd: "superscript", active: (s) => s.sup }, { id: "sub", label: "x₂", title: "Subscript", cmd: "subscript", active: (s) => s.sub },
    "color", "highlight", { id: "clear", label: "Tx", title: "Clear formatting", cmd: "clearFormatting" }] },
  { name: "Paragraph", items: [
    { id: "ul", label: "• List", title: "Bulleted list", cmd: "bulletList", active: (s) => s.list === "bullet" }, { id: "ol", label: "1. List", title: "Numbered list", cmd: "orderedList", active: (s) => s.list === "ordered" },
    { id: "left", label: "⇤", title: "Align left", cmd: "align", payload: "left" }, { id: "center", label: "≡", title: "Align center", cmd: "align", payload: "center" },
    { id: "right", label: "⇥", title: "Align right", cmd: "align", payload: "right" }, { id: "justify", label: "☰", title: "Justify", cmd: "align", payload: "justify" },
    { id: "outdent", label: "⇠", title: "Outdent", cmd: "outdent" }, { id: "indent", label: "⇢", title: "Indent", cmd: "indent" },
    "lineHeight", { id: "quote", label: "❝", title: "Blockquote", cmd: "blockquote", active: (s) => s.blockquote },
    { id: "hr", label: "―", title: "Horizontal rule", cmd: "horizontalRule" },
    { id: "rtl", label: "RTL", title: "Right-to-left", cmd: "direction", payload: "rtl" }, { id: "ltr", label: "LTR", title: "Left-to-right", cmd: "direction", payload: "ltr" }] },
  { name: "Insert", items: ["link", "image", "tableInsert", "attachment", "mentionBtn"] },
  { name: "Document", items: ["files"] },
  { name: "Extras", items: ["extras"] },
  { name: "View", items: ["fullscreen", "source"], end: true },
];
/** Froala-style button names accepted by `toolbarButtons`, mapped to Tessa control ids. */
const BUTTON_ALIAS: Record<string, string> = { strikeThrough: "strike", subscript: "sub", superscript: "sup", paragraphFormat: "heading", textColor: "color", backgroundColor: "highlight", alignLeft: "left", alignCenter: "center", alignRight: "right", alignJustify: "justify", formatUL: "ul", formatOL: "ol", insertLink: "link", insertImage: "image", insertTable: "tableInsert", insertHR: "hr", clearFormatting: "clear", html: "source" };
const SWATCHES = ["#000000", "#434343", "#666666", "#999999", "#cccccc", "#ffffff", "#980000", "#ff0000", "#ff9900", "#ffff00", "#00ff00", "#00ffff", "#4a86e8", "#0000ff", "#9900ff", "#ff00ff", "#f4cccc", "#fce5cd", "#fff2cc", "#d9ead3", "#d0e0e3", "#c9daf8", "#cfe2f3", "#d9d2e9", "#ead1dc", "#e6b8af", "#f9cb9c", "#ffe599", "#b6d7a8", "#a2c4c9", "#a4c2f4", "#9fc5e8", "#b4a7d6", "#d5a6bd"];
export type ExportFormat = "xlsx" | "docx" | "csv" | "markdown" | "html";
const EXPORTS: [string, string][] = [["xlsx", "Excel (.xlsx)"], ["docx", "Word (.docx)"], ["csv", "CSV (.csv)"], ["markdown", "Markdown (.md)"], ["html", "HTML (.html)"]];
const IMPORT_ACCEPT = ".xlsx,.xlsm,.xls,.csv,.tsv,.docx,.doc,.rtf,.pdf,.md,.markdown,.html,.htm,.txt";
const TABLE_BAR: Btn[] = [
  { id: "t-rb", label: "+Row↑", title: "Insert row above", cmd: "addRowBefore" }, { id: "t-ra", label: "+Row↓", title: "Insert row below", cmd: "addRowAfter" },
  { id: "t-cb", label: "+Col←", title: "Insert column before", cmd: "addColumnBefore" }, { id: "t-ca", label: "+Col→", title: "Insert column after", cmd: "addColumnAfter" },
  { id: "t-dr", label: "−Row", title: "Delete row", cmd: "deleteRow" }, { id: "t-dc", label: "−Col", title: "Delete column", cmd: "deleteColumn" },
  { id: "t-m", label: "Merge", title: "Merge cells", cmd: "mergeCells" }, { id: "t-s", label: "Split", title: "Split cell", cmd: "splitCell" },
  { id: "t-hr", label: "Header row", title: "Toggle header row", cmd: "toggleHeaderRow" },
  { id: "t-bo", label: "Borders", title: "Outer borders 1px", cmd: "cellBorders", payload: { target: "all", border: "1px solid #000000" } },
  { id: "t-bn", label: "No borders", title: "Remove borders", cmd: "cellBorders", payload: { target: "none", border: null } },
  { id: "t-va", label: "Middle", title: "Vertical align middle", cmd: "cellVerticalAlign", payload: "middle" },
  { id: "t-dt", label: "Delete table", title: "Delete table", cmd: "deleteTable" },
];
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) { const e = document.createElement(tag); const { class: cl, ...rest } = props as any; if (cl) e.className = cl; Object.assign(e, rest); kids.forEach((k) => e.append(k)); return e; }

type Field = { name: string; label: string; type?: "text" | "url" | "checkbox"; value?: string | boolean; required?: boolean };
/** Accessible modal: focus moves in, Tab is trapped, Esc cancels, focus returns to the editor. */
function openDialog(tr: Translator, title: string, fields: Field[], submitLabel: string, onSubmit: (v: Record<string, any>) => string | null | void, extra: { label: string; run: () => void }[] = []): void {
  const prevFocus = document.activeElement as HTMLElement | null;
  const back = el("div", { class: "ue-dialog-back" }); const dlg = el("form", { class: "ue-dialog" }) as HTMLFormElement;
  dlg.setAttribute("role", "dialog"); dlg.setAttribute("aria-modal", "true"); const hid = "ue-dlg-" + Math.random().toString(36).slice(2); dlg.setAttribute("aria-labelledby", hid);
  dlg.append(Object.assign(el("h3", {}, title), { id: hid }));
  const inputs: Record<string, HTMLInputElement> = {};
  for (const f of fields) { const id = hid + f.name; const lab = el("label", {}, f.label); lab.htmlFor = id; const i = el("input", { id, name: f.name, type: f.type ?? "text", required: !!f.required } as any); if (f.type === "checkbox") i.checked = !!f.value; else i.value = String(f.value ?? ""); inputs[f.name] = i; dlg.append(lab, i); }
  const err = el("div", { class: "ue-err" }); err.setAttribute("role", "alert"); dlg.append(err);
  const row = el("div", { class: "ue-row" });
  const close = () => { back.remove(); prevFocus?.focus?.(); };
  for (const x of extra) { const b = el("button", { type: "button" }, x.label); b.addEventListener("click", () => { x.run(); close(); }); row.append(b); }
  const cancel = el("button", { type: "button" }, "Cancel"); cancel.addEventListener("click", close);
  const ok = el("button", { type: "submit", class: "ue-primary" }, submitLabel); row.append(cancel, ok); dlg.append(row);
  dlg.addEventListener("submit", (e) => { e.preventDefault(); const v: Record<string, any> = {}; for (const f of fields) v[f.name] = f.type === "checkbox" ? inputs[f.name].checked : inputs[f.name].value; const m = onSubmit(v); if (m) { err.textContent = m; inputs[fields[0].name].focus(); } else close(); });
  dlg.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } if (e.key === "Tab") { const f = [...dlg.querySelectorAll<HTMLElement>("input,button")]; const i = f.indexOf(document.activeElement as HTMLElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } } });
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  back.append(dlg); localizeTree(back, tr); document.body.append(back); (Object.values(inputs)[0] ?? ok).focus();
}
const FONTS = ["Arial", "Calibri", "Times New Roman", "Georgia", "Verdana", "Courier New", "Tahoma"];
const SIZES = ["8pt", "9pt", "10pt", "11pt", "12pt", "14pt", "16pt", "18pt", "24pt", "36pt"];
const PASTE_LABELS: [PasteMode, string][] = [
  ["keep-source", "Keep source formatting"], ["match-destination", "Match destination formatting"], ["plain-text", "Paste as plain text"],
  ["values-only", "Paste values only"], ["as-table", "Paste as editable table"], ["no-links", "Paste without hyperlinks"],
];

export type UIOptions = EditorOptions & { toolbar?: boolean; statusBar?: boolean; showPasteOptions?: boolean; injectStyles?: boolean; /** "en" (default), a built-in code (es, fr, de, ar), or a custom catalogue. Right-to-left locales flip the interface. */ locale?: string | Catalogue; /** "light" (default), "dark" or "auto" (follow the OS). All colours are CSS custom properties on .ue-root. */ theme?: "light" | "dark" | "auto"; /** Name attached to comments and suggestions made through the Review panel. */ author?: string; /** Import button and Export menu (Excel, Word, CSV, Markdown, HTML) in the toolbar. Default true. */ fileMenu?: boolean; /** File name, without extension, for exported files. Default "document". */ exportName?: string; /** Minimum height of the editing area, e.g. 180 or "12rem". */ minHeight?: number | string; /** Maximum height of the editing area; longer content scrolls. */ maxHeight?: number | string; /** Show only these toolbar controls. Accepts Tessa ids (`bold`, `fontSize`) and the matching Froala names (`strikeThrough`, `formatUL`). Omit for the full toolbar. */ toolbarButtons?: string[] };

/** Framework-independent editor with toolbar, table bar, paste-options popup and status bar. */
export class EditorUI {
  readonly editor: Tessa;
  private el: HTMLElement; private offs: (() => void)[] = []; private btns = new Map<string, HTMLButtonElement>();
  private tableBar: HTMLElement; private status: HTMLElement; private pop: HTMLElement | null = null; private popTimer: any;
  private imageBar!: HTMLElement; private uploadsBar!: HTMLElement; private pop2: HTMLElement | null = null; private fileInput: HTMLInputElement | null = null; private activeMentionId = "";
  private selects: Record<string, HTMLSelectElement> = {}; private colors: Record<string, HTMLInputElement> = {}; private pasteApplying = false;

  private defaultBlank = false;
  private tr: Translator;
  constructor(target: string | HTMLElement, opts: UIOptions = {}) {
    this.opts = opts; this.tr = resolveLocale(opts.locale);
    this.defaultBlank = opts.links?.defaultTarget === "_blank";
    const host = typeof target === "string" ? document.querySelector<HTMLElement>(target)! : target;
    if (opts.injectStyles !== false && !document.getElementById("ue-styles")) { const st = document.createElement("style"); st.id = "ue-styles"; st.textContent = css; document.head.appendChild(st); }
    this.el = document.createElement("div"); this.el.className = "ue-root"; if (opts.theme && opts.theme !== "light") this.el.dataset.theme = opts.theme; host.appendChild(this.el);
    const bar = document.createElement("div"); bar.className = "ue-toolbar"; bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", "Formatting");
    this.tableBar = document.createElement("div"); this.tableBar.className = "ue-table-bar"; this.tableBar.setAttribute("role", "toolbar"); this.tableBar.setAttribute("aria-label", "Table");
    this.imageBar = el("div", { class: "ue-image-bar" }); this.imageBar.setAttribute("role", "toolbar"); this.imageBar.setAttribute("aria-label", "Image");
    this.uploadsBar = el("div", { class: "ue-uploads" }); this.uploadsBar.setAttribute("aria-live", "polite");
    const body = document.createElement("div"); body.className = "ue-body";
    this.status = document.createElement("div"); this.status.className = "ue-status"; this.status.setAttribute("aria-live", "polite");
    if (opts.toolbar !== false) this.el.append(bar, this.tableBar, this.imageBar);
    this.el.append(this.uploadsBar);
    this.el.append(body, this.status); if (opts.statusBar === false) this.status.hidden = true;
    this.applySize();
    this.editor = new Tessa(body, opts);
    this.buildBar(bar);
    this.propsBtn = this.actionBtn("Table properties", "Table properties", () => this.toggleTablePanel()); this.propsBtn.classList.add("ue-props"); this.propsBtn.setAttribute("aria-expanded", "false"); this.tableBar.appendChild(this.propsBtn);
    TABLE_BAR.forEach((b) => this.tableBar.appendChild(this.mkBtn(b)));
    this.buildImageBar();
    if (this.editor.mentions) this.offs.push(this.editor.on("mentionState", (s) => this.renderMentions(s)));
    if (this.editor.media) this.offs.push(this.editor.on("upload", () => this.renderUploads()));
    this.editor.view.dom.addEventListener("keydown", this.onKey); this.editor.view.dom.addEventListener("click", this.onMoreClick); document.addEventListener("keydown", this.onFullKey, true);
    // keep the editor selection: never let toolbar controls steal focus on mousedown
    const keep = (e: Event) => { const t = e.target as HTMLElement; if (!/^(SELECT|INPUT|OPTION)$/.test(t.tagName)) e.preventDefault(); };
    bar.addEventListener("mousedown", keep); this.tableBar.addEventListener("mousedown", keep);
    this.offs.push(this.editor.on("linkClick", ({ href, pos }) => this.showLinkPopup(href, pos)), this.editor.on("selectionChange", () => { const s = this.editor.view.state.selection, r = this.linkRange; if (r && (this.editor.doc !== r.doc || s.from < r.from || s.to > r.to)) this.hideLinkPopup(); }));
    document.addEventListener("mousedown", this.onOutside);
    this.offs.push(this.editor.on("selectionChange", () => this.refresh()), this.editor.on("change", () => this.refresh()));
    if (opts.showPasteOptions !== false) this.offs.push(this.editor.on("paste", ({ report }) => { if (!this.pasteApplying) this.showPastePopup(report); }));
    this.editor.getPlugin<any>("math")?.setEditHandler((cur: any) => this.openMathDialog(cur));
    this.editor.view.dom.setAttribute("role", "textbox"); this.editor.view.dom.setAttribute("aria-multiline", "true");
    this.ensureStops = [bar, this.tableBar, this.imageBar].map((b) => this.roving(b));
    this.applyLocale();
    this.refresh();
  }
  /** WAI-ARIA toolbar pattern: one tab stop per toolbar, arrow keys / Home / End move between controls, Escape returns to the editor. */
  private ensureStops: (() => void)[] = [];
  private picker: ReturnType<typeof createTablePicker> | null = null; private panel: ReturnType<typeof createTablePanel> | null = null; private propsBtn: HTMLButtonElement | null = null;
  private placePanel() { if (this.panel) this.panel.panel.style.top = this.tableBar.offsetTop + this.tableBar.offsetHeight + 8 + "px"; }
  private toggleTablePicker(a: HTMLElement) { (this.picker ??= createTablePicker(this.editor, this.tr, this.el)).toggle(a); }
  private toggleTablePanel() { this.panel ??= createTablePanel(this.editor, this.tr, this.el, () => { this.propsBtn?.setAttribute("aria-expanded", "false"); this.propsBtn?.focus(); }); const on = this.panel.toggle(); this.placePanel(); this.propsBtn?.setAttribute("aria-expanded", String(on)); }
  private roving(bar: HTMLElement): () => void {
    const items = () => Array.from(bar.querySelectorAll<HTMLElement>("button, select, input")).filter((x) => !(x as HTMLButtonElement).disabled && !x.hidden && x.offsetParent !== null);
    const all = () => Array.from(bar.querySelectorAll<HTMLElement>("button, select, input"));
    const setStop = (t: HTMLElement | null) => all().forEach((x) => { x.tabIndex = x === t ? 0 : -1; });
    const ensure = () => { const cur = all().find((x) => x.tabIndex === 0); if (!cur || (cur as HTMLButtonElement).disabled) setStop(all().find((x) => !(x as HTMLButtonElement).disabled) ?? null); };
    setStop(all().find((x) => !(x as HTMLButtonElement).disabled) ?? null);
    bar.addEventListener("focusin", (e) => { const t = e.target as HTMLElement; if (all().includes(t)) setStop(t); });
    bar.addEventListener("keydown", (e) => {
      const t = e.target as HTMLElement; if (e.key === "Escape") { e.preventDefault(); this.editor.focus(); return; }
      if (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "color" || t.tagName === "SELECT" && /^Arrow(Up|Down)$/.test(e.key)) return;
      const list = items(); const i = list.indexOf(t); if (i < 0) return;
      const rtl = this.tr.dir === "rtl"; let n = -1;
      if (e.key === "ArrowRight") n = rtl ? i - 1 : i + 1; else if (e.key === "ArrowLeft") n = rtl ? i + 1 : i - 1; else if (e.key === "Home") n = 0; else if (e.key === "End") n = list.length - 1; else return;
      e.preventDefault(); list[(n + list.length) % list.length].focus();
    });
    return ensure;
  }
  private applyLocale() {
    localizeTree(this.el, this.tr, (e) => !!e.closest(".ue-body"));
    this.editor.view.dom.setAttribute("dir", this.tr.dir);
    this.editor.view.dom.setAttribute("aria-label", this.tr.t("Rich text editor"));
  }
  /** Switch the interface language at runtime (re-translates from the English originals). */
  setLocale(locale: string | Catalogue) { this.tr = resolveLocale(locale); this.picker?.destroy(); this.picker = null; this.findUi?.destroy(); this.findUi = null; this.emojiUi?.destroy(); this.emojiUi = null; this.symbolUi?.destroy(); this.symbolUi = null; const wasRev = this.reviewUi?.visible; this.reviewUi?.destroy(); this.reviewUi = null; if (wasRev) this.toggleReview(); const wasSrc = this.sourceUi?.visible; this.sourceUi?.destroy(); this.sourceUi = null; if (wasSrc) this.toggleSource(); const wasOpen = this.panel?.visible; this.panel?.destroy(); this.panel = null; if (wasOpen) this.toggleTablePanel(); this.applyLocale(); this.refresh(); }
  get locale() { return this.tr.locale; }
  /** Symbol glyphs (x², ⇤ …) are drawn with CSS generated content so the button's accessible name is its localised title and no visible text can disagree with it (WCAG 2.5.3). */
  private setGlyph(btn: HTMLElement, label: string, title: string) {
    if (title.toLowerCase().includes(label.toLowerCase())) btn.textContent = label;
    else { btn.classList.add("ue-glyph"); btn.dataset.glyph = label; }
  }
  private mkBtn(b: Btn) {
    const btn = document.createElement("button"); btn.type = "button"; btn.className = "ue-btn"; if (hasIcon(b.id)) { btn.classList.add("ue-icon"); btn.style.setProperty("--ue-icon", iconUrl(b.id)); } else this.setGlyph(btn, b.label, b.title); btn.title = b.title; btn.setAttribute("aria-label", b.title);
    btn.addEventListener("click", () => { this.editor.executeCommand(b.cmd, b.payload); this.editor.focus(); });
    this.btns.set(b.id, btn); (btn as any)._b = b; return btn;
  }
  private select(id: string, label: string, options: [string, string][], onPick: (v: string) => void) {
    const s = document.createElement("select"); s.setAttribute("aria-label", label); s.title = label;
    s.append(new Option(label, "", true, true)); options.forEach(([v, t]) => s.add(new Option(t, v)));
    let saved: { from: number; to: number } | null = null;
    const remember = () => { const cur = this.editor.getSelection(); if (!saved || cur.from !== cur.to) saved = cur; };
    s.addEventListener("mousedown", () => { saved = this.editor.getSelection(); });
    s.addEventListener("focus", remember);
    s.addEventListener("change", () => {
      if (saved) this.editor.setSelection(saved);
      // Index, not value: Normal and Plain use an empty value and must still apply.
      if (s.selectedIndex > 0) onPick(s.value);
      s.selectedIndex = 0; saved = null; this.editor.focus();
    });
    this.selects[id] = s; return s;
  }
  private inCodeBlock() { const $from = this.editor.view.state.selection.$from; for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "code_block") return true; return false; }
  private applyCodeLanguage(language: string) {
    const ed = this.editor;
    if (!this.inCodeBlock()) {
      if (!language) return;
      if (!ed.executeCommand("codeBlock")) { this.status.textContent = this.tr.t("Place the cursor inside a code block first"); return; }
    }
    if (!ed.executeCommand("codeLanguage", language || null)) this.status.textContent = this.tr.t("Place the cursor inside a code block first");
  }
  private applyCase(command: string) {
    const ed = this.editor; const sel = ed.getSelection();
    if (sel.from === sel.to) {
      const $from = ed.view.state.selection.$from; const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, "\ufffc");
      let a = $from.parentOffset, b = a;
      while (a > 0 && /\S/.test(text[a - 1] ?? "")) a--;
      while (b < text.length && /\S/.test(text[b] ?? "")) b++;
      ed.setSelection(a === b ? { from: $from.start(), to: $from.end() } : { from: $from.start() + a, to: $from.start() + b });
    }
    ed.executeCommand(command);
  }
  private buildBar(bar: HTMLElement) {
    for (const g of GROUPS) {
      if (g.name === "Document" && this.opts.fileMenu === false) continue;
      const grp = document.createElement("div"); grp.className = "ue-group"; grp.setAttribute("role", "group"); grp.setAttribute("aria-label", g.name);
      for (const it of g.items) {
        const id = typeof it === "string" ? it : it.id; if (id !== "files" && !this.wants(id)) continue;
        if (typeof it !== "string") { grp.appendChild(this.mkBtn(it)); continue; }
        if (it === "heading") grp.appendChild(this.select("heading", "Style", [["0", "Normal"], ...[1, 2, 3, 4, 5, 6].map((n) => [String(n), "Heading " + n] as [string, string])], (v) => this.editor.executeCommand("heading", +v)));
        if (it === "fontFamily") grp.appendChild(this.select("fontFamily", "Font", FONTS.map((f) => [f, f]), (v) => this.editor.executeCommand("fontFamily", v)));
        if (it === "fontSize") grp.appendChild(this.select("fontSize", "Size", SIZES.map((f) => [f, f]), (v) => this.editor.executeCommand("fontSize", v)));
        if (it === "color" || it === "highlight") grp.appendChild(this.colorButton(it));
        if (it === "lineHeight") grp.appendChild(this.select("lineHeight", "Line spacing", [["1", "Single"], ["1.15", "1.15"], ["1.5", "1.5"], ["2", "Double"]], (v) => this.editor.executeCommand("lineHeight", v)));
        if (it === "extras") { this.buildExtras(grp); continue; }
        if (it === "files") { if (this.wants("import")) { this.importBtn = this.actionBtn("Import", "Import file (Excel, Word, PDF, CSV…)", () => this.pickImport()); grp.append(this.importBtn); } if (this.wants("export")) grp.append(this.select("export", "Export", EXPORTS, (v) => void this.exportFile(v as ExportFormat))); continue; }
        if (it === "link") grp.appendChild(this.iconBtn("link", "Link", "Insert or edit link (Ctrl+K)", () => this.openLinkDialog()));
        if (it === "image") { if (this.editor.media) grp.appendChild(this.iconBtn("image", "Image", "Upload image", () => this.pickFiles("image/png,image/jpeg,image/gif,image/webp", true))); grp.appendChild(this.actionBtn("Img URL", "Insert image from URL", () => this.openImageUrlDialog())); }
        if (it === "attachment" && this.editor.media) grp.appendChild(this.actionBtn("File", "Attach file", () => this.pickFiles("", true)));
        if (it === "mentionBtn" && this.editor.mentions) grp.appendChild(this.actionBtn("@", "Mention someone", () => { this.editor.focus(); this.editor.insertText("@"); }));
        if (it === "tableInsert") { const tb = this.iconBtn("table", "Table", "Insert table", () => this.toggleTablePicker(tb)); tb.setAttribute("aria-haspopup", "dialog"); tb.setAttribute("aria-expanded", "false"); grp.appendChild(tb); }
        if (it === "fullscreen") { this.fullBtn = this.iconBtn("fullscreen", "Fullscreen", "Fullscreen", () => this.toggleFullscreen()); this.fullBtn.setAttribute("aria-pressed", "false"); grp.appendChild(this.fullBtn); }
        if (it === "source") { this.sourceBtn = this.iconBtn("source", "</>", "HTML source", (b) => this.toggleSource(b)); this.sourceBtn.setAttribute("aria-pressed", "false"); grp.appendChild(this.sourceBtn); }
      }
      if (!grp.childElementCount) continue;
      if (g.end) grp.classList.add("ue-group-end");
      bar.appendChild(grp);
    }
  }
  private findUi: ReturnType<typeof createFindPanel> | null = null; private emojiUi: ReturnType<typeof createCharPicker> | null = null; private symbolUi: ReturnType<typeof createCharPicker> | null = null; private sourceUi: ReturnType<typeof createSourceView> | null = null;
  private findApi() { return this.editor.getPlugin<any>("find-replace"); }
  private placeSidePanel(panel: HTMLElement) { const bar = this.el.querySelector<HTMLElement>(".ue-toolbar"); panel.style.top = (bar ? bar.offsetTop + bar.offsetHeight : 8) + 8 + "px"; }
  private toggleFind() { const api = this.findApi(); if (!api) return; this.findUi ??= createFindPanel(this.editor, api, this.tr, this.el, () => {}); if (this.findUi.visible) this.findUi.hide(true); else { this.findUi.open(); this.placeSidePanel(this.findUi.panel); } }
  private toggleSource(btn?: HTMLElement) {
    this.sourceUi ??= createSourceView(this.editor, this.tr, this.el.querySelector(".ue-body") as HTMLElement, () => { this.sourceBtn?.setAttribute("aria-pressed", "false"); });
    if (this.sourceUi.visible) this.sourceUi.close(); else { this.sourceUi.open(); (btn ?? this.sourceBtn)?.setAttribute("aria-pressed", "true"); }
  }
  private opts: UIOptions; private sourceBtn: HTMLElement | null = null; private reviewUi: ReturnType<typeof createReviewPanel> | null = null; private reviewBtn: HTMLElement | null = null;
  private toggleReview() {
    const ed = this.editor; const track = ed.getPlugin<any>("track-changes");
    this.reviewUi ??= createReviewPanel(ed, { comments: ed.getPlugin<any>("comments"), track, revisions: ed.getPlugin<any>("revisions"), author: () => this.opts.author ?? "Anonymous" }, this.tr, this.el, () => this.reviewBtn?.setAttribute("aria-pressed", "false"));
    if (this.reviewUi.visible) this.reviewUi.hide(); else { this.reviewUi.open(); this.placeSidePanel(this.reviewUi.panel); this.reviewBtn?.setAttribute("aria-pressed", "true"); }
  }
  private buildExtras(grp: HTMLElement) {
    const ed = this.editor; const add = (label: string, title: string, run: (b: HTMLElement) => void) => { const b = this.actionBtn(label, title, () => run(b)); grp.appendChild(b); return b; };
    if (ed.hasCommand("taskList")) add("☑", "Checklist", () => { ed.executeCommand("taskList"); ed.focus(); });
    if (ed.hasCommand("formatPainter")) add("🖌", "Format painter", () => { ed.executeCommand("formatPainter"); });
    if (this.findApi()) add("🔍", "Find and replace (Ctrl+F)", () => this.toggleFind());
    const popBtn = (label: string, title: string, groups: typeof EMOJI, key: "emojiUi" | "symbolUi") => { const b = add(label, title, () => { this[key] ??= createCharPicker(ed, groups, this.tr.t(title), this.tr, this.el); this[key]!.toggle(b); }); b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", "false"); };
    popBtn("☺", "Emoji", EMOJI, "emojiUi"); popBtn("Ω", "Special characters", SPECIAL, "symbolUi");
    if (ed.hasCommand("insertMath")) add("∑", "Insert formula", () => this.openMathDialog());
    if (ed.hasCommand("toggleGallery")) add("▦", "Image gallery", () => { if (!ed.executeCommand("toggleGallery")) this.status.textContent = this.tr.t("Put the cursor in a paragraph that contains only images"); });
    if (ed.hasCommand("insertEmbed")) add("\u{1F517}", "Insert link card", () => this.openEmbedDialog());
    if (ed.hasCommand("insertVideo")) { add("▶", "Insert video", () => this.openMediaDialog("video")); add("♪", "Insert audio", () => this.openMediaDialog("audio")); }
    const code = ed.getPlugin<any>("code-highlight");
    if (code) grp.appendChild(this.select("codeLang", "Code language", [["", "Plain"], ...(code.languages as string[]).map((l) => [l, l] as [string, string])], (v) => this.applyCodeLanguage(v)));
    grp.appendChild(this.select("case", "Change case", [["uppercase", "UPPERCASE"], ["lowercase", "lowercase"], ["titleCase", "Title Case"]], (v) => this.applyCase(v)));
    grp.appendChild(this.select("spacing", "Letter spacing", [["", "Normal"], ["-0.5px", "Tight"], ["1px", "Wide"], ["2px", "Wider"]], (v) => ed.executeCommand("letterSpacing", v || null)));
    if (ed.getPlugin<any>("comments") || ed.getPlugin<any>("track-changes") || ed.getPlugin<any>("revisions")) { this.reviewBtn = add("💬", "Review: comments, suggestions, history", () => this.toggleReview()); this.reviewBtn.setAttribute("aria-pressed", "false"); }
  }
  private openMathDialog(current?: { latex: string; display: boolean }): Promise<{ latex: string; display: boolean } | null> {
    return new Promise((resolve) => { const ed = this.editor; const sel = ed.getSelection(); let done = false;
      openDialog(this.tr, current ? "Edit formula" : "Insert formula", [{ name: "latex", label: "Formula (LaTeX, e.g. \\frac{a}{b})", value: current?.latex ?? "", required: true }, { name: "display", label: "Show on its own line", type: "checkbox", value: current?.display ?? false }], current ? "Save" : "Insert", (v) => {
        if (current) { done = true; resolve({ latex: v.latex, display: v.display }); return null; }
        ed.setSelection(sel); if (!ed.executeCommand("insertMath", { latex: v.latex, display: v.display })) return this.tr.t("That formula is not valid LaTeX"); done = true; resolve({ latex: v.latex, display: v.display }); return null;
      }); const t = setInterval(() => { if (done || !document.querySelector(".ue-dialog-back")) { clearInterval(t); if (!done) resolve(null); } }, 200); });
  }
  private openEmbedDialog() {
    const ed = this.editor; const sel = ed.getSelection(); const api = ed.getPlugin<any>("embed-cards");
    openDialog(this.tr, "Insert link card", [{ name: "url", label: "Page URL (https://… YouTube, Vimeo, Loom or any link)", type: "url", required: true }, { name: "title", label: "Title (optional)" }], "Insert", (v) => {
      const chk = api?.check(v.url); if (chk && !chk.ok) return this.tr.t(chk.reason); ed.setSelection(sel);
      if (!ed.executeCommand("insertEmbed", { url: v.url, title: v.title })) return this.tr.t("That link cannot be embedded"); return null;
    });
  }
  private openMediaDialog(kind: "video" | "audio") {
    const ed = this.editor; const sel = ed.getSelection(); const api = ed.getPlugin<any>("embeds");
    openDialog(this.tr, kind === "video" ? "Insert video" : "Insert audio", [{ name: "src", label: kind === "video" ? "Video URL (https://…)" : "Audio URL (https://…)", type: "url", required: true }, { name: "title", label: "Title" }], "Insert", (v) => {
      const chk = api?.check(v.src); if (chk && !chk.ok) return this.tr.t(chk.reason); ed.setSelection(sel);
      if (!ed.executeCommand(kind === "video" ? "insertVideo" : "insertAudio", { src: v.src, title: v.title })) return this.tr.t("That media URL is not allowed"); return null;
    });
  }
  private onKey = (e: KeyboardEvent) => { if (e.key === "Escape") this.hideLinkPopup(); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && this.findApi()) { e.preventDefault(); this.toggleFind(); return; } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); this.openLinkDialog(); } };
  private overlayOpen() { return !!(document.querySelector(".ue-dialog-back, .ue-mention-pop, .ue-paste-pop, .ue-link-pop") || this.el.querySelector(".ue-pop:not([hidden]), .ue-panel:not([hidden])") || this.sourceUi?.visible); }
  private onFullKey = (e: KeyboardEvent) => { if (e.key === "Escape" && this.el.classList.contains("ue-fullscreen") && !this.overlayOpen()) { this.toggleFullscreen(false); this.editor.focus(); } };
  private actionBtn(label: string, title: string, run: (b: HTMLButtonElement) => void) {
    const b = el("button", { type: "button", class: "ue-btn" }); this.setGlyph(b, label, title); b.title = title; b.setAttribute("aria-label", title); b.addEventListener("click", () => run(b)); return b;
  }
  private iconBtn(id: string, label: string, title: string, run: (b: HTMLButtonElement) => void) {
    const b = this.actionBtn(label, title, run); if (hasIcon(id)) { b.classList.add("ue-icon"); b.classList.remove("ue-glyph"); b.style.setProperty("--ue-icon", iconUrl(id)); b.textContent = ""; delete b.dataset.glyph; } return b;
  }
  private wants(id: string) { const list = this.opts.toolbarButtons; if (!list) return true; const want = new Set(list.map((x) => BUTTON_ALIAS[x] ?? x)); return want.has(id) || want.has(BUTTON_ALIAS[id] ?? id); }
  private cssSize(v: number | string | undefined) { return v == null ? "" : typeof v === "number" ? v + "px" : v; }
  private applySize() { const body = this.el.querySelector<HTMLElement>(".ue-body"); if (!body) return; body.style.minHeight = this.cssSize(this.opts.minHeight); body.style.maxHeight = this.cssSize(this.opts.maxHeight); }
  /** Change the editing area height after mount. */
  setSize(size: { minHeight?: number | string; maxHeight?: number | string }) { this.opts.minHeight = size.minHeight ?? this.opts.minHeight; this.opts.maxHeight = size.maxHeight ?? this.opts.maxHeight; this.applySize(); }
  private fullBtn: HTMLButtonElement | null = null;
  toggleFullscreen(on = !this.el.classList.contains("ue-fullscreen")) { if (on) this.el.style.removeProperty("position"); this.el.classList.toggle("ue-fullscreen", on); this.fullBtn?.setAttribute("aria-pressed", String(on)); document.documentElement.classList.toggle("ue-fullscreen-lock", on); this.refresh(); }
  private onMoreClick = (e: MouseEvent) => {
    const hit = (e.target as HTMLElement | null)?.closest?.("[data-ue-more]") as HTMLElement | null;
    if (!hit || this.opts.readOnly) return;
    const extra = hit.getAttribute("data-ue-more") ?? "";
    if (!extra) return;
    e.preventDefault(); e.stopPropagation();
    const view = this.editor.view; const schema = view.state.schema; const type = schema.marks.collapse; if (!type) return;
    let pos = 0; try { pos = view.posAtDOM(hit, 0); } catch { return; }
    const $pos = view.state.doc.resolve(Math.min(pos, view.state.doc.content.size));
    const marks = $pos.marksAcross(view.state.doc.resolve(Math.min(pos + 1, view.state.doc.content.size))) ?? $pos.marks();
    const mark = type.isInSet(marks) ?? type.isInSet($pos.nodeAfter?.marks ?? []) ?? type.isInSet($pos.nodeBefore?.marks ?? []);
    if (!mark) return;
    let from = pos, to = pos;
    view.state.doc.nodesBetween(Math.max(0, pos - 80), Math.min(view.state.doc.content.size, pos + 80), (n, p) => { if (n.isText && type.isInSet(n.marks)?.attrs.extra === mark.attrs.extra && type.isInSet(n.marks)?.attrs.label === mark.attrs.label) { from = Math.min(from, p); to = Math.max(to, p + n.nodeSize); } });
    if (to <= from) return;
    const open = !mark.attrs.open; const text = open ? mark.attrs.extra : (mark.attrs.label || hit.getAttribute("data-ue-more-label") || "+ more");
    view.dispatch(view.state.tr.replaceWith(from, to, schema.text(text, [type.create({ ...mark.attrs, open })])));
    this.editor.focus();
  };
  private colorPop: HTMLElement | null = null; private colorSaved: { from: number; to: number } | null = null;
  private colorButton(kind: "color" | "highlight") {
    const title = kind === "color" ? "Text color" : "Highlight color";
    const b = this.iconBtn(kind, kind === "color" ? "A" : "H", title, () => this.toggleColorPop(kind, b));
    b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", "false"); b.dataset.kind = kind; return b;
  }
  private hideColorPop() { this.colorPop?.remove(); this.colorPop = null; this.el.querySelectorAll<HTMLElement>("[data-kind]").forEach((b) => b.setAttribute("aria-expanded", "false")); }
  private toggleColorPop(kind: "color" | "highlight", anchor: HTMLElement) {
    if (this.colorPop?.dataset.kind === kind) { this.hideColorPop(); return; }
    this.hideColorPop(); this.colorSaved = this.editor.getSelection();
    const p = el("div", { class: "ue-pop ue-colors" }); p.dataset.kind = kind; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", kind === "color" ? "Text color" : "Highlight color");
    const apply = (v: string | null) => { if (this.colorSaved) this.editor.setSelection(this.colorSaved); this.editor.executeCommand(kind, v); this.hideColorPop(); this.editor.focus(); };
    const grid = el("div", { class: "ue-swatches" });
    for (const c of SWATCHES) { const s = el("button", { type: "button", class: "ue-swatch" }); s.style.background = c; s.title = c; s.setAttribute("aria-label", c); s.addEventListener("click", () => apply(c)); grid.append(s); }
    const none = el("button", { type: "button", class: "ue-btn" }, kind === "color" ? "Remove color" : "Remove highlight"); none.addEventListener("click", () => apply(null));
    const custom = el("input", { type: "color", value: kind === "color" ? "#000000" : "#ffff00" } as any); custom.setAttribute("aria-label", kind === "color" ? "Custom text color" : "Custom highlight color");
    custom.addEventListener("input", () => { if (this.colorSaved) this.editor.setSelection(this.colorSaved); this.editor.executeCommand(kind, custom.value); });
    p.append(grid, none, custom);
    if (kind === "highlight") { const bg = el("button", { type: "button", class: "ue-btn" }, "Paragraph background"); bg.addEventListener("click", () => { if (this.colorSaved) this.editor.setSelection(this.colorSaved); this.editor.executeCommand("paragraphBackground", custom.value); this.hideColorPop(); this.editor.focus(); }); const clearBg = el("button", { type: "button", class: "ue-btn" }, "Remove paragraph background"); clearBg.addEventListener("click", () => { if (this.colorSaved) this.editor.setSelection(this.colorSaved); this.editor.executeCommand("paragraphBackground", null); this.hideColorPop(); this.editor.focus(); }); p.append(bg, clearBg); }
    p.addEventListener("mousedown", (e) => { if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault(); });
    this.el.append(p); this.colorPop = p; anchor.setAttribute("aria-expanded", "true");
    this.placePop(p, anchor);
  }
  /** Keep a toolbar popup inside the editor and the visible window. */
  private placePop(p: HTMLElement, anchor: HTMLElement) {
    const box = this.el.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    const width = p.offsetWidth, height = p.offsetHeight;
    const left = Math.max(8, Math.min(a.left - box.left, box.width - width - 8));
    let top = a.bottom - box.top + 4;
    if (a.bottom + height + 8 > window.innerHeight && a.top - height - 4 > 0) top = a.top - box.top - height - 4;
    const maxTop = Math.max(8, window.innerHeight - box.top - height - 8);
    if (top > maxTop) top = maxTop;
    if (top < 8) top = 8;
    p.style.left = left + "px"; p.style.top = top + "px";
  }
  private importBtn: HTMLButtonElement | null = null;
  private pickImport() {
    this.fileInput?.remove(); const i = (this.fileInput = el("input", { type: "file", accept: IMPORT_ACCEPT } as any)); i.className = "ue-sr"; i.tabIndex = -1; i.setAttribute("aria-hidden", "true");
    i.addEventListener("change", () => { const f = i.files?.[0]; i.remove(); this.fileInput = null; if (f) void this.importFile(f); });
    this.el.append(i); i.click();
  }
  /** Import a file as the toolbar does: fills an empty document, otherwise adds the content at the cursor. Failures are shown in the status bar; resolves to false. */
  async importFile(file: File): Promise<boolean> {
    const ed = this.editor; if (ed.isReadOnly()) return false;
    const doc = ed.view.state.doc; const empty = doc.childCount <= 1 && !doc.firstChild?.content.size && (!doc.firstChild || doc.firstChild.isTextblock);
    if (this.importBtn) this.importBtn.disabled = true;
    try { await ed.importFile(file, { mode: empty ? "replace" : "insert" }); ed.focus(); return true; }
    catch (e) { this.status.textContent = this.tr.t("Import failed: {message}", { message: e instanceof Error ? e.message : String(e) }); return false; }
    finally { if (this.importBtn) this.importBtn.disabled = ed.isReadOnly(); }
  }
  /** Export and download the document. Excel and CSV contain the document's tables. Failures are shown in the status bar; resolves to false. */
  async exportFile(format: ExportFormat): Promise<boolean> {
    try {
      const name = this.opts.exportName ?? "document";
      const r = format === "html" ? { data: this.editor.getFullHTML(name), mime: "text/html;charset=utf-8", extension: "html" } : await this.editor.exportAs(format, { title: name });
      const url = URL.createObjectURL(new Blob([r.data as BlobPart], { type: r.mime })); const a = el("a", { href: url, download: `${name}.${r.extension}` }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000); return true;
    } catch (e) { this.status.textContent = this.tr.t("Export failed: {message}", { message: e instanceof Error ? e.message : String(e) }); return false; }
  }
  private pickFiles(accept: string, multiple: boolean) {
    this.fileInput?.remove(); const i = (this.fileInput = el("input", { type: "file", multiple, accept } as any)); i.className = "ue-sr"; i.tabIndex = -1; i.setAttribute("aria-hidden", "true");
    i.addEventListener("change", () => { const fs = Array.from(i.files ?? []); if (fs.length) this.editor.insertFiles(fs); i.remove(); this.fileInput = null; this.editor.focus(); });
    this.el.append(i); i.click();
  }
  private linkPop: HTMLElement | null = null; private linkRange: { from: number; to: number; doc: unknown } | null = null;
  private onOutside = (e: MouseEvent) => { if (this.linkPop && !this.linkPop.contains(e.target as Node) && !(e.target as Element).closest?.(".ue-content a[href]")) this.hideLinkPopup(); if (this.colorPop && !this.colorPop.contains(e.target as Node) && !(e.target as Element).closest?.("[data-kind]")) this.hideColorPop(); if (this.pop && !this.pop.contains(e.target as Node)) this.hidePastePopup(); };
  private hideLinkPopup() { this.linkPop?.remove(); this.linkPop = null; this.linkRange = null; }
  /** Options for the clicked link: open, edit, copy, remove. */
  private showLinkPopup(href: string, pos: number) {
    this.hideLinkPopup(); const ed = this.editor; const cfg = this.opts.links; const range = linkRangeAt(ed.view.state, pos + 1) ?? linkRangeAt(ed.view.state, pos);
    if (!range) return; // e.g. a link card, which is not a text link
    this.linkRange = { ...range, doc: ed.doc }; const p = (this.linkPop = el("div", { class: "ue-pop ue-link-pop" })); p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Link options");
    const inLink = () => ed.setSelection({ from: range.from + 1 });
    const text = ed.view.state.doc.textBetween(range.from, range.to); const label = el("span", { class: "ue-link-text" }, text); label.title = text;
    const url = el("a", { href, target: "_blank", rel: "noopener noreferrer", title: href }, href); url.addEventListener("click", (e) => { e.preventDefault(); openLink(href, cfg); });
    p.append(label, url, this.actionBtn("Open link", "Open link", () => openLink(href, cfg)),
      this.actionBtn("Edit link", "Edit link", () => { inLink(); this.hideLinkPopup(); this.openLinkDialog(); }),
      this.actionBtn("Copy link", "Copy link", () => { void navigator.clipboard?.writeText(href).catch(() => {}); this.hideLinkPopup(); ed.focus(); }),
      this.actionBtn("Remove link", "Remove link", () => { inLink(); ed.executeCommand("unlink"); this.hideLinkPopup(); ed.focus(); }));
    p.addEventListener("mousedown", (e) => e.preventDefault()); // keep the cursor in the text
    localizeTree(p, this.tr); this.el.append(p);
    try { const c = ed.view.coordsAtPos(range.from), box = this.el.getBoundingClientRect(); p.style.top = c.bottom - box.top + 6 + "px"; p.style.left = Math.max(8, Math.min(c.left - box.left, box.width - p.offsetWidth - 8)) + "px"; } catch { /* no layout */ }
  }
  openLinkDialog() {
    const ed = this.editor; const sel = ed.getSelection(); const st = ed.view.state; const existing = linkRangeAt(st);
    const m = existing ? st.doc.nodeAt(existing.from)?.marks.find((k) => k.type.name === "link") : undefined;
    const text = existing ? st.doc.textBetween(existing.from, existing.to) : ed.getSelectedText();
    const extra: { label: string; run: () => void }[] = [];
    if (existing) extra.push({ label: "Remove link", run: () => { ed.setSelection(sel); ed.executeCommand("unlink"); ed.focus(); } });
    openDialog(this.tr, existing ? "Edit link" : "Insert link", [
      { name: "href", label: "URL, email or phone", type: "text", value: m?.attrs.href ?? "", required: true }, { name: "text", label: "Text", value: text }, { name: "title", label: "Title (tooltip)", value: m?.attrs.title ?? "" },
      { name: "blank", label: "Open in new tab", type: "checkbox", value: m ? m.attrs.target === "_blank" : this.defaultBlank },
    ], "Apply", (v) => {
      const chk = ed.checkLink(v.href); if (!chk.ok) return this.tr.t("This link is not allowed: {reason}", { reason: chk.reason.replace(/-/g, " ") });
      ed.setSelection(sel);
      const ok = ed.executeCommand("link", { href: v.href, text: v.text || undefined, title: v.title || null, target: v.blank ? "_blank" : null });
      if (!ok) return this.tr.t("Select some text first, or enter the link text.");
      ed.focus();
    }, extra);
  }
  private openImageUrlDialog() {
    const ed = this.editor; const sel = ed.getSelection();
    openDialog(this.tr, "Insert image from URL", [{ name: "url", label: "Image URL (https://…)", type: "url", required: true }, { name: "alt", label: "Alternative text" }], "Insert", (v) => { ed.setSelection(sel); if (!ed.insertImageUrl(v.url, v.alt)) return this.tr.t("That image URL is not allowed."); ed.focus(); });
  }
  private buildImageBar() {
    const ed = this.editor; const bar = this.imageBar;
    const alt = el("input", { type: "text", placeholder: "Alt text" } as any); alt.setAttribute("aria-label", "Alternative text"); alt.dataset.f = "alt";
    alt.addEventListener("change", () => ed.executeCommand("imageAttrs", { alt: alt.value }));
    const w = el("input", { type: "number", min: "16", placeholder: "Width px" } as any); w.setAttribute("aria-label", "Width in pixels"); w.dataset.f = "width"; w.style.width = "84px";
    w.addEventListener("change", () => ed.executeCommand("imageAttrs", { width: w.value ? w.value + "px" : null, height: null }));
    const r = el("input", { type: "number", min: "0", placeholder: "Radius" } as any); r.setAttribute("aria-label", "Corner radius in pixels"); r.dataset.f = "radius"; r.style.width = "70px";
    r.addEventListener("change", () => ed.executeCommand("imageAttrs", { radius: r.value ? r.value + "px" : null }));
    bar.append(alt, w, r);
    for (const [label, a] of [["⇤", "left"], ["≡", "center"], ["⇥", "right"], ["∅", null]] as const) bar.append(this.actionBtn(label, a ? "Align image " + a : "No image alignment", () => ed.executeCommand("imageAttrs", { align: a })));
    bar.append(this.actionBtn("Border", "Toggle border", () => { const cur = ed.selectedImage()?.node.attrs.border; ed.executeCommand("imageAttrs", { border: cur ? null : "1px solid #000000" }); }));
    if (ed.media) {
      bar.append(this.actionBtn("⟲", "Rotate left", () => void this.guard(ed.media!.transformSelected({ rotate: 270 }))), this.actionBtn("⟳", "Rotate right", () => void this.guard(ed.media!.transformSelected({ rotate: 90 }))));
      bar.append(this.actionBtn("Edit", "Edit image (crop, filters, draw, text)", () => void this.guard(this.editSelectedImage())));
      bar.append(this.actionBtn("Replace", "Replace image", () => { const i = el("input", { type: "file", accept: "image/*" } as any); i.className = "ue-sr"; i.addEventListener("change", () => { const f = i.files?.[0]; if (f) { const e = ed.media!.replaceSelected(f); if (e) ed.media!.reportRejected(e); } i.remove(); }); this.el.append(i); i.click(); }));
    }
    bar.append(this.actionBtn("Delete", "Delete image", () => { const s = ed.selectedImage(); if (s) { ed.view.dispatch(ed.view.state.tr.delete(s.pos, s.pos + s.node.nodeSize)); ed.focus(); } }));
  }
  /** Open the image editor on the selected image; the edited file is uploaded through the normal media adapter and replaces it. */
  private async editSelectedImage() {
    const m = this.editor.media; if (!m) return; const { blob, name } = await m.readSelected();
    const file = await openImageEditor(this.tr, blob, name, document.body); if (!file) return;
    const err = m.replaceSelected(file); if (err) m.reportRejected(err);
  }
  private async guard(p: Promise<unknown>) { try { await p; } catch (e) { this.status.textContent = this.tr.t("Image edit failed: {message}", { message: e instanceof Error ? e.message : String(e) }); } }
  private refreshImageBar() {
    const s = this.editor.selectedImage(); this.imageBar.classList.toggle("ue-on", !!s); if (!s) return;
    const a = s.node.attrs; const set = (f: string, v: string) => { const i = this.imageBar.querySelector<HTMLInputElement>(`[data-f=${f}]`); if (i && document.activeElement !== i) i.value = v; };
    set("alt", a.alt ?? ""); set("width", a.width ? String(parseInt(a.width)) : ""); set("radius", a.radius ? String(parseInt(a.radius)) : "");
  }
  private renderUploads() {
    const ts = this.editor.media!.getTasks().filter((t) => t.status === "uploading" || t.status === "queued" || t.status === "error");
    this.uploadsBar.classList.toggle("ue-on", ts.length > 0); this.uploadsBar.replaceChildren();
    for (const t of ts) {
      const row = el("div", { class: "ue-upload-row" }); const name = el("span", {}, t.name);
      row.append(name);
      if (t.status === "error") { row.append(el("span", {}, this.tr.t("failed: {message}", { message: t.error?.message ?? "error" }))); row.append(this.actionBtn(this.tr.t("Retry"), this.tr.t("Retry upload {name}", { name: t.name }), () => this.editor.media!.retry(t.id))); }
      else { const p = el("progress", { max: 100, value: Math.round(t.progress * 100) } as any); p.setAttribute("aria-label", this.tr.t("Uploading {name}", { name: t.name })); row.append(p); }
      row.append(this.actionBtn(this.tr.t(t.status === "error" ? "Remove" : "Cancel"), this.tr.t(t.status === "error" ? "Remove {name}" : "Cancel upload {name}", { name: t.name }), () => this.editor.media!.cancel(t.id)));
      this.uploadsBar.append(row);
    }
  }
  private renderMentions(s: MentionState) {
    const dom = this.editor.view.dom as HTMLElement;
    if (!s.open) { this.pop2?.remove(); this.pop2 = null; dom.setAttribute("aria-expanded", "false"); dom.removeAttribute("aria-activedescendant"); return; }
    if (!this.pop2) { this.pop2 = el("div", { class: "ue-mention-pop" }); this.pop2.id = "ue-mention-list-" + Math.random().toString(36).slice(2, 8); this.pop2.setAttribute("role", "listbox"); this.pop2.setAttribute("aria-label", this.tr.t("Suggestions")); this.pop2.addEventListener("mousedown", (e) => e.preventDefault()); this.el.append(this.pop2); }
    const pop = this.pop2; pop.replaceChildren();
    dom.setAttribute("aria-haspopup", "listbox"); dom.setAttribute("aria-expanded", "true"); dom.setAttribute("aria-controls", pop.id);
    s.items.forEach((e: MentionEntity, i) => {
      const id = pop.id + "-o" + i; const row = el("div", { class: "ue-mention-item", id }); row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(i === s.selected));
      const av = e.avatar ? el("img", { class: "ue-avatar", alt: "", src: e.avatar } as any) : el("span", { class: "ue-avatar" }, initials(e.label)); av.setAttribute("aria-hidden", "true");
      const sub = [e.username && "@" + e.username, e.designation, e.department].filter(Boolean).join(" · ");
      const main = el("span", { class: "ue-mention-main" }, el("b", {}, e.label)); if (sub) main.append(el("small", {}, sub));
      row.append(av, main, el("span", { class: "ue-chip" }, e.type)); row.addEventListener("mousedown", (ev) => { ev.preventDefault(); this.editor.mentions!.select(i); });
      pop.append(row); if (i === s.selected) { dom.setAttribute("aria-activedescendant", id); queueMicrotask(() => row.scrollIntoView?.({ block: "nearest" })); }
    });
    const status = (t: string) => { const d = el("div", { class: "ue-mention-status" }, t); pop.append(d); };
    if (s.loading) status(this.tr.t("Searching…")); else if (s.error) status(this.tr.t("Search failed: {message}", { message: s.error })); else if (s.searched && !s.items.length) status(this.tr.t("No matches"));
    if (s.hasMore) { const b = el("button", { type: "button", class: "ue-btn" }, this.tr.t(s.loadingMore ? "Loading…" : "Load more")); b.addEventListener("mousedown", (ev) => { ev.preventDefault(); this.editor.mentions!.loadMore(); }); pop.append(b); }
    try {
      const c = this.editor.view.coordsAtPos(s.from); const width = pop.offsetWidth || 260; const height = pop.offsetHeight || 200;
      pop.style.left = Math.max(4, Math.min(c.left, window.innerWidth - width - 8)) + "px";
      let top = c.bottom + 4;
      if (top + height > window.innerHeight - 8 && c.top - height - 4 > 8) top = c.top - height - 4;
      pop.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + "px";
    } catch { /* no layout */ }
    this.activeMentionId = pop.id;
  }
  private refresh() {
    const ed = this.editor, s = ed.getActiveState();
    queueMicrotask(() => this.ensureStops.forEach((f) => f()));
    this.btns.forEach((btn, id) => {
      const b = (btn as any)._b as Btn;
      btn.disabled = !ed.canExecute(b.cmd, b.payload) && !(b.cmd === "undo" || b.cmd === "redo" ? false : false);
      if (b.active) btn.setAttribute("aria-pressed", String(b.active(s)));
      void id;
    });
    if (this.importBtn) this.importBtn.disabled = ed.isReadOnly();
    this.tableBar.classList.toggle("ue-on", s.inTable);
    if (!s.inTable && this.panel?.visible) { this.panel.hide(); this.propsBtn?.setAttribute("aria-expanded", "false"); }
    this.refreshImageBar();
    if (this.selects.fontFamily) this.selects.fontFamily.options[0].text = s.fontFamily === "mixed" ? this.tr.t("Font (mixed)") : s.fontFamily ? s.fontFamily.split(",")[0].replace(/["']/g, "") : this.tr.t("Font");
    if (this.selects.fontSize) this.selects.fontSize.options[0].text = s.fontSize === "mixed" ? this.tr.t("Size (mixed)") : s.fontSize ?? this.tr.t("Size");
    if (this.selects.heading) this.selects.heading.options[0].text = s.heading ? this.tr.t("Heading {n}", { n: s.heading }) : this.tr.t("Style");
    if (this.selects.lineHeight) this.selects.lineHeight.options[0].text = s.lineHeight ?? this.tr.t("Line spacing");
    const w = ed.getWordCount(); const sel = ed.getSelectedText();
    const t = this.tr; const words = t.plural("status.words", w, { one: "{n} word", other: "{n} words" });
    const nsel = sel ? sel.trim().split(/\s+/).filter(Boolean).length : 0;
    const block = s.inTable ? t.t("Table") : s.list === "bullet" ? t.t("Bulleted list") : s.list === "ordered" ? t.t("Numbered list") : s.blockquote ? t.t("Blockquote") : s.heading ? t.t("Heading {n}", { n: s.heading }) : t.t("Paragraph");
    const marks = [s.bold ? t.t("Bold (Ctrl+B)") : "", s.italic ? t.t("Italic (Ctrl+I)") : "", s.underline ? t.t("Underline (Ctrl+U)") : ""].filter(Boolean).join(", ");
    const full = this.el.classList.contains("ue-fullscreen") ? t.t("Fullscreen") : "";
    this.status.textContent = [block + (marks ? " · " + marks : ""), words, t.t("{n} characters", { n: ed.getCharacterCount() }), t.t("{n} min read", { n: Math.max(1, Math.round(w / 200)) }), ...(sel ? [t.t("{n} selected", { n: nsel })] : []), ...(full ? [full] : []), t.t(ed.isDirty ? "Unsaved changes" : "All changes saved")].join(" · ");
  }
  private hidePastePopup() { this.pop?.remove(); this.pop = null; clearTimeout(this.popTimer); }
  private showPastePopup(report: FidelityReport) {
    this.hidePastePopup();
    const p = (this.pop = document.createElement("div")); p.className = "ue-paste-pop"; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", this.tr.t("Paste options"));
    const head = document.createElement("div"); head.className = "ue-paste-head";
    const title = document.createElement("strong"); title.textContent = this.tr.t("Paste options");
    const close = document.createElement("button"); close.className = "ue-btn ue-paste-close"; close.type = "button"; close.setAttribute("aria-label", this.tr.t("Close")); close.textContent = "×";
    close.addEventListener("click", () => this.hidePastePopup());
    head.append(title, close);
    const src = document.createElement("small"); src.textContent = this.tr.t("Source: {source} · {n} notice(s)", { source: report.source, n: report.unsupported.length + report.unavailable.length });
    const list = document.createElement("div"); list.className = "ue-paste-list"; list.setAttribute("role", "menu");
    for (const [mode, label] of PASTE_LABELS) {
      const b = document.createElement("button"); b.className = "ue-paste-item"; b.type = "button"; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(mode === report.mode));
      b.textContent = this.tr.t(label);
      b.addEventListener("click", () => { this.pasteApplying = true; try { this.editor.repasteAs(mode); } finally { this.pasteApplying = false; this.hidePastePopup(); this.editor.focus(); } });
      list.appendChild(b);
    }
    p.append(head, src, list);
    this.el.appendChild(p);
    this.popTimer = setTimeout(() => this.hidePastePopup(), 12000);
    p.addEventListener("keydown", (e) => { if (e.key === "Escape") this.hidePastePopup(); });
  }
  destroy() { document.removeEventListener("mousedown", this.onOutside); document.removeEventListener("keydown", this.onFullKey, true); this.editor.view.dom.removeEventListener("click", this.onMoreClick); this.toggleFullscreen(false); this.hideColorPop(); this.hideLinkPopup(); this.hidePastePopup(); this.findUi?.destroy(); this.emojiUi?.destroy(); this.symbolUi?.destroy(); this.sourceUi?.destroy(); this.picker?.destroy(); this.panel?.destroy(); this.editor.view.dom.removeEventListener("keydown", this.onKey); this.pop2?.remove(); this.fileInput?.remove(); this.offs.forEach((o) => o()); clearTimeout(this.popTimer); this.editor.destroy(); this.el.remove(); }
}
export { Tessa };
