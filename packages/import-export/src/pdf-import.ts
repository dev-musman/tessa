import { ReportBuilder, ConversionError, LIMITS, type ConversionReport } from "./common";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MAX_PAGES = 300, MAX_ITEMS = 2_000_000;
const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
let workerSrc: string | null = null, fontUrl: string | null = null, cmapUrl: string | null = null;
/**
 * Browsers need the URL of pdf.js's worker script (in Vite: `import url from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"`). Node needs nothing.
 * Only for the page viewer (`openPdfView`): `standardFontDataUrl` (the pdfjs-dist/standard_fonts/ folder, with a trailing slash) lets pdf.js draw PDFs whose fonts are
 * not embedded (Helvetica, Times…), and `cMapUrl` (pdfjs-dist/cmaps/) is needed for some CJK documents. Text import works without either.
 */
export function configurePdfImport(o: { workerSrc: string; standardFontDataUrl?: string; cMapUrl?: string }) { workerSrc = o.workerSrc; fontUrl = o.standardFontDataUrl ?? null; cmapUrl = o.cMapUrl ?? null; }

async function loadPdfjs(): Promise<any> {
  let pdfjs: any;
  try { pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"); } catch (e) { throw new ConversionError("UNSUPPORTED", "PDF import needs the optional 'pdfjs-dist' package", e); }
  if (workerSrc && pdfjs.GlobalWorkerOptions) pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  return pdfjs;
}
async function openDoc(pdfjs: any, bytes: Uint8Array, display = false) {
  // Drawing pages needs the browser's FontFace loading (the path-based fallback drops glyphs) and system fonts for the non-embedded standard fonts; text extraction needs neither.
  try { return await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: display, ...(fontUrl ? { standardFontDataUrl: fontUrl } : {}), ...(cmapUrl ? { cMapUrl: cmapUrl, cMapPacked: true } : {}), isEvalSupported: false, disableFontFace: !display, verbosity: 0 }).promise; }
  catch (e) { throw new ConversionError("INVALID_FILE", "The file is not a readable PDF" + (/password/i.test(String((e as any)?.name + (e as any)?.message)) ? " (it is password-protected)" : ""), e); }
}

// ---- text model -----------------------------------------------------------------------------------------------------
type Run = { text: string; b: boolean; i: boolean; link?: string };
type Cell = { x0: number; x1: number; runs: Run[] };
type Line = { y: number; size: number; x0: number; x1: number; cells: Cell[]; page: number };
type Item = { str: string; x: number; w: number; y: number; size: number; b: boolean; i: boolean; link?: string };

const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };
const unligate = (s: string) => s.replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c);
const plain = (runs: Run[]) => runs.map((r) => r.text).join("");
const runsHtml = (runs: Run[], strip: { b?: boolean } = {}) => runs.map((r) => {
  const m = r.text.match(/^(\s*)([\s\S]*?)(\s*)$/)!; if (!m[2]) return esc(r.text);
  let h = esc(m[2]);
  if (r.i) h = `<em>${h}</em>`; if (r.b && !strip.b) h = `<strong>${h}</strong>`;
  if (r.link && SAFE_LINK.test(r.link)) h = `<a href="${esc(r.link)}">${h}</a>`;
  return esc(m[1]) + h + esc(m[3]);
}).join("");
const mergeRuns = (runs: Run[]): Run[] => { const out: Run[] = []; for (const r of runs) { const l = out[out.length - 1]; if (l && l.b === r.b && l.i === r.i && l.link === r.link) l.text += r.text; else out.push({ ...r }); } return out; };
const trimRuns = (runs: Run[]) => { const r = mergeRuns(runs); if (r.length) { r[0].text = r[0].text.replace(/^\s+/, ""); r[r.length - 1].text = r[r.length - 1].text.replace(/\s+$/, ""); } return r.filter((x) => x.text); };
const collapse = (runs: Run[]) => runs.map((r) => ({ ...r, text: r.text.replace(/\s+/g, " ") }));

