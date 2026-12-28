import type { Translator } from "@dev-usma-07/i18n";
import {
  NO_FILTERS, FILTER_PRESETS, isIdentity, type Filters, type Rect, type Shape, type Canvas2D,
  loadCanvas, cloneCanvas, rotateCanvas, flipCanvas, cropCanvas, filterCanvas, drawStroke, drawShape, drawText, canvasToBlob,
  rectFromPoints, clampRect, constrainRatio, outputType,
} from "@dev-usma-07/media";

/** Every user-facing string of the image editor (it needs a real canvas, so tests cannot render it): the i18n tests use this, and a unit test keeps it in sync with the source. */
export const IMAGE_EDITOR_STRINGS: string[] = ["Apply crop", "Apply filter", "Arrow", "Brightness", "Brush size", "Cancel", "Colour", "Contrast", "Crop", "Crop shape", "Drag on the image to choose the area to keep", "Draw", "Edit image", "Ellipse", "Filters", "Flip horizontally", "Flip vertically", "Free", "Grayscale", "Image tools", "Invert", "Line", "None", "Rectangle", "Reset", "Reset to the original image", "Rotate left", "Rotate right", "Saturation", "Save image", "Sepia", "Shape", "Size", "Text", "Text size", "Text to add", "Text, then click the image", "Type the text first, then click where it goes", "Undo", "Vintage", "Vivid"];

type Tool = "crop" | "draw" | "text" | "rect" | "ellipse" | "line" | "arrow" | "filter";
const TOOLS: [Tool, string, string][] = [
  ["crop", "Crop", "✂"], ["draw", "Draw", "✎"], ["text", "Text", "T"], ["rect", "Rectangle", "▭"], ["ellipse", "Ellipse", "◯"], ["line", "Line", "╱"], ["arrow", "Arrow", "➚"], ["filter", "Filters", "◐"],
];
const MAX_UNDO = 20;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "", attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e;
}

/**
 * Modal image editor: crop (free or fixed ratio), rotate, flip, filters, freehand drawing, text, shapes and arrows, with undo.
 * Resolves with the edited file (same type as the source: png/jpeg/webp, anything else becomes png) or null when cancelled.
 * Rejects when the image cannot be decoded (the caller shows the message).
 */
