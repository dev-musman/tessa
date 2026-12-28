import { ReportBuilder, ConversionError, LIMITS, type ConversionReport } from "../common";
import { readCfb } from "./cfb";
import { BUILTIN_FORMATS, formatWithExcel, isDateFormat, general } from "./numfmt";

/**
 * Legacy Excel (.xls, BIFF8 and best-effort BIFF5) import. Reads values, shared strings (with per-run bold/italic/colour), merged cells,
 * column widths, row heights, hidden rows/columns/sheets, fonts, fills, borders, alignment and number formats, and renders an HTML table per sheet.
 * Formula cells keep their last calculated value only (no formula text is invented). Charts, images, comments, hyperlinks and macros are reported, not imported.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const PALETTE = [0x000000, 0xffffff, 0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff, 0x00ffff, 0x800000, 0x008000, 0x000080, 0x808000, 0x800080, 0x008080, 0xc0c0c0, 0x808080,
  0x9999ff, 0x993366, 0xffffcc, 0xccffff, 0x660066, 0xff8080, 0x0066cc, 0xccccff, 0x000080, 0xff00ff, 0xffff00, 0x00ffff, 0x800080, 0x800000, 0x008080, 0x0000ff,
  0x00ccff, 0xccffff, 0xccffcc, 0xffff99, 0x99ccff, 0xff99cc, 0xcc99ff, 0xffcc99, 0x3366ff, 0x33cccc, 0x99cc00, 0xffcc00, 0xff9900, 0xff6600, 0x666699, 0x969696,
  0x003366, 0x339966, 0x003300, 0x333300, 0x993300, 0x993366, 0x333399, 0x333333];

type Font = { size: number; bold: boolean; italic: boolean; strike: boolean; underline: boolean; color: number; name: string; sup: number };
type Xf = { font: number; fmt: number; h: number; v: number; wrap: boolean; borders: [number, number][]; fill: number; fillColor: number; style: boolean };
type Rec = { id: number; data: Uint8Array; segs: Uint8Array[] };
type Run = { from: number; font: number };
type Cell = { text: string; raw: number | null; xf: number; formula: boolean; runs?: Run[]; err?: boolean; isText?: boolean };

/** Read BIFF records; CONTINUE (0x3C) payloads are folded into the preceding record's `segs` so strings can be re-assembled. */
function* records(b: Uint8Array, from: number): Generator<Rec & { pos: number }> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let p = from;
  while (p + 4 <= b.length) {
    const id = dv.getUint16(p, true), len = dv.getUint16(p + 2, true); const pos = p; p += 4;
    if (p + len > b.length) return;
    const segs = [b.subarray(p, p + len)]; p += len;
    while (id !== 0x3c && p + 4 <= b.length && dv.getUint16(p, true) === 0x3c) { const l2 = dv.getUint16(p + 2, true); if (p + 4 + l2 > b.length) break; segs.push(b.subarray(p + 4, p + 4 + l2)); p += 4 + l2; }
    const data = segs.length === 1 ? segs[0] : concat(segs);
    yield { id, data, segs, pos };
  }
}
const concat = (a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

/** Cursor over record segments for strings that may continue across CONTINUE records (the continuation starts with a fresh "high byte" flag). */
class SegReader {
  si = 0; p = 0;
  constructor(private segs: Uint8Array[], private latin1: (b: Uint8Array) => string) {}
  private cur() { return this.segs[this.si]; }
  private advance() { this.si++; this.p = 0; }
  eof() { while (this.si < this.segs.length && this.p >= this.segs[this.si].length) this.advance(); return this.si >= this.segs.length; }
  u8() { if (this.eof()) throw new Error("eof"); return this.cur()[this.p++]; }
  u16() { const a = this.u8(); return a | (this.u8() << 8); }
  u32() { const a = this.u16(); return (a | (this.u16() << 16)) >>> 0; }
  skip(n: number) { while (n > 0) { if (this.eof()) throw new Error("eof"); const k = Math.min(n, this.cur().length - this.p); this.p += k; n -= k; } }
  chars(n: number, hi: boolean): string {
    let out = "";
    while (n > 0) {
      if (this.p >= this.cur().length) { this.advance(); if (this.si >= this.segs.length) throw new Error("eof"); hi = (this.u8() & 1) === 1; continue; }
      const seg = this.cur(); const per = hi ? 2 : 1; const avail = Math.floor((seg.length - this.p) / per); const k = Math.min(n, avail); if (k <= 0) { this.advance(); if (this.si >= this.segs.length) throw new Error("eof"); hi = (this.u8() & 1) === 1; continue; }
      if (hi) for (let i = 0; i < k; i++) out += String.fromCharCode(seg[this.p + i * 2] | (seg[this.p + i * 2 + 1] << 8));
      else out += this.latin1(seg.subarray(this.p, this.p + k));
      this.p += k * per; n -= k;
    }
    return out;
  }
}

const latin1 = (b: Uint8Array) => { try { return new TextDecoder("windows-1252").decode(b); } catch { let s = ""; for (const x of b) s += String.fromCharCode(x); return s; } };

function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = (rk | 0) >> 2;
  else { const dv = new DataView(new ArrayBuffer(8)); dv.setUint32(4, (rk & 0xfffffffc) >>> 0, true); v = dv.getFloat64(0, true); }
  return rk & 1 ? v / 100 : v;
}

