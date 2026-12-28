import type { Tessa } from "@dev-usma-07/core";
import type { Translator } from "@dev-usma-07/i18n";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: (string | Node)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === null || v === false) continue; if (k === "class") n.className = v; else if (k in n && k !== "list") (n as any)[k] = v; else n.setAttribute(k, String(v)); }
  n.append(...kids); return n;
};
const HEX = /^#[0-9a-f]{6}$/i;
const SWATCHES = ["#fef3c7", "#fee2e2", "#dcfce7", "#dbeafe", "#ede9fe", "#fce7f3", "#e5e7eb", "#fde68a", "#fca5a5", "#86efac", "#93c5fd", "#c4b5fd", "#1f2937", "#ffffff"];

/** 8×8 hover grid + custom rows/columns. Keyboard: arrows move, Enter/Space inserts, Escape closes. */
export function createTablePicker(editor: Tessa, tr: Translator, root: HTMLElement) {
  const pop = h("div", { class: "ue-pop", role: "dialog", hidden: true, "aria-label": tr.t("Insert table") });
  const grid = h("div", { class: "ue-grid", role: "group", "aria-label": tr.t("Table size") });
  const label = h("div", { class: "ue-grid-label", "aria-live": "polite" }, " ");
  const header = h("input", { type: "checkbox", checked: true, id: "ue-tp-h" + Math.random().toString(36).slice(2, 6) }) as HTMLInputElement;
  const cells: HTMLButtonElement[] = []; let anchor: HTMLElement | null = null;
  const paint = (r: number, c: number) => { cells.forEach((b, i) => { b.dataset.on = String(Math.floor(i / 8) < r && i % 8 < c); }); label.textContent = r && c ? `${c} × ${r}` : " "; };
  const insert = (rows: number, cols: number) => { close(); editor.focus(); editor.executeCommand("insertTable", { rows, cols, headerRow: header.checked }); };
  for (let i = 0; i < 64; i++) {
    const r = Math.floor(i / 8) + 1, c = (i % 8) + 1;
    const b = h("button", { type: "button", class: "ue-grid-cell", "aria-label": tr.t("Insert {cols} × {rows} table", { cols: c, rows: r }), tabIndex: i === 0 ? 0 : -1 });
    b.addEventListener("mouseenter", () => paint(r, c)); b.addEventListener("focus", () => paint(r, c)); b.addEventListener("click", () => insert(r, c));
    b.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[e.key as "ArrowRight"]; if (!d) return;
      const col = i % 8; if ((e.key === "ArrowRight" && col === 7) || (e.key === "ArrowLeft" && col === 0)) return;
      const n = cells[i + d]; if (n) { e.preventDefault(); cells.forEach((x) => (x.tabIndex = -1)); n.tabIndex = 0; n.focus(); }
    });
    cells.push(b); grid.append(b);
  }
  grid.addEventListener("mouseleave", () => paint(0, 0));
  const rows = h("input", { type: "number", min: 1, max: 50, value: "3", "aria-label": tr.t("Rows") }) as HTMLInputElement;
  const cols = h("input", { type: "number", min: 1, max: 20, value: "3", "aria-label": tr.t("Columns") }) as HTMLInputElement;
  const clamp = (v: string, max: number) => Math.max(1, Math.min(max, Math.floor(+v) || 1));
  const custom = h("button", { type: "button", class: "ue-btn" }, tr.t("Insert")); custom.addEventListener("click", () => insert(clamp(rows.value, 50), clamp(cols.value, 20)));
  pop.append(grid, label, h("div", { class: "ue-pop-row" }, h("label", { htmlFor: header.id }, header, " ", tr.t("Header row"))), h("div", { class: "ue-pop-row" }, rows, "×", cols, custom));
  pop.addEventListener("mousedown", (e) => { if (!/^(INPUT)$/.test((e.target as HTMLElement).tagName)) e.preventDefault(); });
  pop.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } });
  root.append(pop);
  const onDoc = (e: MouseEvent) => { if (!pop.hidden && !pop.contains(e.target as Node) && !anchor?.contains(e.target as Node)) close(); };
  document.addEventListener("mousedown", onDoc);
  function open(a: HTMLElement) {
    anchor = a; const rr = root.getBoundingClientRect(), ar = a.getBoundingClientRect();
    pop.hidden = false;
    const width = pop.offsetWidth, height = pop.offsetHeight;
    pop.style.left = Math.max(4, Math.min(ar.left - rr.left, rr.width - width - 4)) + "px";
    let top = ar.bottom - rr.top + 6;
    if (ar.bottom + height + 8 > window.innerHeight && ar.top - height - 6 > 0) top = ar.top - rr.top - height - 6;
    pop.style.top = Math.max(4, top) + "px";
    a.setAttribute("aria-expanded", "true"); paint(0, 0);
    cells.forEach((x, i) => (x.tabIndex = i === 0 ? 0 : -1)); cells[0].focus();
  }
  function close(refocus = false) { if (pop.hidden) return; pop.hidden = true; anchor?.setAttribute("aria-expanded", "false"); if (refocus) anchor?.focus(); }
  return { pop, toggle(a: HTMLElement) { if (pop.hidden) open(a); else close(true); }, close, destroy() { document.removeEventListener("mousedown", onDoc); pop.remove(); }, retitle() { pop.setAttribute("aria-label", tr.t("Insert table")); } };
}