export async function openImageEditor(tr: Translator, blob: Blob, name: string, host: HTMLElement = document.body): Promise<File | null> {
  const t = (s: string) => tr.t(s);
  let cur = await loadCanvas(blob); const orig = cloneCanvas(cur);
  const undo: Canvas2D[] = []; let tool: Tool = "crop"; let filters: Filters = { ...NO_FILTERS };
  const prevFocus = document.activeElement as HTMLElement | null;

  return new Promise<File | null>((resolve) => {
    const back = h("div", "ue-dialog-back"); const dlg = h("div", "ue-dialog ue-ie", "", { role: "dialog", "aria-modal": "true", "aria-label": t("Edit image") });
    const bar = h("div", "ue-ie-bar", "", { role: "toolbar", "aria-label": t("Image tools") });
    const opts = h("div", "ue-ie-opts"); const stage = h("div", "ue-ie-stage"); const view = h("canvas", "ue-ie-canvas"); stage.append(view);
    const status = h("div", "ue-err", "", { role: "status" }); const foot = h("div", "ue-row");
    dlg.append(h("h3", "", t("Edit image")), bar, opts, stage, status, foot); back.append(dlg); host.append(back);

    const btn = (label: string, title: string, run: () => void, cls = "") => { const b = h("button", cls, label, { type: "button", title, "aria-label": title }); b.addEventListener("click", run); return b; };
    const toolBtns = new Map<Tool, HTMLButtonElement>();
    const sep = () => h("span", "ue-ie-sep", "", { "aria-hidden": "true" });

    // ---- state helpers ----
    let crop: Rect | null = null; let drag: { a: [number, number]; b: [number, number]; pts: [number, number][] } | null = null; let ratio = 0; let preview: Canvas2D | null = null;
    const push = (c: Canvas2D) => { undo.push(cur); if (undo.length > MAX_UNDO) undo.shift(); cur = c; crop = null; drag = null; preview = null; refreshUndo(); render(); };
    const lw = () => { const shown = view.getBoundingClientRect().width; return Math.max(1, +size.value * (shown > 0 ? view.width / shown : 1)); }; // brush size is in on-screen pixels, so it looks the same on any image resolution
    const color = h("input", "", "", { type: "color", value: "#e11d48", "aria-label": t("Colour") }) as HTMLInputElement;
    const size = h("input", "", "", { type: "range", min: "1", max: "24", value: "4", "aria-label": t("Brush size") }) as HTMLInputElement;
    const textIn = h("input", "", "", { type: "text", placeholder: t("Text, then click the image"), "aria-label": t("Text to add") }) as HTMLInputElement;
    const textSize = h("input", "", "", { type: "number", min: "8", max: "400", "aria-label": t("Text size") }) as HTMLInputElement; textSize.value = String(Math.max(16, Math.round(cur.width / 18)));
    const ratioSel = h("select", "", "", { "aria-label": t("Crop shape") }) as HTMLSelectElement;
    for (const [v, l] of [["0", t("Free")], ["1", "1:1"], ["1.3333", "4:3"], ["1.7778", "16:9"], ["0.75", "3:4"]] as const) ratioSel.append(Object.assign(h("option", "", l), { value: v }));
    ratioSel.addEventListener("change", () => { ratio = +ratioSel.value; });

    function render() {
      view.width = cur.width; view.height = cur.height; const x = view.getContext("2d")!; x.clearRect(0, 0, view.width, view.height);
      x.drawImage(preview ?? cur, 0, 0);
      if (tool === "crop" && crop) {
        const r = clampRect(crop, cur.width, cur.height); if (r) {
          x.save(); x.fillStyle = "rgba(0,0,0,.5)"; x.beginPath(); x.rect(0, 0, view.width, view.height); x.rect(r.x, r.y, r.width, r.height); x.fill("evenodd"); x.restore();
          x.save(); x.strokeStyle = "#fff"; x.lineWidth = Math.max(1, cur.width / 500); x.setLineDash([6, 4]); x.strokeRect(r.x, r.y, r.width, r.height); x.restore();
        }
      }
      if (drag && (tool === "draw" || tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow")) {
        if (tool === "draw") drawStroke(x, drag.pts, color.value, lw()); else drawShape(x, tool as Shape, drag.a, drag.b, color.value, lw());
      }
      status.textContent = tool === "crop" && crop ? `${Math.round(crop.width)} × ${Math.round(crop.height)} px` : `${cur.width} × ${cur.height} px`;
      applyBtn.hidden = !(tool === "crop" && !!clampRect(crop ?? { x: 0, y: 0, width: 0, height: 0 }, cur.width, cur.height));
    }
    const pos = (e: PointerEvent): [number, number] => { const r = view.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * view.width, ((e.clientY - r.top) / r.height) * view.height]; };

    view.addEventListener("pointerdown", (e) => {
      if (tool === "filter") return; const p = pos(e);
      if (tool === "text") {
        if (!textIn.value.trim()) { status.textContent = t("Type the text first, then click where it goes"); textIn.focus(); return; }
        const c = cloneCanvas(cur); drawText(c.getContext("2d")!, textIn.value, p[0], p[1], color.value, Math.max(8, +textSize.value || 32)); push(c); return;
      }
      view.setPointerCapture(e.pointerId); drag = { a: p, b: p, pts: [p] }; if (tool === "crop") crop = { x: p[0], y: p[1], width: 0, height: 0 }; render();
    });
    view.addEventListener("pointermove", (e) => {
      if (!drag) return; const p = pos(e); drag.b = p; if (tool === "draw") drag.pts.push(p);
      if (tool === "crop") { let r = rectFromPoints(drag.a[0], drag.a[1], p[0], p[1]); if (ratio) { r = constrainRatio(r, ratio, cur.width, cur.height); r = { ...r, x: p[0] < drag.a[0] ? drag.a[0] - r.width : r.x, y: p[1] < drag.a[1] ? drag.a[1] - r.height : r.y }; } crop = r; }
      render();
    });
    const finish = () => {
      if (!drag) return; const d = drag; drag = null;
      if (tool === "crop") { render(); return; }
      const c = cloneCanvas(cur); const x = c.getContext("2d")!;
      if (tool === "draw") drawStroke(x, d.pts, color.value, lw()); else if (Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) < 3) { render(); return; } else drawShape(x, tool as Shape, d.a, d.b, color.value, lw());
      push(c);
    };
    view.addEventListener("pointerup", finish); view.addEventListener("pointercancel", () => { drag = null; render(); });

    // ---- tool bar ----
    function setTool(next: Tool) {
      if (tool === "filter" && next !== "filter") { preview = null; }
      tool = next; crop = null; drag = null; toolBtns.forEach((b, k) => { b.classList.toggle("ue-on", k === next); b.setAttribute("aria-pressed", String(k === next)); });
      buildOpts(); view.style.cursor = next === "filter" ? "default" : next === "text" ? "text" : "crosshair"; if (next === "filter") previewFilters(); render();
    }
    for (const [k, label, glyph] of TOOLS) { const b = btn(glyph + " " + t(label), t(label), () => setTool(k)); b.setAttribute("aria-pressed", "false"); toolBtns.set(k, b); bar.append(b); }
    bar.append(sep(),
      btn("⟲", t("Rotate left"), () => push(rotateCanvas(cur, 270))), btn("⟳", t("Rotate right"), () => push(rotateCanvas(cur, 90))),
      btn("⇆", t("Flip horizontally"), () => push(flipCanvas(cur, true))), btn("⇅", t("Flip vertically"), () => push(flipCanvas(cur, false))), sep());
    const undoBtn = btn("↶ " + t("Undo"), t("Undo"), doUndo); const resetBtn = btn(t("Reset"), t("Reset to the original image"), () => { if (cur !== orig) push(cloneCanvas(orig)); });
    bar.append(undoBtn, resetBtn);
    function refreshUndo() { undoBtn.disabled = !undo.length; resetBtn.disabled = !undo.length; }
    function doUndo() { const p = undo.pop(); if (p) { cur = p; crop = null; preview = null; refreshUndo(); if (tool === "filter") previewFilters(); render(); } }

    const applyBtn = btn(t("Apply crop"), t("Apply crop"), () => { const c = crop && cropCanvas(cur, crop); if (c) push(c); else status.textContent = t("Drag on the image to choose the area to keep"); }, "ue-primary"); applyBtn.hidden = true;

    // filters
    const sliders: Record<string, HTMLInputElement> = {};
    function previewFilters() { preview = isIdentity(filters) ? null : filterCanvas(cur, filters); render(); }
    function slider(key: "brightness" | "contrast" | "saturation", label: string) {
      const l = h("label", "ue-ie-field", t(label)); const i = h("input", "", "", { type: "range", min: "-100", max: "100", value: String(filters[key]), "aria-label": t(label) }) as HTMLInputElement;
      i.addEventListener("input", () => { filters = { ...filters, [key]: +i.value }; previewFilters(); }); sliders[key] = i; l.append(i); return l;
    }
    function buildOpts() {
      opts.replaceChildren(); const row = (...n: (Node | string)[]) => opts.append(...n);
      if (tool === "crop") row(h("label", "ue-ie-field", t("Shape")), ratioSel, applyBtn, h("span", "ue-ie-hint", t("Drag on the image to choose the area to keep")));
      else if (tool === "draw" || tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow") row(h("label", "ue-ie-field", t("Colour")), color, h("label", "ue-ie-field", t("Size")), size);
      else if (tool === "text") row(h("label", "ue-ie-field", t("Colour")), color, textIn, h("label", "ue-ie-field", t("Size")), textSize);
      else {
        filters = { ...NO_FILTERS }; for (const [n, f] of Object.entries(FILTER_PRESETS)) row(btn(t(n), t(n), () => { filters = { ...f }; for (const k of ["brightness", "contrast", "saturation"] as const) sliders[k].value = String(filters[k]); previewFilters(); }));
        row(slider("brightness", "Brightness"), slider("contrast", "Contrast"), slider("saturation", "Saturation"),
          btn(t("Apply filter"), t("Apply filter"), () => { if (isIdentity(filters)) return; const c = filterCanvas(cur, filters); filters = { ...NO_FILTERS }; setTool("filter"); push(c); }, "ue-primary"));
      }
    }

    // ---- footer ----
    const close = (result: File | null) => { document.removeEventListener("keydown", onKey, true); back.remove(); prevFocus?.focus?.(); resolve(result); };
    const save = btn(t("Save image"), t("Save image"), async () => {
      try {
        let out = cur; if (tool === "filter" && !isIdentity(filters)) out = filterCanvas(cur, filters);
        if (tool === "crop" && crop) { const c = cropCanvas(cur, crop); if (c) out = c; }
        if (out === orig && !undo.length) return close(null); // nothing changed
        const o = outputType(blob.type); const b = await canvasToBlob(out, o.type);
        close(new File([b], name.replace(/\.[^.]+$/, "") + "." + o.ext, { type: o.type }));
      } catch (e) { status.textContent = e instanceof Error ? e.message : String(e); }
    }, "ue-primary");
    foot.append(btn(t("Cancel"), t("Cancel"), () => close(null)), save);
    // document-level (capture) so Escape/undo still work in browsers that do not focus a button when it is clicked (Safari)
    const onKey = (e: KeyboardEvent) => {
      if (!back.isConnected) return;
      if (e.key === "Escape") { e.stopPropagation(); close(null); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement && e.target.type === "text")) { e.preventDefault(); doUndo(); }
      else if (e.key === "Enter" && tool === "crop" && crop && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); applyBtn.click(); }
      else if (e.key === "Tab") { const f = [...dlg.querySelectorAll<HTMLElement>("button:not([disabled]):not([hidden]),input,select")]; const i = f.indexOf(document.activeElement as HTMLElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } else if (i < 0) { e.preventDefault(); f[0].focus(); } }
    };
    document.addEventListener("keydown", onKey, true);
    back.addEventListener("mousedown", (e) => { if (e.target === back) close(null); });
    refreshUndo(); setTool("crop"); toolBtns.get("crop")!.focus();
  });
}
