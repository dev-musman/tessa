// exceljs is large: loaded on first use so it is not part of the initial bundle
const loadExcel = async () => (await import("exceljs")).default;
import { TableMap } from "prosemirror-tables";
import type { Node as PMNode } from "prosemirror-model";
import { ReportBuilder, ConversionError, LIMITS, SAFE_LINK, hex6, px, parseBorder, esc, dataUrlToBytes, bytesToDataUrl, imageSize, type ConversionReport } from "./common";
import { resolveCell, resolveColor, themePalette } from "./cells";
import { formatWithExcel } from "./legacy/numfmt";
export { inferNumFmt } from "./cells";

export type XlsxExportResult = { data: ArrayBuffer; report: ConversionReport };

const sheetName = (raw: string, used: Set<string>) => {
  const base = raw.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "").slice(0, 31) || "Sheet";
  let n = base, i = 2;
  while (used.has(n.toLowerCase())) { const s = ` (${i++})`; n = base.slice(0, 31 - s.length) + s; }
  used.add(n.toLowerCase());
  return n;
};
const argb = (hex: string) => "FF" + hex;
/** Plain text of a table cell: one line per block, hard breaks kept, mentions as "@Name". */
export const cellText = (n: PMNode) => { const parts: string[] = []; n.forEach((b) => parts.push(b.textBetween(0, b.content.size, "\n", (l) => (l.type.name === "hard_break" ? "\n" : l.type.name === "mention" ? (l.attrs.trigger ?? "@") + l.attrs.label : "")))); return parts.join("\n"); };
const THIN = (w: number) => (w <= 1.5 ? "thin" : w <= 2.5 ? "medium" : "thick");

