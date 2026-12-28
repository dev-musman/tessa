import type { Tessa } from "@dev-usma-07/core";
import type { Translator } from "@dev-usma-07/i18n";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: (string | Node)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === null || v === false) continue; if (k === "class") n.className = v; else if (k in n && k !== "list") (n as any)[k] = v; else n.setAttribute(k, String(v)); }
  n.append(...kids); return n;
};
type FindOpts = { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; inSelection?: boolean; preserveCase?: boolean };
type FindSum = { count: number; current: number; error?: string; truncated?: boolean };
type FindApi = { find(q: string, o?: FindOpts): FindSum; next(): FindSum; prev(): FindSum; replace(r: string): boolean; replaceAll(r: string): number; clear(): void; captureScope?(): boolean };

/** Find & replace panel (Ctrl+F). Searches as you type; Enter = next, Shift+Enter = previous, Esc closes and clears. */
export function createFindPanel(editor: Tessa, api: FindApi, tr: Translator, root: HTMLElement, onClose: () => void) {
  const panel = h("div", { class: "ue-panel ue-find-panel", role: "search", hidden: true, "aria-label": tr.t("Find and replace") });
  const q = h("input", { type: "text", "aria-label": tr.t("Find"), placeholder: tr.t("Find"), spellcheck: false }) as HTMLInputElement;
  const r = h("input", { type: "text", "aria-label": tr.t("Replace with"), placeholder: tr.t("Replace with"), spellcheck: false }) as HTMLInputElement;
  const cb = () => h("input", { type: "checkbox" }) as HTMLInputElement; const mc = cb(), ww = cb(), rx = cb(), sel_ = cb(), pc = cb();
  const count = h("div", { role: "status", "aria-live": "polite", class: "ue-find-count" }, " ");
  const show = (s: FindSum) => {
    count.textContent = !q.value ? " " : s.error ? tr.t(s.error) : sel_.checked && !s.count && !editor.getSelectedText() && !scoped ? tr.t("Select text first") : s.count ? tr.t("{current} of {count}", { current: s.current + 1, count: s.count }) + (s.truncated ? " · " + tr.t("Showing the first {n} matches", { n: s.count }) : "") : tr.t("No matches");
    q.setAttribute("aria-invalid", s.error ? "true" : "false");
  };
  let scoped = false; // an "in selection" scope was captured
  const opts = (): FindOpts => ({ caseSensitive: mc.checked, wholeWord: ww.checked, regex: rx.checked, inSelection: sel_.checked, preserveCase: pc.checked });
  const run = () => { const s = api.find(q.value, opts()); scoped = sel_.checked && (s.count > 0 || scoped); show(s); };
  const btn = (label: string, title: string, fn: () => void) => { const b = h("button", { type: "button", class: "ue-btn", title, "aria-label": title }, label); b.addEventListener("click", fn); return b; };
  q.addEventListener("input", run); for (const c of [mc, ww, rx, pc]) c.addEventListener("change", run); sel_.addEventListener("change", () => { scoped = sel_.checked ? scoped : false; run(); });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); show(e.shiftKey ? api.prev() : api.next()); } });
  const close = h("button", { type: "button", class: "ue-btn ue-glyph", "aria-label": tr.t("Close"), "data-glyph": "✕" }); close.addEventListener("click", () => hide(true));
  const replaceAll = btn(tr.t("Replace all"), tr.t("Replace all"), () => { const n = api.replaceAll(r.value); count.textContent = tr.t("{n} replaced", { n }); });
  panel.append(h("div", { class: "ue-panel-head" }, h("b", {}, tr.t("Find and replace")), close),
    h("section", {}, h("div", { class: "ue-row2" }, q, btn("↑", tr.t("Previous match"), () => show(api.prev())), btn("↓", tr.t("Next match"), () => show(api.next()))), count),
    h("section", {}, h("div", { class: "ue-row2" }, r, btn(tr.t("Replace"), tr.t("Replace"), () => { api.replace(r.value); run(); }), replaceAll)),
    h("section", {}, h("div", { class: "ue-row2 ue-find-opts" }, h("label", {}, mc, " ", tr.t("Match case")), h("label", {}, ww, " ", tr.t("Whole word")), h("label", {}, rx, " ", tr.t("Regular expression")), h("label", {}, sel_, " ", tr.t("In selection")), h("label", {}, pc, " ", tr.t("Preserve case")))));
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); hide(true); } });
  root.append(panel);
  // Safari does not focus a button when it is clicked, so Escape would never reach the panel: listen on the document while the panel is open.
  const docEsc = (e: KeyboardEvent) => { if (e.key === "Escape" && !panel.hidden && !document.querySelector(".ue-dialog-back")) hide(true); };
  function hide(refocus = false) { document.removeEventListener("keydown", docEsc); panel.hidden = true; api.clear(); onClose(); if (refocus) editor.focus(); }
  return {
    panel, get visible() { return !panel.hidden; },
    open() {
      // one word selected -> it becomes the query; several words/paragraphs selected -> the selection becomes the search scope ("In selection")
      const sel = editor.getSelectedText().trim(); scoped = false; sel_.checked = false;
      if (sel && !/\s/.test(sel) && sel.length < 100) q.value = sel; else if (sel && api.captureScope?.()) { sel_.checked = true; scoped = true; }
      panel.hidden = false; document.addEventListener("keydown", docEsc); q.focus(); q.select(); if (q.value) run(); },
    hide, destroy() { document.removeEventListener("keydown", docEsc); api.clear(); panel.remove(); },
  };
}