/** Floating, non-modal "Table properties" panel. Every control applies immediately and is one undo step. */
export function createTablePanel(editor: Tessa, tr: Translator, root: HTMLElement, onClose: () => void) {
  const panel = h("aside", { class: "ue-panel", role: "complementary", hidden: true, "aria-label": tr.t("Table properties") });
  const close = h("button", { type: "button", class: "ue-btn", "aria-label": tr.t("Close") }); close.classList.add("ue-glyph"); close.dataset.glyph = "✕"; close.addEventListener("click", () => { hide(); onClose(); });
  const err = h("div", { role: "alert", class: "ue-err", style: "color:#dc2626;font-size:12px;padding:0 14px" });
  const run = (cmd: string, payload?: unknown) => () => { err.textContent = ""; const ok = editor.executeCommand(cmd, payload); if (!ok && /^move/.test(cmd)) err.textContent = tr.t("That move is not possible here (merged cells or edge of table)"); };
  const btn = (label: string, title: string, fn: () => void) => { const b = h("button", { type: "button", class: "ue-btn", title, "aria-label": title }, label); b.addEventListener("click", fn); return b; };
  const sec = (title: string, ...kids: Node[]) => h("section", {}, h("h4", {}, title), ...kids);
  const hex = (value: string, aria: string) => h("input", { type: "text", value, maxLength: 7, placeholder: "#RRGGBB", "aria-label": aria, spellcheck: false }) as HTMLInputElement;
  const readHex = (i: HTMLInputElement) => { let v = i.value.trim(); if (v && v[0] !== "#") v = "#" + v; if (!HEX.test(v)) { i.setAttribute("aria-invalid", "true"); err.textContent = tr.t("Enter a colour like #4f46e5"); return null; } i.removeAttribute("aria-invalid"); err.textContent = ""; return v.toLowerCase(); };

  // structure
  const structure = sec(tr.t("Rows and columns"), h("div", { class: "ue-row2" },
    btn("+Row↑", tr.t("Insert row above"), run("addRowBefore")), btn("+Row↓", tr.t("Insert row below"), run("addRowAfter")), btn("+Col←", tr.t("Insert column before"), run("addColumnBefore")), btn("+Col→", tr.t("Insert column after"), run("addColumnAfter")),
    btn("−Row", tr.t("Delete row"), run("deleteRow")), btn("−Col", tr.t("Delete column"), run("deleteColumn")), btn(tr.t("Merge"), tr.t("Merge cells"), run("mergeCells")), btn(tr.t("Split"), tr.t("Split cell"), run("splitCell")),
    btn(tr.t("Header row"), tr.t("Toggle header row"), run("toggleHeaderRow")), btn(tr.t("Header column"), tr.t("Toggle header column"), run("toggleHeaderColumn")),
    btn("↑Row", tr.t("Move row up"), run("moveRowUp")), btn("↓Row", tr.t("Move row down"), run("moveRowDown")), btn("←Col", tr.t("Move column left"), run("moveColumnLeft")), btn("→Col", tr.t("Move column right"), run("moveColumnRight"))));

  // colour
  const bg = hex("", tr.t("Custom colour (hex)")); const apply = btn(tr.t("Apply"), tr.t("Apply cell colour"), () => { const v = readHex(bg); if (v) editor.executeCommand("cellBackground", v); });
  const sw = h("div", { class: "ue-swatches" });
  for (const c of SWATCHES) { const b = h("button", { type: "button", class: "ue-swatch", style: `background:${c}`, title: c, "aria-label": tr.t("Cell colour {color}", { color: c }) }); b.addEventListener("click", () => editor.executeCommand("cellBackground", c)); sw.append(b); }
  const none = h("button", { type: "button", class: "ue-swatch ue-none", title: tr.t("No colour"), "aria-label": tr.t("No colour") }); none.addEventListener("click", () => editor.executeCommand("cellBackground", null)); sw.prepend(none);
  const color = sec(tr.t("Cell colour"), sw, h("div", { class: "ue-row2", style: "margin-top:8px" }, bg, apply));

  // borders
  const target = h("select", { "aria-label": tr.t("Border sides") }) as HTMLSelectElement;
  for (const [v, l] of [["all", "All"], ["outer", "Outer"], ["inner", "Inner"], ["top", "Top"], ["right", "Right"], ["bottom", "Bottom"], ["left", "Left"], ["none", "None"]]) target.add(new Option(tr.t(l), v));
  const width = h("select", { "aria-label": tr.t("Border thickness") }) as HTMLSelectElement; for (const w of ["1px", "2px", "3px"]) width.add(new Option(w, w));
  const bcol = hex("#111827", tr.t("Border colour (hex)"));
  const borders = sec(tr.t("Borders"), h("div", { class: "ue-row2" }, target, width, bcol), h("div", { class: "ue-row2", style: "margin-top:8px" },
    btn(tr.t("Apply borders"), tr.t("Apply borders"), () => { if (target.value === "none") return void editor.executeCommand("cellBorders", { target: "none", border: null }); const v = readHex(bcol); if (v) editor.executeCommand("cellBorders", { target: target.value, border: `${width.value} solid ${v}` }); })));

  // alignment + padding
  const align = sec(tr.t("Alignment"), h("div", { class: "ue-row2" },
    btn("⇤", tr.t("Align left"), run("cellHorizontalAlign", "left")), btn("≡", tr.t("Align center"), run("cellHorizontalAlign", "center")), btn("⇥", tr.t("Align right"), run("cellHorizontalAlign", "right")),
    btn("⤒", tr.t("Align top"), run("cellVerticalAlign", "top")), btn("↕", tr.t("Align middle"), run("cellVerticalAlign", "middle")), btn("⤓", tr.t("Align bottom"), run("cellVerticalAlign", "bottom"))));
  const pad = h("select", { "aria-label": tr.t("Cell padding") }) as HTMLSelectElement; pad.add(new Option(tr.t("Cell padding"), "", true, true)); for (const p of ["0px", "4px", "8px", "12px", "16px"]) pad.add(new Option(p, p));
  pad.addEventListener("change", () => { if (pad.value) editor.executeCommand("cellPadding", pad.value); pad.selectedIndex = 0; });
  const tw = h("select", { "aria-label": tr.t("Table width") }) as HTMLSelectElement; tw.add(new Option(tr.t("Table width"), "", true, true)); for (const [v, l] of [["", "Auto"], ["50%", "50%"], ["75%", "75%"], ["100%", "100%"]]) tw.add(new Option(tr.t(l), v || "auto"));
  tw.addEventListener("change", () => { if (tw.value) editor.executeCommand("tableAttrs", { width: tw.value === "auto" ? null : tw.value }); tw.selectedIndex = 0; });
  const cw = h("input", { type: "number", min: 20, max: 2000, placeholder: "px", "aria-label": tr.t("Column width (px)"), style: "width:72px;height:30px;border:1px solid var(--ue-border);border-radius:8px;padding:0 6px;background:var(--ue-bg);color:inherit" }) as HTMLInputElement;
  const style = h("select", { "aria-label": tr.t("Table style") }) as HTMLSelectElement; style.add(new Option(tr.t("Table style"), "", true, true)); for (const [v, l] of [["plain", "Plain"], ["grid", "Grid"], ["banded", "Banded"], ["minimal", "Minimal"]]) style.add(new Option(tr.t(l), v));
  style.addEventListener("change", () => { if (style.value) editor.executeCommand("tablePreset", style.value); style.selectedIndex = 0; });
  const layout = sec(tr.t("Layout"), h("div", { class: "ue-row2" }, pad, tw), h("div", { class: "ue-row2", style: "margin-top:8px" }, style),
    h("div", { class: "ue-row2", style: "margin-top:8px" }, cw, btn(tr.t("Set width"), tr.t("Set column width"), () => { err.textContent = ""; if (!editor.executeCommand("columnWidth", { width: +cw.value })) err.textContent = tr.t("Width must be 20–2000 px"); }), btn(tr.t("Auto"), tr.t("Reset column width"), run("columnWidth", { width: null }))),
    h("div", { class: "ue-row2", style: "margin-top:8px" }, btn(tr.t("Striped rows"), tr.t("Striped rows"), run("stripes", { even: "#f3f4f6", odd: null })), btn(tr.t("No stripes"), tr.t("No stripes"), run("stripes", { even: null, odd: null }))));
  const danger = sec(tr.t("Danger zone"), btn(tr.t("Delete table"), tr.t("Delete table"), run("deleteTable")));

  panel.append(h("div", { class: "ue-panel-head" }, h("b", {}, tr.t("Table properties")), close), structure, color, borders, align, layout, danger, err);
  panel.addEventListener("mousedown", (e) => { if (!/^(INPUT|SELECT|OPTION)$/.test((e.target as HTMLElement).tagName)) e.preventDefault(); });
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); hide(); onClose(); } });
  root.append(panel);
  function hide() { panel.hidden = true; }
  return { panel, show() { panel.hidden = false; }, hide, toggle() { panel.hidden = !panel.hidden; return !panel.hidden; }, get visible() { return !panel.hidden; }, destroy() { panel.remove(); } };
}
