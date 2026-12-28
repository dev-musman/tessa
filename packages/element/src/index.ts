import { EditorUI, type UIOptions, Tessa } from "@dev-usma-07/ui";
import type { EditorOptions } from "@dev-usma-07/core";

export type IpsEditorChangeDetail = { html: string; text: string; wordCount: number };
const BOOL = (v: string | null) => v !== null && v !== "false";

/**
 * <ips-editor> — framework-agnostic custom element (works in Angular with CUSTOM_ELEMENTS_SCHEMA, Svelte, Lit, plain HTML).
 * Light DOM on purpose: ProseMirror's selection handling is unreliable inside shadow roots on some browsers.
 *
 * Attributes: value (HTML), readonly, placeholder, no-toolbar, no-status-bar
 * Properties: options (full EditorOptions, set BEFORE connecting), value, readOnly, editor (instance)
 * Events (bubbling CustomEvents): ips-ready, ips-change {html,text,wordCount}, ips-error {code,message}, ips-save, ips-selection
 * Form: participates in <form> submission with `name` when ElementInternals is available.
 */
export class IpsEditorElement extends HTMLElement {
  static formAssociated = true;
  static observedAttributes = ["value", "readonly", "placeholder"];
  private ui: EditorUI | null = null; private host: HTMLElement | null = null; private internals: ElementInternals | null = null;
  private off: (() => void)[] = [];
  private _options: Partial<UIOptions> = {}; private _value: string | null = null; private lastEmitted = "";
  constructor() { super(); try { this.internals = (this as any).attachInternals?.() ?? null; } catch { this.internals = null; } }

  get editor(): Tessa | null { return this.ui?.editor ?? null; }
  get options() { return this._options; }
  set options(o: Partial<UIOptions>) { this._options = o ?? {}; if (this.isConnected && this.ui) this.rebuild(); }
  get value(): string { return this.editor ? this.editor.getHTML() : this._value ?? ""; }
  set value(v: string) { this._value = v ?? ""; this.applyValue(); }
  get readOnly() { return this.hasAttribute("readonly"); }
  set readOnly(v: boolean) { this.toggleAttribute("readonly", !!v); }
  getHTML() { return this.editor?.getHTML() ?? this._value ?? ""; }
  setHTML(h: string) { this.value = h; }
  executeCommand(name: string, payload?: unknown) { return this.editor?.executeCommand(name, payload) ?? false; }
  focus() { this.editor?.focus(); }

  connectedCallback() { if (!this.ui) this.build(); }
  disconnectedCallback() { this.teardown(); }
  attributeChangedCallback(name: string, _old: string | null, val: string | null) {
    if (!this.ui) return;
    if (name === "readonly") this.ui.editor.setReadOnly(BOOL(val));
    else if (name === "value" && val !== null) { this._value = val; this.applyValue(); }
    else if (name === "placeholder") this.rebuild();
  }

  private applyValue() {
    if (!this.ui || this._value === null || this._value === this.lastEmitted) return;
    if (this.ui.editor.getHTML() !== this._value) this.ui.editor.setHTML(this._value);
  }
  private build() {
    this.host = document.createElement("div"); this.appendChild(this.host);
    const initial = this._value ?? this.getAttribute("value") ?? this._options.content ?? "";
    const opts: UIOptions = { ...this._options, content: initial, readOnly: this.readOnly || this._options.readOnly, placeholder: this.getAttribute("placeholder") ?? this._options.placeholder,
      toolbar: !this.hasAttribute("no-toolbar") && this._options.toolbar !== false, statusBar: !this.hasAttribute("no-status-bar") && this._options.statusBar !== false } as UIOptions;
    try { this.ui = new EditorUI(this.host, opts); } catch (e) { this.dispatch("ips-error", { code: (e as any)?.code ?? "ERROR", message: (e as Error).message }); return; }
    const ed = this.ui.editor;
    this.off.push(
      ed.on("change", ({ envelope }) => { this.lastEmitted = envelope.html; this._value = envelope.html; this.internals?.setFormValue?.(envelope.html); this.dispatch("ips-change", { html: envelope.html, text: envelope.text, wordCount: ed.getWordCount() }); }),
      ed.on("error", (e) => this.dispatch("ips-error", { code: e.code, message: e.message })),
      ed.on("save", () => this.dispatch("ips-save", {})),
      ed.on("selectionChange", ({ active }) => this.dispatch("ips-selection", active)),
    );
    this.internals?.setFormValue?.(ed.getHTML());
    this.dispatch("ips-ready", {});
  }
  private teardown() { this.off.forEach((f) => f()); this.off = []; this.ui?.destroy(); this.ui = null; this.host?.remove(); this.host = null; }
  private rebuild() { const v = this.ui ? this.ui.editor.getHTML() : this._value; this.teardown(); this._value = v; this.build(); }
  private dispatch(type: string, detail: unknown) { this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true })); }
  // form-associated lifecycle
  formResetCallback() { this.editor?.setHTML(this.getAttribute("value") ?? ""); }
  formDisabledCallback(disabled: boolean) { this.editor?.setReadOnly(disabled || this.readOnly); }
}

/** Register <ips-editor> (idempotent). Pass a different tag name to avoid clashes. */
export function defineIpsEditor(tag = "ips-editor"): typeof IpsEditorElement {
  if (!customElements.get(tag)) customElements.define(tag, class extends IpsEditorElement {});
  return customElements.get(tag) as typeof IpsEditorElement;
}
export type { EditorOptions };