export async function exportXlsx(doc: PMNode, opts: { creator?: string } = {}): Promise<XlsxExportResult> {
  const rb = new ReportBuilder("xlsx", "export");
  const ExcelJS = await loadExcel(); const wb = new ExcelJS.Workbook();
  wb.creator = opts.creator ?? "Tessa";
  const used = new Set<string>();
  let lastHeading = "", tableNo = 0, other = false;
  const visit = (n: PMNode) => {
    n.forEach((c) => {
      if (c.type.name === "heading") { lastHeading = c.textContent; }
      else if (c.type.name === "table") { tableNo++; addSheet(c); lastHeading = ""; }
      else if (c.type.name === "blockquote" || c.type.name === "list_item" || c.type.name === "bullet_list" || c.type.name === "ordered_list") visit(c);
      else if (c.content.size || c.isAtom) other = true;
    });
  };
  const addSheet = (t: PMNode) => {
    const ws = wb.addWorksheet(sheetName(lastHeading || `Table ${tableNo}`, used));
    const tm = TableMap.get(t);
    if (tm.width * tm.height > LIMITS.maxCells) throw new ConversionError("LIMIT_EXCEEDED", "Table is too large to export");
    const seen = new Set<number>();
    const widths: number[] = [];
    for (let r = 0; r < tm.height; r++) {
      const trow = t.child(r);
      if (trow.attrs.height && px(trow.attrs.height)) ws.getRow(r + 1).height = Math.round(px(trow.attrs.height)! * 0.75);
      for (let c = 0; c < tm.width; c++) {
        const pos = tm.map[r * tm.width + c];
        if (seen.has(pos)) continue; seen.add(pos);
        const cell = t.nodeAt(pos)!;
        const rs = cell.attrs.rowspan ?? 1, cs = cell.attrs.colspan ?? 1;
        const xc = ws.getCell(r + 1, c + 1);
        if (rs > 1 || cs > 1) { ws.mergeCells(r + 1, c + 1, r + rs, c + cs); rb.count("merges"); }
        const text = cellText(cell);
        const runs: { text: string; font: any; href: string | null }[] = [];
        let imgs = 0;
        cell.descendants((x) => {
          if (x.isText) runs.push({ text: x.text!, font: fontOf(x.marks), href: x.marks.find((m) => m.type.name === "link")?.attrs.href ?? null });
          else if (x.type.name === "hard_break") runs.push({ text: "\n", font: {}, href: null });
          else if (x.type.name === "mention") runs.push({ text: (x.attrs.trigger ?? "@") + x.attrs.label, font: fontOf(x.marks), href: null });
          else if (x.type.name === "image") {
            const d = dataUrlToBytes(String(x.attrs.src)); const ext = d?.mime.split("/")[1];
            if (!d || !ext || !["png", "jpeg", "gif"].includes(ext)) { rb.add("images", "Images that are not embedded PNG, JPEG or GIF data were not exported"); return true; }
            const size = imageSize(d.bytes); const w = px(x.attrs.width) ?? size?.width ?? 100; const h = px(x.attrs.height) ?? (size ? (w * size.height) / size.width : 100);
            ws.addImage(wb.addImage({ base64: String(x.attrs.src), extension: ext as "png" | "jpeg" | "gif" }), { tl: { col: c, row: r + imgs * 0.1 }, ext: { width: Math.round(w), height: Math.round(h) } });
            if (rs === 1) ws.getRow(r + 1).height = Math.min(409, Math.max(ws.getRow(r + 1).height ?? 0, Math.round(h * 0.75) + 4));
            imgs++; rb.count("images");
          }
          return true;
        });
        // value: the stored precise number while the text still shows it, otherwise whatever is typed in the cell now
        const res = resolveCell(text, cell.attrs.rawValue);
        const formula = cell.attrs.formula ? String(cell.attrs.formula).replace(/^=/, "") : "";
        const links = new Set(runs.map((x) => x.href).filter((h): h is string => !!h && SAFE_LINK.test(h)));
        const fonts = new Set(runs.map((x) => JSON.stringify(x.font)));
        if (formula && !res.edited) { xc.value = { formula, result: res.value ?? "" } as any; if (res.numFmt) xc.numFmt = res.numFmt; rb.count("formulas"); }
        else {
          if (formula) rb.add("formula-overwritten", "A cell with a formula was edited; the typed value was exported instead of the formula", "info");
          if (links.size) {
            xc.value = { text, hyperlink: [...links][0] };
            if (links.size > 1) rb.add("multiple-links", "Excel allows one link per cell; only the first was kept");
          } else if (typeof res.value === "string" && fonts.size > 1 && cell.childCount === 1) xc.value = { richText: runs.map((x) => ({ text: x.text, font: x.font })) } as any;
          else { xc.value = res.value; if (res.numFmt) xc.numFmt = res.numFmt; }
        }
        const font = { ...(cell.type.name === "table_header" ? { bold: true } : {}), ...(runs[0]?.font ?? {}), ...(links.size && !runs[0]?.font.color ? { color: { argb: "FF0563C1" }, underline: true } : {}) };
        if (Object.keys(font).length) xc.font = font;
        const bg = hex6(cell.attrs.background) ?? hex6(trow.attrs.background);
        if (bg) xc.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(bg) } };
        const h = cell.attrs.hAlign, v = cell.attrs.vAlign;
        xc.alignment = { wrapText: true, horizontal: h || undefined, vertical: v || "top" } as any;
        const border: any = {};
        for (const [k, s] of [["borderTop", "top"], ["borderRight", "right"], ["borderBottom", "bottom"], ["borderLeft", "left"]] as const) {
          const b = parseBorder(cell.attrs[k]); if (b && b !== "none") border[s] = { style: b.style === "dashed" ? "dashed" : b.style === "dotted" ? "dotted" : b.style === "double" ? "double" : THIN(b.width), color: { argb: argb(b.color ?? "000000") } };
        }
        if (Object.keys(border).length) xc.border = border;
        const cw: number[] | null = cell.attrs.colwidth;
        if (cw) for (let i = 0; i < cs; i++) if (cw[i] && !widths[c + i]) widths[c + i] = cw[i];
        if (cell.childCount > 1 || cell.firstChild?.type.name !== "paragraph") rb.add("cell-structure", "Lists and nested tables inside cells were exported as plain text", "info");
      }
    }
    widths.forEach((w, i) => { if (w) ws.getColumn(i + 1).width = Math.max(4, Math.round(w / 7)); });
    rb.count("sheets");
  };
  visit(doc);
  if (!tableNo) { rb.add("no-tables", "The document has no tables; an empty workbook was created. XLSX export applies to tables."); wb.addWorksheet("Sheet1"); }
  if (other) rb.add("non-table-content", "Only tables are exported to XLSX; other content was not included", "info");
  if (rb.stats.formulas) {
    // inputs may have been edited: make Excel recalculate instead of trusting the cached results
    wb.calcProperties.fullCalcOnLoad = true;
    rb.add("formula-references", "Formulas are exported as written; references are not adjusted for rows or columns added, moved or deleted in the editor", "info");
  }
  const data = await wb.xlsx.writeBuffer();
  const ab = data instanceof ArrayBuffer ? data : (data as Uint8Array).buffer.slice((data as Uint8Array).byteOffset, (data as Uint8Array).byteOffset + (data as Uint8Array).byteLength);
  return { data: ab as ArrayBuffer, report: rb.build() };
}