export type CharGroup = { name: string; chars: string[] };
/** Popover grid for emoji / special characters. Inserts at the selection; stays open (Shift-click or Enter keeps it open, plain click closes). */
export function createCharPicker(editor: Tessa, groups: CharGroup[], label: string, tr: Translator, root: HTMLElement) {
  const pop = h("div", { class: "ue-pop ue-chars", role: "dialog", hidden: true, "aria-label": label });
  let anchor: HTMLElement | null = null; let active = 0;
  const tabs = h("div", { class: "ue-row2", role: "tablist" }); const body = h("div", { class: "ue-char-grid", role: "group" });
  const paint = () => {
    tabs.replaceChildren(...groups.map((g, i) => { const t = h("button", { type: "button", class: "ue-btn", role: "tab", "aria-selected": String(i === active) }, tr.t(g.name)); t.addEventListener("click", () => { active = i; paint(); }); return t; }));
    body.replaceChildren(...groups[active].chars.map((c) => { const b = h("button", { type: "button", class: "ue-char", "aria-label": c, title: c }, c); b.addEventListener("click", (e) => { editor.focus(); editor.insertText(c); if (!e.shiftKey) close(); }); return b; }));
  };
  pop.append(tabs, body); paint();
  pop.addEventListener("mousedown", (e) => e.preventDefault()); pop.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } });
  root.append(pop);
  const onDoc = (e: MouseEvent) => { if (!pop.hidden && !pop.contains(e.target as Node) && !anchor?.contains(e.target as Node)) close(); };
  document.addEventListener("mousedown", onDoc);
  function close(refocus = false) { if (pop.hidden) return; pop.hidden = true; anchor?.setAttribute("aria-expanded", "false"); if (refocus) anchor?.focus(); }
  return {
    pop, destroy() { document.removeEventListener("mousedown", onDoc); pop.remove(); },
    toggle(a: HTMLElement) { if (!pop.hidden) return close(true); anchor = a; const rr = root.getBoundingClientRect(), ar = a.getBoundingClientRect(); pop.style.left = Math.max(4, Math.min(ar.left - rr.left, rr.width - 300)) + "px"; pop.style.top = ar.bottom - rr.top + 6 + "px"; pop.hidden = false; a.setAttribute("aria-expanded", "true"); (body.querySelector("button") as HTMLElement | null)?.focus(); },
  };
}

/** HTML source view: edit the document's portable HTML, Apply re-imports it through the sanitiser and reports what changed. */
export function createSourceView(editor: Tessa, tr: Translator, host: HTMLElement, onClose: () => void) {
  const wrap = h("div", { class: "ue-source", hidden: true });
  const ta = h("textarea", { class: "ue-source-text", spellcheck: false, "aria-label": tr.t("HTML source"), wrap: "off" }) as HTMLTextAreaElement;
  const msg = h("div", { role: "status", class: "ue-source-msg" }, " ");
  const apply = h("button", { type: "button", class: "ue-btn ue-primary-btn" }, tr.t("Apply")), cancel = h("button", { type: "button", class: "ue-btn" }, tr.t("Cancel"));
  apply.addEventListener("click", () => {
    const rep = editor.setHTML(ta.value); const removed = rep.securityRemoved.length;
    if (removed) { msg.textContent = tr.t("Applied. {n} unsafe items were removed.", { n: removed }); ta.value = editor.getHTML(); } else { msg.textContent = tr.t("Applied."); }
    if (!removed) close();
  });
  cancel.addEventListener("click", close);
  wrap.append(ta, h("div", { class: "ue-row2" }, apply, cancel, msg)); host.after(wrap);
  function close() { wrap.hidden = true; host.hidden = false; onClose(); editor.focus(); }
  return { wrap, get visible() { return !wrap.hidden; }, open() { ta.value = editor.getHTML().replace(/></g, ">\n<"); host.hidden = true; wrap.hidden = false; msg.textContent = " "; ta.focus(); }, close, destroy() { wrap.remove(); host.hidden = false; } };
}