export type XlsImportOptions = { maxCells?: number };

/** Never throws anything but ConversionError: a damaged or hostile file must not surface as a RangeError/TypeError. */
export function xlsToHtml(input: ArrayBuffer | Uint8Array, opts: XlsImportOptions = {}): { html: string; report: ConversionReport } {
  try { return xlsToHtmlImpl(input, opts); } catch (e) { if (e instanceof ConversionError) throw e; throw new ConversionError("INVALID_FILE", "The Excel workbook is damaged or uses features this importer cannot read", e); }
}
function xlsToHtmlImpl(input: ArrayBuffer | Uint8Array, opts: XlsImportOptions): { html: string; report: ConversionReport } {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "File is larger than 50 MB");
  const rb = new ReportBuilder("xls", "import");
  const cfb = readCfb(bytes);
  const wbName = cfb.has("Workbook") ? "Workbook" : cfb.has("Book") ? "Book" : null;
  if (!wbName) throw new ConversionError("INVALID_FILE", "This OLE file does not contain an Excel workbook");
  const wb = cfb.read(wbName)!;
  const wdv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
  if (wb.length < 8 || wdv.getUint16(0, true) !== 0x809) throw new ConversionError("INVALID_FILE", "The workbook stream is not a BIFF workbook");
  const biff8 = wdv.getUint16(4, true) >= 0x600;
  if (!biff8) rb.add("biff5", "This is an Excel 5/95 file: values and number formats are imported, but fills, borders and rich text are not", "info");

  const fonts: Font[] = [], xfs: Xf[] = [], formats = new Map<number, string>(); const sst: { text: string; runs?: Run[] }[] = [];
  const sheets: { name: string; offset: number; state: number; type: number }[] = [];
  const palette = [...PALETTE]; let date1904 = false; let codepage = 1252;
  const str8 = (d: Uint8Array, p: number): [string, number] => { // XLUnicodeString with u8 length (BIFF8 sheet names)
    const cch = d[p], hi = d[p + 1] & 1; return hi ? [Array.from({ length: cch }, (_, i) => String.fromCharCode(d[p + 2 + i * 2] | (d[p + 3 + i * 2] << 8))).join(""), p + 2 + cch * 2] : [latin1(d.subarray(p + 2, p + 2 + cch)), p + 2 + cch];
  };
  const str16 = (d: Uint8Array, p: number): [string, number] => { const cch = d[p] | (d[p + 1] << 8), hi = d[p + 2] & 1; const s0 = p + 3; return hi ? [Array.from({ length: cch }, (_, i) => String.fromCharCode(d[s0 + i * 2] | (d[s0 + i * 2 + 1] << 8))).join(""), s0 + cch * 2] : [latin1(d.subarray(s0, s0 + cch)), s0 + cch]; };

  // ---- workbook globals -------------------------------------------------------------------------------------------
  let depth = 0;
  for (const r of records(wb, 0)) {
    const d = r.data, dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (r.id === 0x809) { depth++; continue; }
    if (r.id === 0x0a) { if (--depth <= 0) break; continue; }
    if (depth !== 1) continue;
    switch (r.id) {
      case 0x2f: throw new ConversionError("INVALID_FILE", "The workbook is password-protected (encrypted); remove the password in Excel and try again");
      case 0x42: codepage = dv.getUint16(0, true); break;
      case 0x22: date1904 = dv.getUint16(0, true) === 1; break;
      case 0x85: { const off = dv.getUint32(0, true), state = d[4] & 3, type = d[5]; const name = biff8 ? str8(d, 6)[0] : latin1(d.subarray(7, 7 + d[6])); sheets.push({ name, offset: off, state, type }); break; }
      case 0x31: { // FONT
        const i16 = (o: number) => dv.getUint16(o, true); const f = i16(2);
        let name = ""; try { name = biff8 ? str8(d, 14)[0] : latin1(d.subarray(15, 15 + d[14])); } catch { /* keep empty */ }
        fonts.push({ size: i16(0) / 20, italic: !!(f & 2), strike: !!(f & 8), color: i16(4), bold: i16(6) >= 600, sup: i16(8), underline: d[10] !== 0, name });
        if (fonts.length === 4) fonts.push({ size: 10, bold: false, italic: false, strike: false, underline: false, color: 0x7fff, name: "", sup: 0 }); // index 4 is never used: keep indexes aligned
        break;
      }
      case 0x41e: { // FORMAT
        const id = dv.getUint16(0, true); try { formats.set(id, biff8 ? str16(d, 2)[0] : latin1(d.subarray(3, 3 + d[2]))); } catch { /* ignore */ } break;
      }
      case 0xe0: { // XF
        if (biff8) {
          const w6 = d[6], bw = dv.getUint16(10, true), cw = dv.getUint16(12, true), dw = dv.getUint32(14, true), fw = dv.getUint16(18, true);
          xfs.push({ font: dv.getUint16(0, true), fmt: dv.getUint16(2, true), style: !!(dv.getUint16(4, true) & 4), h: w6 & 7, wrap: !!(w6 & 8), v: (w6 >> 4) & 7,
            borders: [[bw & 15, cw & 127], [(bw >> 4) & 15, (cw >> 7) & 127], [(bw >> 8) & 15, dw & 127], [(bw >> 12) & 15, (dw >> 7) & 127]], fill: (dw >>> 26) & 63, fillColor: fw & 127 });
        } else {
          const al = d[6]; xfs.push({ font: dv.getUint16(0, true), fmt: dv.getUint16(2, true), style: !!(dv.getUint16(4, true) & 4), h: al & 7, wrap: !!(al & 8), v: 2, borders: [[0, 0], [0, 0], [0, 0], [0, 0]], fill: 0, fillColor: 0 });
        }
        break;
      }
      case 0x92: { const n = dv.getUint16(0, true); for (let i = 0; i < n && 2 + i * 4 + 3 <= d.length && 8 + i < 64; i++) palette[8 + i] = (d[2 + i * 4] << 16) | (d[3 + i * 4] << 8) | d[4 + i * 4]; break; }
      case 0xfc: { // SST
        if (!biff8) break;
        const rd = new SegReader(r.segs, latin1); rd.skip(8); const unique = dv.getUint32(4, true);
        try {
          for (let i = 0; i < unique && i < LIMITS.maxCells; i++) {
            const cch = rd.u16(), flags = rd.u8(); const hi = !!(flags & 1), ext = !!(flags & 4), rich = !!(flags & 8);
            const cRun = rich ? rd.u16() : 0, cbExt = ext ? rd.u32() : 0;
            const text = rd.chars(cch, hi); let runs: Run[] | undefined;
            if (cRun) { runs = []; for (let k = 0; k < cRun; k++) runs.push({ from: rd.u16(), font: rd.u16() }); }
            if (cbExt) rd.skip(cbExt);
            sst.push({ text, runs });
          }
        } catch { rb.add("sst-truncated", "The shared string table was damaged; some cell text may be missing"); }
        break;
      }
    }
  }
  void codepage;
  if (!fonts.length) fonts.push({ size: 10, bold: false, italic: false, strike: false, underline: false, color: 0x7fff, name: "Arial", sup: 0 });
  const base = fonts[0];

  const colorOf = (icv: number): string | null => {
    if (icv === 0x7fff || icv === 64 || icv === 65 || icv === 0x7ff0) return null; const c = palette[icv]; if (c === undefined) return null;
    return "#" + c.toString(16).padStart(6, "0");
  };
  const fmtOf = (xf: Xf | undefined) => { if (!xf) return "General"; return formats.get(xf.fmt) ?? BUILTIN_FORMATS[xf.fmt] ?? "General"; };

  const maxCells = opts.maxCells ?? LIMITS.maxCells; let budget = maxCells;
  const tables: { name: string; html: string }[] = []; let imported = 0;
  for (const s of sheets) {
    if (s.type !== 0) { rb.add("non-worksheet", `Chart, macro or module sheet "${s.name}" was not imported`, "info"); continue; }
    if (s.state !== 0) { rb.add("hidden-sheet", `Hidden sheet "${s.name}" was not imported`, "info"); continue; }
    if (imported >= LIMITS.maxSheets) { rb.add("sheets-truncated", `Only the first ${LIMITS.maxSheets} sheets were imported`); break; }
    const cells = new Map<number, Map<number, Cell>>(); const merges: { r1: number; r2: number; c1: number; c2: number }[] = [];
    const colW = new Map<number, number>(), hiddenCols = new Set<number>(), rowH = new Map<number, number>(), hiddenRows = new Set<number>();
    let lastFormula: Cell | null = null; let d2 = 0; let anyDraw = false, anyChart = false, anyLink = false, anyNote = false, anyCond = false;
    const put = (r: number, c: number, cell: Cell) => { let row = cells.get(r); if (!row) cells.set(r, (row = new Map())); if (--budget < 0) throw new ConversionError("LIMIT_EXCEEDED", `Workbook has more than ${maxCells} cells`); row.set(c, cell); };
    const numCell = (r: number, c: number, xf: number, v: number) => put(r, c, { text: "", raw: v, xf, formula: false });
    for (const r of records(wb, s.offset)) {
      const d = r.data, dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (r.id === 0x809) { d2++; continue; }
      if (r.id === 0x0a) { if (--d2 <= 0) break; continue; }
      if (d2 !== 1) continue;
      switch (r.id) {
        case 0xfd: { const i = dv.getUint32(6, true); const e = sst[i]; put(dv.getUint16(0, true), dv.getUint16(2, true), { text: e?.text ?? "", raw: null, xf: dv.getUint16(4, true), formula: false, runs: e?.runs, isText: true }); break; }
        case 0x204: { try { const [t] = biff8 ? str16(d, 6) : [latin1(d.subarray(8, 8 + dv.getUint16(6, true)))]; put(dv.getUint16(0, true), dv.getUint16(2, true), { text: t, raw: null, xf: dv.getUint16(4, true), formula: false, isText: true }); } catch { /* skip */ } break; }
        case 0xd6: { try { const [t] = str16(d, 6); put(dv.getUint16(0, true), dv.getUint16(2, true), { text: t, raw: null, xf: dv.getUint16(4, true), formula: false, isText: true }); } catch { /* skip */ } break; }
        case 0x203: numCell(dv.getUint16(0, true), dv.getUint16(2, true), dv.getUint16(4, true), dv.getFloat64(6, true)); break;
        case 0x27e: numCell(dv.getUint16(0, true), dv.getUint16(2, true), dv.getUint16(4, true), rkValue(dv.getUint32(6, true))); break;
        case 0xbd: { const row = dv.getUint16(0, true), c1 = dv.getUint16(2, true); const n = Math.floor((d.length - 6) / 6); for (let k = 0; k < n; k++) numCell(row, c1 + k, dv.getUint16(4 + k * 6, true), rkValue(dv.getUint32(6 + k * 6, true))); break; }
        case 0x201: put(dv.getUint16(0, true), dv.getUint16(2, true), { text: "", raw: null, xf: dv.getUint16(4, true), formula: false }); break;
        case 0xbe: { const row = dv.getUint16(0, true), c1 = dv.getUint16(2, true); const n = Math.floor((d.length - 6) / 2); for (let k = 0; k < n; k++) put(row, c1 + k, { text: "", raw: null, xf: dv.getUint16(4 + k * 2, true), formula: false }); break; }
        case 0x205: { const v = d[6], isErr = d[7]; const ERR: Record<number, string> = { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A" }; put(dv.getUint16(0, true), dv.getUint16(2, true), { text: isErr ? (ERR[v] ?? "#ERR") : v ? "TRUE" : "FALSE", raw: null, xf: dv.getUint16(4, true), formula: false, err: !!isErr, isText: true }); break; }
        case 0x06: { // FORMULA: keep the cached result only
          const row = dv.getUint16(0, true), col = dv.getUint16(2, true), xf = dv.getUint16(4, true); rb.count("formulas");
          let cell: Cell;
          if (d[12] === 0xff && d[13] === 0xff) { const t = d[6]; cell = t === 1 ? { text: d[8] ? "TRUE" : "FALSE", raw: null, xf, formula: true, isText: true } : t === 2 ? { text: "#ERR", raw: null, xf, formula: true, isText: true, err: true } : { text: "", raw: null, xf, formula: true, isText: t === 0 }; }
          else cell = { text: "", raw: dv.getFloat64(6, true), xf, formula: true };
          put(row, col, cell); lastFormula = d[12] === 0xff && d[13] === 0xff && d[6] === 0 ? cell : null; break;
        }
        case 0x207: if (lastFormula) { try { lastFormula.text = biff8 ? str16(d, 0)[0] : latin1(d.subarray(2, 2 + dv.getUint16(0, true))); } catch { /* ignore */ } lastFormula = null; } break;
        case 0xe5: { const n = dv.getUint16(0, true); for (let k = 0; k < n && 2 + k * 8 + 8 <= d.length; k++) merges.push({ r1: dv.getUint16(2 + k * 8, true), r2: dv.getUint16(4 + k * 8, true), c1: dv.getUint16(6 + k * 8, true), c2: dv.getUint16(8 + k * 8, true) }); break; }
        case 0x7d: { const c1 = dv.getUint16(0, true), c2 = Math.min(dv.getUint16(2, true), 255), w = dv.getUint16(4, true), fl = dv.getUint16(8, true); for (let c = c1; c <= c2; c++) { colW.set(c, w); if (fl & 1) hiddenCols.add(c); } break; }
        case 0x208: { const row = dv.getUint16(0, true), h = dv.getUint16(6, true), fl = dv.getUint16(12, true); if (fl & 0x20) hiddenRows.add(row); else if (fl & 0x40 && !(h & 0x8000)) rowH.set(row, h & 0x7fff); break; }
        case 0x5d: case 0xec: case 0x1b6: anyDraw = true; break; // OBJ / MSODRAWING / TXO
        case 0x1b8: anyLink = true; break;
        case 0x1c: anyNote = true; break;
        case 0x1b0: anyCond = true; break;
        case 0x1033: break;
        case 0x89: break;
      }
      if (r.id === 0x1033 || r.id === 0x1065) anyChart = true;
    }
    imported++; rb.count("sheets");
    if (anyDraw) rb.add("drawings", `Images, shapes or text boxes on sheet "${s.name}" were not imported`);
    if (anyChart) rb.add("charts", `Charts on sheet "${s.name}" were not imported`);
    if (anyLink) rb.add("hyperlinks", `Hyperlinks on sheet "${s.name}" were not imported (the cell text is kept)`, "info");
    if (anyNote) rb.add("comments", `Cell comments on sheet "${s.name}" were not imported`);
    if (anyCond) rb.add("conditional-formatting", "Conditional formatting rules were not applied");
    if (!cells.size) continue;

    // ---- render ----
    const rowsIdx = [...cells.keys()].sort((a, b) => a - b); const maxR = rowsIdx[rowsIdx.length - 1];
    let maxC = 0; for (const row of cells.values()) for (const c of row.keys()) if (c > maxC) maxC = c;
    // a huge, mostly empty used range (e.g. one stray cell at row 65536) would produce thousands of empty rows: render only the rows that have cells
    const sparse = (maxR + 1) * (maxC + 1) > maxCells;
    if (sparse) { if (rowsIdx.length * (maxC + 1) > maxCells) throw new ConversionError("LIMIT_EXCEEDED", `Sheet "${s.name}" is too large to import`); merges.length = 0; rb.add("sparse-sheet", `Sheet "${s.name}" is mostly empty: empty rows were skipped and merged cells were not applied`); }
    for (const m of merges) { if (m.r2 > maxR) m.r2 = maxR; if (m.c2 > maxC) m.c2 = maxC; }
    const spans = new Map<string, { rs: number; cs: number }>(), covered = new Set<string>();
    for (const m of merges) { if (m.r1 > m.r2 || m.c1 > m.c2) continue; spans.set(`${m.r1},${m.c1}`, { rs: m.r2 - m.r1 + 1, cs: m.c2 - m.c1 + 1 }); for (let r = m.r1; r <= m.r2; r++) for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) covered.add(`${r},${c}`); }
    let html = `<table style="border-collapse:collapse"><tbody>`;
    for (let r = 0; r <= maxR; r++) {
      if (sparse && !cells.has(r)) continue;
      if (hiddenRows.has(r)) { rb.add("hidden-rows", "Hidden rows were not imported", "info"); continue; }
      html += `<tr${rowH.has(r) ? ` style="height:${Math.round(rowH.get(r)! / 15)}px"` : ""}>`;
      const row = cells.get(r);
      for (let c = 0; c <= maxC; c++) {
        if (covered.has(`${r},${c}`)) continue;
        if (hiddenCols.has(c)) { rb.add("hidden-columns", "Hidden columns were not imported", "info"); continue; }
        const cell = row?.get(c); const sp = spans.get(`${r},${c}`);
        const xf = cell ? xfs[cell.xf] : undefined; const st: string[] = [];
        if (xf) {
          if (xf.fill === 1) { const fc = colorOf(xf.fillColor); if (fc) st.push(`background-color:${fc}`); } else if (xf.fill > 1) rb.add("fill-pattern", "Patterned cell fills are shown as plain cells (only solid fills are imported)", "info");
          const align = ({ 1: "left", 2: "center", 3: "right", 5: "justify", 6: "center" } as Record<number, string>)[xf.h];
          if (align) st.push(`text-align:${align}`); else if (cell && cell.raw != null && !isDate(cell)) st.push("text-align:right");
          st.push(`vertical-align:${xf.v === 0 ? "top" : xf.v === 1 ? "middle" : "bottom"}`);
          (["top", "right", "bottom", "left"] as const).forEach((side) => {
            const [stl, col] = xf.borders[{ left: 0, right: 1, top: 2, bottom: 3 }[side]]; if (!stl) return;
            const w = stl === 5 || stl === 6 ? 3 : stl === 2 || stl === 8 || stl === 10 || stl === 12 ? 2 : 1;
            const ds = stl === 6 ? "double" : [3, 8, 9, 10, 11, 12, 13].includes(stl) ? "dashed" : stl === 4 || stl === 7 ? "dotted" : "solid";
            st.push(`border-${side}:${w}px ${ds} ${colorOf(col) ?? "#000000"}`);
          });
        }
        if (r === 0 || (r === rowsIdx[0] && !cells.get(0))) { const w = colW.get(c); if (w) st.push(`width:${Math.round(w / 256 * 7)}px`); }
        // text
        let text = cell?.text ?? ""; let numFmtUsed = false;
        if (cell && cell.raw != null) {
          const fmt = fmtOf(xf);
          const f = formatWithExcel(cell.raw, fmt, date1904); numFmtUsed = true;
          if (f == null) { text = general(cell.raw); if (fmt && !/^general$/i.test(fmt) && !/^@$/.test(fmt)) rb.add("number-format", "Some number formats (fractions, conditions) could not be reproduced; the plain number is shown", "info"); }
          else text = f;
        }
        void numFmtUsed;
        const fnt = xf ? (fonts[xf.font] ?? base) : base;
        const style = (f: Font) => {
          let inner: string; const fs: string[] = [];
          const col = colorOf(f.color); if (col && col !== "#000000") fs.push(`color:${col}`);
          if (f.size && f.size !== base.size) fs.push(`font-size:${+(f.size * 4 / 3).toFixed(2)}px`);
          if (f.name && f.name !== base.name) fs.push(`font-family:'${f.name.replace(/['"]/g, "")}'`);
          return { fs, wrap: (t: string) => { inner = t; if (fs.length) inner = `<span style="${fs.join(";")}">${inner}</span>`; if (f.strike) inner = `<s>${inner}</s>`; if (f.underline) inner = `<u>${inner}</u>`; if (f.italic) inner = `<em>${inner}</em>`; if (f.bold) inner = `<strong>${inner}</strong>`; return inner; } };
        };
        let inner = "";
        if (cell?.runs && cell.runs.length && text) {
          const bounds = cell.runs.map((x) => x.from); const segs: [number, number, number][] = [];
          if (bounds[0] > 0) segs.push([0, bounds[0], xf?.font ?? 0]);
          cell.runs.forEach((x, i) => segs.push([x.from, i + 1 < cell.runs!.length ? cell.runs![i + 1].from : text.length, x.font]));
          inner = segs.filter(([a, b]) => b > a).map(([a, b, fi]) => style(fonts[fi] ?? fnt).wrap(esc(text.slice(a, b)).replace(/\n/g, "<br>"))).join("");
        } else inner = text ? style(fnt).wrap(esc(text).replace(/\n/g, "<br>")) : "";
        const rawAttr = cell && cell.raw != null ? ` data-ue-value="${cell.raw}"` : "";
        const attrs = [sp && sp.cs > 1 ? `colspan="${sp.cs}"` : "", sp && sp.rs > 1 ? `rowspan="${sp.rs}"` : "", st.length ? `style="${st.join(";")}"` : ""].filter(Boolean).join(" ");
        html += `<td${attrs ? " " + attrs : ""}${rawAttr}><p>${inner}</p></td>`; rb.count("cells");
      }
      html += "</tr>";
    }
    html += "</tbody></table>"; tables.push({ name: s.name, html });
  }
  const html = tables.map((t) => (tables.length > 1 ? `<h2>${esc(t.name)}</h2>` : "") + t.html).join("");
  function isDate(c: Cell) { return c.raw != null && isDateFormat(fmtOf(xfs[c.xf])); }
  if (rb.stats.formulas) rb.add("formulas-values", "Formulas were not imported as formulas: each cell shows the last value Excel calculated", "info");
  rb.add("sheet-features", "Frozen panes, filters, data validation, defined names, styles/themes and macros are not imported", "info");
  return { html: html || "<p></p>", report: rb.build() };
}