function fontOf(marks: readonly import("prosemirror-model").Mark[]) {
  const f: any = {};
  for (const m of marks) {
    if (m.type.name === "bold") f.bold = true;
    else if (m.type.name === "italic") f.italic = true;
    else if (m.type.name === "underline") f.underline = true;
    else if (m.type.name === "strike") f.strike = true;
    else if (m.type.name === "textStyle") {
      const c = hex6(m.attrs.color); if (c) f.color = { argb: argb(c) };
      if (m.attrs.fontFamily) f.name = String(m.attrs.fontFamily).split(",")[0].replace(/["']/g, "").trim();
      const s = m.attrs.fontSize ? px(m.attrs.fontSize) : null; if (s) f.size = Math.round(s * 0.75 * 2) / 2;
    }
  }
  return f;
}

// ---- import ---------------------------------------------------------------------------------------------------------

const toSerial = (d: Date) => d.getTime() / 86400000 + 25569;

export type XlsxImportOptions = { maxCells?: number };
export async function importXlsxToHtml(input: ArrayBuffer | Uint8Array, opts: XlsxImportOptions = {}): Promise<{ html: string; report: ConversionReport }> {
  const rb = new ReportBuilder("xlsx", "import");
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "File is larger than 50 MB");
  const ExcelJS = await loadExcel(); const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer); }
  catch (e) { throw new ConversionError("INVALID_FILE", "Not a valid .xlsx file", e); }
  const palette = themePalette((wb as any)._themes?.theme1);
  const colour = (c: any): string | null => { const r = resolveColor(c, palette); if (!r && c && c.indexed !== 64) rb.add("indexed-colour", "Some legacy indexed colours were not resolved", "info"); return r; };
  const maxCells = opts.maxCells ?? LIMITS.maxCells;
  let budget = maxCells;
  const sheets = wb.worksheets.slice(0, LIMITS.maxSheets);
  if (wb.worksheets.length > sheets.length) rb.add("sheets-truncated", `Only the first ${LIMITS.maxSheets} sheets were imported`);
  // a formula that points at another sheet only stays meaningful when every sheet comes along
  const crossSheetOk = sheets.length > 1 && sheets.length === wb.worksheets.length && sheets.every((s) => (!s.state || s.state === "visible") && s.rowCount > 0);
  let html = "";
  for (const ws of sheets) {
    if (ws.state && ws.state !== "visible") { rb.add("hidden-sheet", `Hidden sheet "${ws.name}" was not imported`, "info"); continue; }
    const rows = ws.rowCount, cols = ws.columnCount;
    // pictures, by the cell their top-left corner sits in
    const pics = new Map<string, string>(); let loose = "";
    for (const im of ws.getImages()) {
      const media: any = wb.getImage(Number(im.imageId)); const ext = String(media?.extension ?? "").toLowerCase().replace("jpg", "jpeg");
      if (!media?.buffer || !["png", "jpeg", "gif"].includes(ext)) { rb.add("images", "Some embedded pictures use a format browsers cannot show and were not imported"); continue; }
      const b = new Uint8Array(media.buffer), size = (im.range as any).ext ?? imageSize(b); const tl = im.range.tl;
      const tag = `<img src="${bytesToDataUrl(b, "image/" + ext)}" alt=""${size?.width ? ` style="width:${Math.round(size.width)}px;height:${Math.round(size.height)}px"` : ""}>`;
      const r = tl.nativeRow + 1, c = tl.nativeCol + 1; rb.count("images");
      if (r <= rows && c <= cols && !ws.getRow(r).hidden && !ws.getColumn(c).hidden) { const master = ws.getCell(r, c).master; const k = `${master.row},${master.col}`; pics.set(k, (pics.get(k) ?? "") + tag); } else loose += `<p>${tag}</p>`;
    }
    if (!rows || !cols) { html += loose; continue; }
    budget -= rows * cols;
    if (budget < 0) throw new ConversionError("LIMIT_EXCEEDED", `Workbook has more than ${maxCells} cells`);
    const hiddenCols = new Set<number>(); for (let c = 1; c <= cols; c++) if (ws.getColumn(c).hidden) hiddenCols.add(c);
    const hiddenRows = new Set<number>(); for (let r = 1; r <= rows; r++) if (ws.getRow(r).hidden) hiddenRows.add(r);
    if (hiddenRows.size) rb.add("hidden-rows", "Hidden rows were not imported", "info");
    if (hiddenCols.size) rb.add("hidden-columns", "Hidden columns were not imported", "info");
    // merges, counted in visible rows/columns only (a hidden row inside a merge must not stretch it over its neighbours)
    const spans = new Map<string, { rs: number; cs: number }>(); const covered = new Set<string>();
    for (const range of Object.keys((ws as any)._merges ?? {})) {
      const mm = (ws as any)._merges[range].model as { top: number; left: number; bottom: number; right: number };
      let rs = 0, cs = 0, top = 0, left = 0;
      for (let r = mm.top; r <= mm.bottom; r++) if (!hiddenRows.has(r)) { rs++; top ||= r; }
      for (let c = mm.left; c <= mm.right; c++) if (!hiddenCols.has(c)) { cs++; left ||= c; }
      for (let r = mm.top; r <= mm.bottom; r++) for (let c = mm.left; c <= mm.right; c++) if (r !== top || c !== left) covered.add(`${r},${c}`);
      if (rs && cs) spans.set(`${top},${left}`, { rs, cs });
    }
    // dropping hidden rows/columns shifts every reference, so those sheets keep results instead of formulas that would now be wrong
    const keepFormulas = !hiddenRows.size && !hiddenCols.size;
    if (sheets.length > 1) html += `<h2>${esc(ws.name)}</h2>`;
    html += `<table style="border-collapse:collapse"><tbody>`;
    let firstRow = true;
    for (let r = 1; r <= rows; r++) {
      if (hiddenRows.has(r)) continue;
      const row = ws.getRow(r);
      html += `<tr${row.height ? ` style="height:${Math.round(row.height / 0.75)}px"` : ""}>`;
      for (let c = 1; c <= cols; c++) {
        if (hiddenCols.has(c) || covered.has(`${r},${c}`)) continue;
        const cell = row.getCell(c);
        const sp = spans.get(`${r},${c}`);
        const st: string[] = [];
        const fill: any = cell.fill;
        if (fill?.type === "pattern" && fill.pattern === "solid" && fill.fgColor) { const bg = colour(fill.fgColor); if (bg) st.push(`background-color:#${bg}`); }
        else if (fill && fill.pattern !== "none" && fill.pattern !== "gray125") rb.add("pattern-fill", "Pattern and gradient fills were not imported", "info");
        const v: any = cell.value;
        const isFormula = v != null && typeof v === "object" && ("formula" in v || "sharedFormula" in v);
        const val: any = isFormula ? v.result : v;
        const al = cell.alignment;
        if (al?.horizontal && ["left", "right", "center", "justify"].includes(al.horizontal)) st.push(`text-align:${al.horizontal}`);
        else if (al?.horizontal === "centerContinuous") st.push("text-align:center");
        else if (typeof val === "number" || val instanceof Date) st.push("text-align:right");
        if (al?.vertical) st.push(`vertical-align:${(al.vertical as string) === "center" || al.vertical === "middle" ? "middle" : al.vertical === "bottom" ? "bottom" : "top"}`);
        const b: any = cell.border;
        if (b) for (const s of ["top", "right", "bottom", "left"] as const) if (b[s]?.style) { const k = String(b[s].style); const ds = k === "double" ? "double" : /dash/i.test(k) ? "dashed" : k === "dotted" || k === "hair" ? "dotted" : "solid"; const w = k === "thick" || k === "double" ? 3 : /^medium/.test(k) ? 2 : 1; st.push(`border-${s}:${w}px ${ds} #${colour(b[s].color) ?? "000000"}`); }
        if (firstRow && ws.getColumn(c).width && !(sp && sp.cs > 1)) st.push(`width:${Math.round(ws.getColumn(c).width! * 7)}px`);
        // value / text
        const fmt = cell.numFmt ?? "";
        let text = "", raw: string | null = null, formula: string | null = null, href: string | null = null;
        let rich: { text: string; font?: any }[] | null = null;
        if (isFormula) {
          const f = cell.formula; rb.count("formulas");
          if (f && keepFormulas && !/\[\d+\]/.test(f) && (crossSheetOk || !f.includes("!"))) formula = "=" + f;
          else rb.add("formulas-values", "Some formulas depend on hidden or missing rows, columns or sheets; their last calculated values were imported", "info");
        }
        if (val == null) text = "";
        else if (val instanceof Date) {
          const n = toSerial(val); raw = String(n);
          // "mm-dd-yy" is Excel's locale-dependent short date; ISO is unambiguous everywhere
          text = (fmt && fmt !== "General" && fmt !== "mm-dd-yy" ? formatWithExcel(n, fmt) : null) ?? (n % 1 ? val.toISOString().slice(0, 16).replace("T", " ") : val.toISOString().slice(0, 10));
        } else if (typeof val === "number") {
          raw = String(val); const shown = formatWithExcel(val, fmt);
          if (shown == null && fmt !== "@") rb.add("number-format", "Some custom number formats could not be reproduced; the raw number is shown", "info");
          text = shown ?? String(val);
        } else if (typeof val === "boolean") text = val ? "TRUE" : "FALSE";
        else if (typeof val === "object" && "error" in val) text = String(val.error);
        else if (typeof val === "object" && "richText" in val) rich = val.richText;
        else if (typeof val === "object" && "hyperlink" in val) {
          if (val.text && typeof val.text === "object" && "richText" in val.text) rich = val.text.richText; else text = String(val.text ?? val.hyperlink);
          if (SAFE_LINK.test(String(val.hyperlink))) href = String(val.hyperlink); else rb.add("internal-links", "Links to places inside the workbook were imported as plain text", "info");
        } else text = String(val);
        if (isFormula && raw == null) raw = text || null; // lets export notice when a text result was typed over
        let inner = rich ? rich.map((x) => styled(x.text, x.font ?? cell.font, colour)).join("") : styled(text, cell.font, colour, !!href);
        if (href) inner = `<a href="${esc(href)}">${inner}</a>`;
        inner += pics.get(`${r},${c}`) ?? "";
        const attrs = [sp && sp.cs > 1 ? `colspan="${sp.cs}"` : "", sp && sp.rs > 1 ? `rowspan="${sp.rs}"` : "", st.length ? `style="${st.join(";")}"` : "", raw != null ? `data-ue-value="${esc(raw)}"` : "", formula ? `data-ue-formula="${esc(formula)}"` : ""].filter(Boolean).join(" ");
        html += `<td${attrs ? " " + attrs : ""}><p>${inner}</p></td>`;
        rb.count("cells");
      }
      html += "</tr>"; firstRow = false;
    }
    html += "</tbody></table>" + loose;
    rb.count("sheets");
  }
  if (wb.worksheets.some((s) => (s as any).conditionalFormattings?.length)) rb.add("conditional-formatting", "Conditional formatting rules were not applied");
  rb.add("sheet-features", "Charts, comments, frozen panes, filters, data validation, defined names and macros are not imported", "info");
  return { html: html || "<p></p>", report: rb.build() };
}

function styled(text: string, f: any, colour: (c: any) => string | null, link = false): string {
  let inner = esc(text).replace(/\r?\n/g, "<br>");
  if (!f || !text) return inner;
  const fs: string[] = [];
  const c = f.color && !link ? colour(f.color) : null; if (c && c !== "000000") fs.push(`color:#${c}`);
  if (f.size && f.size !== 11) fs.push(`font-size:${+(f.size * 4 / 3).toFixed(2)}px`);
  if (f.name && f.name !== "Calibri" && f.name !== "Aptos Narrow") fs.push(`font-family:'${String(f.name).replace(/[^\p{L}\p{N} _.-]/gu, "")}'`);
  if (fs.length) inner = `<span style="${fs.join(";")}">${inner}</span>`;
  if (f.vertAlign === "superscript") inner = `<sup>${inner}</sup>`; else if (f.vertAlign === "subscript") inner = `<sub>${inner}</sub>`;
  if (f.strike) inner = `<s>${inner}</s>`; if (f.underline && !link) inner = `<u>${inner}</u>`; if (f.italic) inner = `<em>${inner}</em>`; if (f.bold) inner = `<strong>${inner}</strong>`;
  return inner;
}
