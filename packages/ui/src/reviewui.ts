import type { Tessa } from "@dev-usma-07/core";
import type { Translator } from "@dev-usma-07/i18n";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: (string | Node)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === null || v === false) continue; if (k === "class") n.className = v; else if (k in n && k !== "list") (n as any)[k] = v; else n.setAttribute(k, String(v)); }
  n.append(...kids); return n;
};
type Apis = { comments?: any; track?: any; revisions?: any; author: () => string };

/** One side panel with three tabs: Comments, Suggestions (suggesting mode + accept/reject), History (snapshots, compare, restore). All text is set with textContent. */
export function createReviewPanel(editor: Tessa, apis: Apis, tr: Translator, root: HTMLElement, onClose: () => void) {
  const panel = h("div", { class: "ue-panel ue-review-panel", hidden: true, role: "complementary", "aria-label": tr.t("Review") });
  const close = h("button", { type: "button", class: "ue-btn ue-glyph", "aria-label": tr.t("Close"), "data-glyph": "✕" });
  const tabs = h("div", { class: "ue-tabs", role: "tablist" }); const body = h("div", { class: "ue-review-body", role: "tabpanel" });
  const kinds = ([apis.comments && "comments", apis.track && "suggestions", apis.revisions && "history"].filter(Boolean)) as string[];
  const label: Record<string, string> = { comments: "Comments", suggestions: "Suggestions", history: "History" };
  let tab = kinds[0]; const unsub: (() => void)[] = [];
  const btn = (text: string, fn: () => void, cls = "ue-btn") => { const b = h("button", { type: "button", class: cls }, text); b.addEventListener("click", fn); return b; };
  const empty = (t: string) => h("p", { class: "ue-muted" }, tr.t(t));

  function renderComments() {
    const api = apis.comments; const wrap = h("div", {});
    const ta = h("textarea", { "aria-label": tr.t("Comment"), placeholder: tr.t("Comment on the selected text"), rows: 2, maxLength: 5000 }) as HTMLTextAreaElement; const msg = h("div", { role: "status", class: "ue-muted" }, " ");
    wrap.append(ta, btn(tr.t("Add comment"), () => { const t = api.add(ta.value, apis.author()); if (t) { ta.value = ""; msg.textContent = " "; } else msg.textContent = tr.t("Select some text first (and write a comment)"); }), msg);
    const threads = api.list(); if (!threads.length) wrap.append(empty("No comments yet"));
    for (const t of threads) {
      const card = h("div", { class: "ue-card" + (t.resolved ? " ue-resolved" : ""), "data-thread": t.id }, h("div", { class: "ue-quote" }, t.present ? t.anchor : `${t.anchor} ⚠`));
      for (const m of t.messages) card.append(h("div", { class: "ue-msg" }, h("b", {}, m.author), ": ", m.text));
      const rep = h("input", { type: "text", "aria-label": tr.t("Reply"), placeholder: tr.t("Reply") }) as HTMLInputElement;
      rep.addEventListener("keydown", (e) => { if (e.key === "Enter" && rep.value.trim()) { api.reply(t.id, rep.value, apis.author()); } });
      card.append(rep, h("div", { class: "ue-row2" }, btn(tr.t("Go to"), () => api.focus(t.id)), btn(t.resolved ? tr.t("Reopen") : tr.t("Resolve"), () => api.resolve(t.id, !t.resolved)), btn(tr.t("Delete"), () => api.remove(t.id))));
      wrap.append(card);
    }
    return wrap;
  }
  function renderSuggestions() {
    const api = apis.track; const wrap = h("div", {});
    const cb = h("input", { type: "checkbox" }) as HTMLInputElement; cb.checked = api.suggesting; cb.addEventListener("change", () => { api.setSuggesting(cb.checked); });
    wrap.append(h("label", {}, cb, " ", tr.t("Suggesting mode")), h("div", { class: "ue-row2" }, btn(tr.t("Accept all"), () => api.acceptAll()), btn(tr.t("Reject all"), () => api.rejectAll())));
    const list = api.list(); if (!list.length) wrap.append(empty("No suggestions"));
    for (const s of list) wrap.append(h("div", { class: "ue-card", "data-suggestion": s.id }, h("div", {}, h("b", {}, s.author), " ", s.type === "add" ? tr.t("added") : tr.t("deleted"), ": ", h(s.type === "add" ? "ins" : "del", {}, s.text)), h("div", { class: "ue-row2" }, btn(tr.t("Accept"), () => api.accept(s.id)), btn(tr.t("Reject"), () => api.reject(s.id)))));
    return wrap;
  }
  async function renderHistory(token: number) {
    const api = apis.revisions; const wrap = h("div", {}); const name = h("input", { type: "text", "aria-label": tr.t("Version name"), placeholder: tr.t("Version name") }) as HTMLInputElement; const diff = h("div", { class: "ue-diff", "aria-live": "polite" });
    if (api.canSave) wrap.append(name, btn(tr.t("Save version"), async () => { await api.snapshot(name.value || undefined, apis.author()); name.value = ""; draw(); }));
    let list: any[] = []; try { list = await api.list(); } catch { wrap.append(empty("Version history is unavailable")); }
    if (token !== drawn) return wrap; if (!list.length) wrap.append(empty("No saved versions"));
    for (const r of list) wrap.append(h("div", { class: "ue-card", "data-rev": r.id }, h("div", {}, h("b", {}, r.label), " ", h("span", { class: "ue-muted" }, new Date(r.at).toLocaleString())),
      h("div", { class: "ue-row2" }, btn(tr.t("Compare"), async () => { const d = await api.diff(r.id); diff.replaceChildren(); diff.insertAdjacentHTML("beforeend", d.html); if (!d.added && !d.removed) diff.append(empty("No differences")); }),
        ...(api.canSave ? [btn(tr.t("Restore"), async () => { await api.restore(r.id); draw(); })] : []))));
    wrap.append(diff); return wrap;
  }
  let drawn = 0;
  function draw() {
    const token = ++drawn; tabs.replaceChildren(...kinds.map((k) => { const b = h("button", { type: "button", role: "tab", "aria-selected": String(k === tab), class: "ue-tab" }, tr.t(label[k])); b.addEventListener("click", () => { tab = k; draw(); }); return b; }));
    const put = (n: Node) => { if (token === drawn) body.replaceChildren(n); };
    if (tab === "comments") put(renderComments()); else if (tab === "suggestions") put(renderSuggestions()); else if (tab === "history") renderHistory(token).then(put);
  }
  if (apis.comments) unsub.push(apis.comments.onChange(() => panel.hidden || draw())); if (apis.track) unsub.push(apis.track.onChange(() => panel.hidden || draw()));
  panel.append(h("div", { class: "ue-panel-head" }, h("b", {}, tr.t("Review")), close), tabs, body);
  const hide = (refocus = false) => { panel.hidden = true; onClose(); if (refocus) editor.focus(); };
  close.addEventListener("click", () => hide(true)); panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); hide(true); } });
  root.append(panel);
  return { panel, get visible() { return !panel.hidden; }, open(t?: string) { if (t && kinds.includes(t)) tab = t; panel.hidden = false; draw(); }, hide, refresh: draw, destroy() { unsub.forEach((f) => f()); panel.remove(); } };
}