/** Approximate Helvetica advance widths (em) so a link covering part of a text item is split where the words really are, not at uniform character widths. */
const adv = (c: string) => /[iljI.,:;'|!]/.test(c) ? 0.25 : /[ tfr()\[\]"-]/.test(c) ? 0.33 : /[mwMW@%]/.test(c) ? 0.85 : /[A-HJ-LN-VX-Z]/.test(c) ? 0.68 : /\d/.test(c) ? 0.556 : 0.54;
const BULLET = /^([•◦▪▫‣∙·●○■□◆◇➢➤➔–—*-])\s+/;
const NUMBERED = /^(\(?(?:\d{1,3}|[a-zA-Z]|[ivxlcdmIVXLCDM]{1,6})[.)])\s+/;

type Row = { y: number; size: number; items: Item[] };
/**
 * Two-column pages: find a vertical channel where, on most rows of real prose, one side has text and the other side has text and nothing crosses the channel.
 * Rows are then re-ordered so the left column is read to the end before the right one; rows that cross the channel (titles, full-width figures) stay in place and
 * separate the zones. Tables are not mistaken for columns because both sides of the channel must hold long runs of text.
 */
function splitColumns(rows: Row[], W: number): Row[] {
  if (rows.length < 8) return rows;
  const chars = (its: Item[]) => its.reduce((n, i) => n + i.str.trim().length, 0);
  let best: { g: number; two: number } | null = null;
  for (let g = W * 0.3; g <= W * 0.7; g += 3) {
    let two = 0, cross = 0;
    for (const r of rows) {
      let crosses = false; const L: Item[] = [], R: Item[] = [];
      for (const it of r.items) { if (it.x < g - 1 && it.x + it.w > g + 1) { crosses = true; break; } (it.x + it.w <= g + 1 ? L : R).push(it); }
      if (crosses) { cross++; continue; } if (chars(L) >= 20 && chars(R) >= 20) two++;
    }
    if (cross <= rows.length * 0.25 && two >= Math.max(5, rows.length * 0.4) && (!best || two > best.two)) best = { g, two };
  }
  if (!best) return rows;
  const g = best.g; const out: Row[] = []; let left: Row[] = [], right: Row[] = [];
  const flush = () => { out.push(...left, ...right); left = []; right = []; };
  for (const r of rows) {
    if (r.items.some((it) => it.x < g - 1 && it.x + it.w > g + 1)) { flush(); out.push(r); continue; }
    const L = r.items.filter((it) => it.x + it.w <= g + 1), R = r.items.filter((it) => it.x + it.w > g + 1);
    if (L.length) left.push({ ...r, items: L }); if (R.length) right.push({ ...r, items: R });
  }
  flush(); return out;
}

export type PdfImportOptions = { maxPages?: number };

/**
 * PDF import (pdf.js, loaded on demand). Rebuilds lines from text positions, then paragraphs (vertical gaps, first-line indents, page-spanning), headings (relative
 * font size), bullet/numbered lists (with nesting), tables (columns that line up across rows), two-column pages (read column by column), alignment (centre/right),
 * bold/italic (from the embedded font) and link annotations. NOT reconstructed: page layout, images (counted and reported), vector art, text colour, font families,
 * forms, ruling lines. Scanned PDFs (no text layer) produce an empty result and a warning.
 */
export async function pdfToHtml(data: ArrayBuffer | Uint8Array, opts: PdfImportOptions = {}): Promise<{ html: string; report: ConversionReport }> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "PDF is too large");
  const rpt = new ReportBuilder("pdf", "import");
  const pdfjs = await loadPdfjs(); const doc = await openDoc(pdfjs, bytes);
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const pages = Math.min(doc.numPages, maxPages); if (doc.numPages > maxPages) rpt.add("pdf-truncated", `Only the first ${maxPages} of ${doc.numPages} pages were imported`);
  const OPS = pdfjs.OPS ?? {}; const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintJpegXObject].filter((x) => x !== undefined));
  let textItems = 0, images = 0, links = 0, boldRuns = 0, italicRuns = 0, columnPages = 0;
  const pageLines: Line[][] = []; const pageSizes: { w: number; h: number }[] = [];

  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p); const view = page.view as number[]; pageSizes.push({ w: view[2] - view[0], h: view[3] - view[1] });
    const content = await page.getTextContent();
    // fonts become available on commonObjs once the operator list has been parsed; the same pass counts images
    try { const ops = await page.getOperatorList(); for (const fn of ops.fnArray as number[]) if (imageOps.has(fn)) images++; } catch { /* fonts unknown: bold/italic fall back to the font name */ }
    const fontCache = new Map<string, { b: boolean; i: boolean }>();
    const fontStyle = (fontName: string) => {
      let f = fontCache.get(fontName); if (f) return f;
      let name = String(content.styles?.[fontName]?.fontFamily ?? ""), bold = false, italic = false;
      try { if (page.commonObjs.has(fontName)) { const fo = page.commonObjs.get(fontName); name = String(fo?.name ?? name); bold = !!fo?.bold || !!fo?.black; italic = !!fo?.italic; } } catch { /* not loaded */ }
      f = { b: bold || /bold|black|heavy|semibold|demi/i.test(name), i: italic || /italic|oblique/i.test(name) }; fontCache.set(fontName, f); return f;
    };
    let annots: { rect: number[]; url: string }[] = [];
    try { annots = ((await page.getAnnotations()) as any[]).filter((a) => a.subtype === "Link" && (a.url || a.unsafeUrl) && Array.isArray(a.rect)).map((a) => ({ rect: a.rect, url: String(a.url ?? a.unsafeUrl) })); } catch { /* no links */ }
    const items: Item[] = [];
    for (const it of content.items as any[]) {
      if (typeof it.str !== "string" || !it.transform) continue;
      if (++textItems > MAX_ITEMS) throw new ConversionError("LIMIT_EXCEEDED", "PDF contains too much text to import");
      const size = Math.abs(it.transform[3]) || it.height || 10, x = it.transform[4], y = it.transform[5], w = it.width ?? 0; const fs = fontStyle(it.fontName);
      if (!it.str.trim() && w > size * 1.2) continue; // pdf.js emits wide blank items to bridge gaps; they would hide real column gaps
      const str = unligate(it.str), cy = y + size / 3;
      const hit = (cx: number) => annots.find((q) => cx >= Math.min(q.rect[0], q.rect[2]) && cx <= Math.max(q.rect[0], q.rect[2]) && cy >= Math.min(q.rect[1], q.rect[3]) && cy <= Math.max(q.rect[1], q.rect[3]));
      if (!annots.length || !annots.some((q) => x <= Math.max(q.rect[0], q.rect[2]) && x + w >= Math.min(q.rect[0], q.rect[2]))) { items.push({ str, x, w, y, size, b: fs.b, i: fs.i }); continue; }
      // a link may cover only part of a text item: split it by character position (uniform width approximation)
      const cum: number[] = [0]; for (const ch of str) cum.push(cum[cum.length - 1] + adv(ch)); const tot = cum[cum.length - 1] || 1; const at = (k: number) => x + (cum[k] / tot) * w;
      let k = 0;
      while (k < str.length) { const u = hit((at(k) + at(k + 1)) / 2)?.url; let e = k + 1; while (e < str.length && hit((at(e) + at(e + 1)) / 2)?.url === u) e++; items.push({ str: str.slice(k, e), x: at(k), w: at(e) - at(k), y, size, b: fs.b, i: fs.i, link: u }); k = e; }
    }
    page.cleanup?.();
    // group into lines by baseline
    const rows: { y: number; size: number; items: Item[] }[] = [];
    for (const it of items) { if (!it.str.length) continue; const r = rows.find((q) => Math.abs(q.y - it.y) < Math.max(q.size, it.size) * 0.35); if (r) { r.items.push(it); r.size = Math.max(r.size, it.size); } else rows.push({ y: it.y, size: it.size, items: [it] }); }
    rows.sort((a, b) => b.y - a.y);
    const W0 = pageSizes[p - 1].w || 612; const colRows = splitColumns(rows, W0); if (colRows !== rows) columnPages++;
    const lines: Line[] = [];
    for (const r of colRows) {
      r.items.sort((a, b) => a.x - b.x); const cells: Cell[] = []; let prevEnd = -Infinity, cur: Cell | null = null;
      for (const it of r.items) {
        const gap = it.x - prevEnd;
        if (!cur || gap > r.size * 2.5) { cur = { x0: it.x, x1: it.x + it.w, runs: [] }; cells.push(cur); }
        else if (gap > r.size * 0.15 && !/\s$/.test(plain(cur.runs)) && !/^\s/.test(it.str)) cur.runs.push({ text: " ", b: false, i: false });
        cur.runs.push({ text: it.str, b: it.b, i: it.i, link: it.link }); cur.x1 = it.x + it.w; prevEnd = it.x + it.w;
      }
      for (const c of cells) c.runs = trimRuns(collapse(c.runs));
      const kept = cells.filter((c) => plain(c.runs).trim()); if (!kept.length) continue;
      lines.push({ y: r.y, size: r.size, x0: kept[0].x0, x1: kept[kept.length - 1].x1, cells: kept, page: p });
    }
    pageLines.push(lines);
  }
  await doc.destroy?.();
  if (!textItems) { rpt.add("pdf-no-text", "This PDF has no text layer (probably scanned images); nothing could be imported"); if (images) rpt.add("pdf-images", `${images} image(s) were not imported`); return { html: "<p><br></p>", report: rpt.build() }; }

  // ---- layout analysis ----
  const weighted: number[] = []; for (const ls of pageLines) for (const l of ls) for (const c of l.cells) { const n = Math.min(plain(c.runs).length, 200); for (let k = 0; k < n; k += 8) weighted.push(l.size); }
  weighted.sort((a, b) => a - b); const body = weighted[Math.floor(weighted.length / 2)] || 10;
  const out: string[] = []; let paragraphs = 0, headings = 0, lists = 0, tables = 0;
  type Block = { kind: "p" | "h" | "li" | "table"; html: string; level?: number; align?: string; ordered?: boolean; start?: number; text: string; lastY: number; size: number; x0: number; x1: number; page: number; lines: number; rows?: string[][]; minX0?: number };
  const blocks: Block[] = [];

  for (let pi = 0; pi < pageLines.length; pi++) {
    const W = pageSizes[pi].w || 612;
    const lines = pageLines[pi];
    const longLines = lines.filter((l) => plain(l.cells.flatMap((c) => c.runs)).length > 40);
    const xs0 = (longLines.length ? longLines : lines).map((l) => l.x0).sort((a, b) => a - b), xs1 = (longLines.length ? longLines : lines).map((l) => l.x1).sort((a, b) => a - b);
    const leftBase = xs0[Math.floor(xs0.length * 0.1)] ?? 0, rightEdge = xs1[Math.floor(xs1.length * 0.9)] ?? W;
    const alignOf = (l: { x0: number; x1: number }): string | undefined => {
      const mid = (l.x0 + l.x1) / 2; if (l.x0 - leftBase > W * 0.08 && Math.abs(mid - W / 2) < W * 0.03) return "center";
      if (l.x0 - leftBase > W * 0.3 && Math.abs(l.x1 - rightEdge) < W * 0.02) return "right"; return undefined;
    };

    type ParaState = { runs: Run[]; first: Line; last: Line; lines: number; minX0: number };
    let i = 0; let para = null as ParaState | null;
    const flushPara = () => {
      if (!para) return; const runs = trimRuns(para.runs); const text = plain(runs); para = null; if (!text) return;
      const size = para_size; const level = size >= body * 1.7 ? 1 : size >= body * 1.35 ? 2 : size >= body * 1.15 && text.length < 80 ? 3 : 0;
      const al = paraAlign; blocks.push({ kind: level ? "h" : "p", level, html: runsHtml(runs, level ? { b: true } : {}), align: al, text, lastY: paraLastY, size, x0: paraX0, x1: paraX1, page: pi, lines: paraLines });
    };
    let para_size = body, paraAlign: string | undefined, paraLastY = 0, paraX0 = 0, paraX1 = 0, paraLines = 0;
    const startPara = (l: Line, runs: Run[]) => { para = { runs: [...runs], first: l, last: l, lines: 1, minX0: l.x0 }; para_size = l.size; paraAlign = alignOf(l); paraLastY = l.y; paraX0 = l.x0; paraX1 = l.x1; paraLines = 1; };

    while (i < lines.length) {
      const l = lines[i];
      // ---- table: consecutive multi-cell lines whose cell starts line up in at least two columns ----
      if (l.cells.length >= 2) {
        let j = i; while (j + 1 < lines.length && lines[j + 1].cells.length >= 2 && lines[j].y - lines[j + 1].y >= -1 && lines[j].y - lines[j + 1].y <= Math.max(lines[j].size, lines[j + 1].size) * 2.6) j++;
        if (j > i) {
          const run = lines.slice(i, j + 1); const tol = body * 0.7; const anchors: number[] = [];
          for (const x of run.flatMap((r) => r.cells.map((c) => c.x0)).sort((a, b) => a - b)) if (!anchors.length || x - anchors[anchors.length - 1] > tol) anchors.push(x);
          const colOf = (x: number) => { let bi = 0, bd = Infinity; anchors.forEach((a, k) => { const d = Math.abs(a - x); if (d < bd) { bd = d; bi = k; } }); return bd <= tol ? bi : -1; };
          const aligned = run.every((r) => { const cols = r.cells.map((c) => colOf(c.x0)); return cols.every((c) => c >= 0) && new Set(cols).size === cols.length; });
          if (aligned && anchors.length >= 2 && anchors.length <= 20) {
            flushPara();
            const rowsOut: string[][] = run.map((r) => { const cells: string[] = Array(anchors.length).fill(""); for (const c of r.cells) cells[colOf(c.x0)] = runsHtml(c.runs); return cells; });
            blocks.push({ kind: "table", html: "", rows: rowsOut, text: "", lastY: run[run.length - 1].y, size: run[0].size, x0: run[0].x0, x1: run[0].x1, page: pi, lines: run.length }); tables++; i = j + 1; continue;
          }
        }
      }
      // ---- list item ----
      const first = l.cells[0]; const ftext = plain(first.runs);
      const bm = ftext.match(BULLET), nm = !bm ? ftext.match(NUMBERED) : null; const marker = bm ?? nm;
      if (marker && (l.cells.length === 1 || bm) && ftext.length > marker[0].length) {
        flushPara();
        const runs = trimRuns(first.runs.map((r, k) => (k === 0 ? { ...r, text: r.text.replace(marker[0].trim() === marker[1] ? new RegExp("^\\s*" + marker[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*") : /^/, "") } : r)));
        const allRuns = [...runs, ...l.cells.slice(1).flatMap((c) => [{ text: " ", b: false, i: false } as Run, ...c.runs])];
        blocks.push({ kind: "li", html: runsHtml(trimRuns(allRuns)), text: plain(allRuns), lastY: l.y, size: l.size, x0: l.x0, x1: l.x1, page: pi, lines: 1, ordered: !!nm, start: nm ? parseInt(nm[1].replace(/\D/g, ""), 10) || 1 : 1, minX0: l.x0 });
        i++; continue;
      }
      const prevBlock = blocks[blocks.length - 1];
      // continuation line of a list item (indented, no marker, close to the previous line)
      if (!para && prevBlock && prevBlock.kind === "li" && prevBlock.page === pi && prevBlock.lastY - l.y >= -1 && prevBlock.lastY - l.y <= l.size * 1.7 && l.x0 > (prevBlock.minX0 ?? 0) + l.size * 0.4 && l.cells.length === 1 && !(l.size >= body * 1.15)) {
        prevBlock.html += " " + runsHtml(trimRuns(l.cells[0].runs)); prevBlock.lastY = l.y; i++; continue;
      }
      const multi = l.cells.length > 1; const lineRuns = multi ? l.cells.flatMap((c, k) => (k ? [{ text: " ", b: false, i: false } as Run, ...c.runs] : c.runs)) : l.cells[0].runs;
      if (para) {
        const gap = para.last.y - l.y; const sameSize = Math.abs(l.size - para_size) <= para_size * 0.15 + 0.3; const heading = l.size >= body * 1.15 || para_size >= body * 1.15;
        const indentNew = para.lines >= 2 && l.x0 > para.minX0 + l.size * 1.2; const aligned = alignOf(l) === paraAlign;
        if (gap >= -1 && gap <= Math.max(l.size, para.last.size) * 1.9 && sameSize && !(heading && para_size !== l.size) && !indentNew && aligned) {
          para.runs.push({ text: " ", b: false, i: false }, ...lineRuns); para.last = l; para.lines++; para.minX0 = Math.min(para.minX0, l.x0); paraLastY = l.y; paraX1 = Math.max(paraX1, l.x1); paraLines++; i++; continue;
        }
        flushPara();
      }
      // a paragraph that was cut by a page break continues on the next page when it did not end a sentence and the next page starts lower-case
      const prev = blocks[blocks.length - 1];
      if (!para && prev && prev.kind === "p" && prev.page === pi - 1 && i === 0 && !/[.!?:;”"')\]]\s*$/.test(prev.text) && /^[a-zà-ÿ]/.test(plain(lineRuns).trim()) && Math.abs(l.size - prev.size) <= prev.size * 0.15 + 0.3) {
        prev.html += " " + runsHtml(trimRuns(lineRuns)); prev.text += " " + plain(lineRuns); prev.page = pi; prev.lastY = l.y; prev.lines++; i++; continue;
      }
      startPara(l, lineRuns); i++;
    }
    flushPara();
  }

  // ---- emit blocks ----
  for (let k = 0; k < blocks.length;) {
    const b = blocks[k];
    if (b.kind === "li") {
      let e = k; while (e < blocks.length && blocks[e].kind === "li") e++; const items = blocks.slice(k, e); lists++;
      const xs: number[] = []; for (const it of items) if (!xs.some((x) => Math.abs(x - it.x0) <= body * 0.5)) xs.push(it.x0); xs.sort((a, c) => a - c);
      const lvOf = (it: Block) => Math.min(8, xs.findIndex((x) => Math.abs(x - it.x0) <= body * 0.5));
      let pos = 0;
      const build = (level: number): string => {
        const f = items[pos]; const tag = f.ordered ? "ol" : "ul"; let s = `<${tag}${f.ordered && (f.start ?? 1) > 1 ? ` start="${f.start}"` : ""}>`;
        while (pos < items.length && lvOf(items[pos]) >= level && (lvOf(items[pos]) > level || items[pos].ordered === f.ordered)) {
          if (lvOf(items[pos]) > level) { s = s.replace(/<\/li>$/, "") + build(level + 1) + "</li>"; continue; }
          const it = items[pos]; pos++; s += `<li>${it.html}`; if (pos < items.length && lvOf(items[pos]) > level) s += build(level + 1); s += "</li>";
        }
        return s + `</${tag}>`;
      };
      while (pos < items.length) out.push(build(0));
      k = e; continue;
    }
    if (b.kind === "table") out.push(`<table style="border-collapse:collapse"><tbody>${b.rows!.map((r) => `<tr>${r.map((c) => `<td><p>${c}</p></td>`).join("")}</tr>`).join("")}</tbody></table>`);
    else if (b.kind === "h") { out.push(`<h${b.level}${b.align ? ` style="text-align:${b.align}"` : ""}>${b.html}</h${b.level}>`); headings++; }
    else { out.push(`<p${b.align ? ` style="text-align:${b.align}"` : ""}>${b.html}</p>`); paragraphs++; }
    k++;
  }
  for (const b of blocks) { if (b.html) { boldRuns += (b.html.match(/<strong>/g) ?? []).length; italicRuns += (b.html.match(/<em>/g) ?? []).length; links += (b.html.match(/<a /g) ?? []).length; } }
  rpt.add("pdf-layout", "PDF content was rebuilt from text positions (paragraphs, headings, lists, tables, bold/italic, links). Page layout, text colour, font families, vector art and ruling lines are not reproduced", "info");
  if (tables) rpt.add("pdf-tables", `${tables} table(s) were reconstructed from text alignment; cell borders and merged cells are not detected`, "info");
  if (columnPages) rpt.add("pdf-columns", `${columnPages} two-column page(s) were read column by column`, "info");
  if (images) rpt.add("pdf-images", `${images} image(s) were not imported`);
  rpt.count("pages", pages); rpt.count("paragraphs", paragraphs); rpt.count("headings", headings); rpt.count("lists", lists); rpt.count("tables", tables); rpt.count("links", links); rpt.count("boldRuns", boldRuns); rpt.count("italicRuns", italicRuns);
  return { html: out.join("") || "<p><br></p>", report: rpt.build() };
}

// ---- viewer ---------------------------------------------------------------------------------------------------------

export type PdfViewHandle = { numPages: number; shown: number; destroy(): void };
export type PdfViewOptions = { scale?: number; maxPages?: number; onPage?: (n: number) => void };

/**
 * Show the original PDF page by page (canvas rendering through pdf.js) so the imported, editable text can be compared with the source.
 * Pages render lazily as they scroll into view. The result is a picture: it is not selectable or accessible — the editable import is the accessible version.
 * Call `destroy()` when the panel closes; it cancels pending renders and frees the document.
 */
export async function openPdfView(container: HTMLElement, data: ArrayBuffer | Uint8Array, opts: PdfViewOptions = {}): Promise<PdfViewHandle> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "PDF is too large");
  const pdfjs = await loadPdfjs(); const doc = await openDoc(pdfjs, bytes, true); const d = container.ownerDocument;
  const scale = opts.scale ?? 1.25, n = Math.min(doc.numPages, opts.maxPages ?? MAX_PAGES);
  const dpr = Math.min(d.defaultView?.devicePixelRatio || 1, 2);
  container.replaceChildren(); let destroyed = false; const tasks = new Set<any>(); const rendered = new Set<number>();
  const first = await doc.getPage(1); const v1 = first.getViewport({ scale });
  const holders: HTMLElement[] = [];
  for (let p = 1; p <= n; p++) {
    const h = d.createElement("div"); h.className = "ue-pdf-page"; h.setAttribute("role", "img"); h.setAttribute("aria-label", `PDF page ${p} of ${doc.numPages}`); h.dataset.page = String(p);
    h.style.width = Math.floor(v1.width) + "px"; h.style.height = Math.floor(v1.height) + "px"; container.append(h); holders.push(h);
  }
  const renderPage = async (p: number) => {
    if (destroyed || rendered.has(p)) return; rendered.add(p);
    try {
      const page = await doc.getPage(p); const vp = page.getViewport({ scale }); const canvas = d.createElement("canvas");
      canvas.width = Math.floor(vp.width * dpr); canvas.height = Math.floor(vp.height * dpr); canvas.style.width = Math.floor(vp.width) + "px"; canvas.style.height = Math.floor(vp.height) + "px";
      const ctx = canvas.getContext("2d"); if (!ctx) return;
      const task = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }); tasks.add(task);
      await task.promise; tasks.delete(task); if (destroyed) return;
      const h = holders[p - 1]; h.style.width = canvas.style.width; h.style.height = canvas.style.height; h.replaceChildren(canvas); h.dataset.rendered = "true"; opts.onPage?.(p); page.cleanup?.();
    } catch (e) { if (!destroyed && !/cancel/i.test(String((e as any)?.name))) holders[p - 1].dataset.error = "true"; }
  };
  const IO = (d.defaultView as any)?.IntersectionObserver as typeof IntersectionObserver | undefined; let io: IntersectionObserver | null = null;
  if (IO) { io = new IO((es) => { for (const e of es) if (e.isIntersecting) { void renderPage(Number((e.target as HTMLElement).dataset.page)); io!.unobserve(e.target); } }, { root: null, rootMargin: "600px 0px" }); holders.forEach((h) => io!.observe(h)); }
  else for (let p = 1; p <= Math.min(n, 20); p++) await renderPage(p);
  return { numPages: doc.numPages, shown: n, destroy() { destroyed = true; io?.disconnect(); for (const t of tasks) try { t.cancel(); } catch { /* done */ } container.replaceChildren(); void doc.destroy?.(); } };
}
