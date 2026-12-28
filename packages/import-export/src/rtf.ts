import { ReportBuilder, ConversionError, LIMITS, type ConversionReport } from "./common";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const MAX_DEPTH = 200, MAX_OUT = 20 * 1024 * 1024;
type St = { b: boolean; i: boolean; u: boolean; s: boolean; sup: boolean; sub: boolean; fs: number | null; cf: number; hl: number; skip: boolean; uc: number; ff: string | null; dest: string | null };
const SKIP_DEST = new Set(["fonttbl", "stylesheet", "info", "header", "footer", "headerl", "headerr", "footerl", "footerr", "footnote", "generator", "xmlnstbl", "themedata", "colorschememapping", "latentstyles", "datastore", "listtable", "listoverridetable", "rsidtbl", "revtbl", "private", "mmathPr", "bkmkstart", "bkmkend", "fldinst", "listtext", "pntext"]);

type Run = { text: string; st: Pick<St, "b" | "i" | "u" | "s" | "sup" | "sub" | "fs" | "cf" | "hl" | "ff"> };
type Para = { runs: Run[]; align: string | null; inTable: boolean; indentPx: number | null; heading: number | null };

/**
 * Real RTF reader for the commonly used subset: character formatting (bold, italic, underline, strike, super/subscript, size, colour, highlight, font family), paragraph alignment and indent,
 * line breaks, tabs, Unicode and code-page escapes, and simple tables (\trowd/\cell/\row). Anything else (pictures, embedded objects, headers/footers, footnotes, list numbering, cell merges, fields results kept as text)
 * is skipped and REPORTED. The output is HTML that then goes through the normal sanitising pipeline.
 */
export function rtfToHtml(data: ArrayBuffer | Uint8Array | string): { html: string; report: ConversionReport } {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "RTF file is too large");
  const src = new TextDecoder("latin1").decode(bytes);
  if (!/^\s*\{\\rtf/.test(src.slice(0, 64))) throw new ConversionError("INVALID_FILE", "Not an RTF document");
  const rpt = new ReportBuilder("rtf", "import");
  const colors: (string | null)[] = []; const fonts = new Map<number, string>(); let codepage = "windows-1252";
  const stack: St[] = []; let st: St = { b: false, i: false, u: false, s: false, sup: false, sub: false, fs: null, cf: 0, hl: 0, skip: false, uc: 1, ff: null, dest: null };
  let cur: Para = { runs: [], align: null, inTable: false, indentPx: null, heading: null };
  let tableRow: { cells: Para[][]; cur: Para[] } | null = null;
  const blocks: ({ kind: "p"; p: Para } | { kind: "table"; rows: Para[][][] })[] = []; let pendingTable: Para[][][] = [];
  let colorBuf: number[] = []; let colorTbl = false; let fontNum: number | null = null; let fontName = ""; let fontTbl = false; let outLen = 0; const skipped = new Set<string>();
  const flushTable = () => { if (pendingTable.length) { blocks.push({ kind: "table", rows: pendingTable }); pendingTable = []; } };
  const endPara = () => {
    if (cur.inTable) { tableRow ??= { cells: [], cur: [] }; tableRow.cur.push(cur); }
    else { flushTable(); blocks.push({ kind: "p", p: cur }); }
    cur = { runs: [], align: cur.align, inTable: cur.inTable, indentPx: cur.indentPx, heading: null };
  };
  const text = (t: string) => {
    if (st.skip || !t) return; if (fontTbl && fontNum !== null) { fontName += t.replace(/;/g, ""); return; }
    if (colorTbl) return; if ((outLen += t.length) > MAX_OUT) throw new ConversionError("LIMIT_EXCEEDED", "RTF content is too large");
    cur.runs.push({ text: t, st: { b: st.b, i: st.i, u: st.u, s: st.s, sup: st.sup, sub: st.sub, fs: st.fs, cf: st.cf, hl: st.hl, ff: st.ff } });
  };
  const dec = (code: number) => { try { return new TextDecoder(codepage).decode(new Uint8Array([code])); } catch { return String.fromCharCode(code); } };
  let i = 0; const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "{") { if (stack.length >= MAX_DEPTH) throw new ConversionError("LIMIT_EXCEEDED", "RTF nesting is too deep"); stack.push({ ...st }); st = { ...st, dest: null }; i++; continue; }
    if (c === "}") { if (colorTbl && st.dest === "colortbl") { colorTbl = false; } if (fontTbl && fontNum !== null && st.dest === null && stack.length) { /* font entry closes */ }
      const prev = stack.pop(); if (prev) { if (st.dest === "fonttbl") fontTbl = false; st = prev; } i++; continue; }
    if (c === "\r" || c === "\n") { i++; continue; }
    if (c !== "\\") {
      let j = i; while (j < n && src[j] !== "\\" && src[j] !== "{" && src[j] !== "}" && src[j] !== "\r" && src[j] !== "\n") j++;
      const chunk = src.slice(i, j); i = j;
      if (colorTbl) { if (chunk.includes(";")) { for (let k = chunk.split(";").length - 1; k > 0; k--) { colors.push(colorBuf.length ? `#${[0, 1, 2].map((k) => (colorBuf[k] ?? 0).toString(16).padStart(2, "0")).join("")}` : null); colorBuf = []; } } continue; }
      if (fontTbl && fontNum !== null) { fontName += chunk.replace(/;/g, ""); if (chunk.includes(";")) { fonts.set(fontNum, fontName.trim()); fontName = ""; } continue; }
      text(decodeBytes(chunk, codepage)); continue;
    }
    i++; const d = src[i];
    if (d === undefined) break;
    if (d === "\\" || d === "{" || d === "}") { text(d); i++; continue; }
    if (d === "~") { text(" "); i++; continue; } if (d === "-") { i++; continue; } if (d === "_") { text("‑"); i++; continue; }
    if (d === "*") { i++; if (src[i] === "\\") { st.skip = true; st.dest = "*"; } continue; }
    if (d === "'") { const hex = src.slice(i + 1, i + 3); i += 3; if (/^[0-9a-fA-F]{2}$/.test(hex)) text(dec(parseInt(hex, 16))); continue; }
    if (d === "\r" || d === "\n") { i++; cur.runs.push({ text: "\n", st: { ...st } as any }); continue; }
    const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(src.slice(i, i + 48));
    if (!m) { i++; continue; }
    i += m[0].length; const w = m[1], p = m[2] === undefined ? null : parseInt(m[2], 10);
    if (SKIP_DEST.has(w) && st.dest === "*") { st.dest = w; } else if (SKIP_DEST.has(w) && !st.skip) { st.dest = w; if (w === "fonttbl") { fontTbl = true; } else if (w !== "fldinst" && w !== "listtext" && w !== "pntext") { st.skip = true; if (["header", "footer", "headerl", "headerr", "footerl", "footerr"].includes(w)) skipped.add("headers/footers"); else if (w === "footnote") skipped.add("footnotes"); else if (w === "listtable" || w === "listoverridetable") skipped.add("list definitions"); } else st.skip = true; }
    switch (w) {
      case "ansicpg": if (p) codepage = p === 65001 ? "utf-8" : `windows-${p}`; break;
      case "mac": codepage = "macintosh"; break;
      case "colortbl": colorTbl = true; st.dest = "colortbl"; colorBuf = []; break;
      case "red": colorBuf[0] = p ?? 0; break; case "green": colorBuf[1] = p ?? 0; break; case "blue": colorBuf[2] = p ?? 0; break;
      case "f": if (fontTbl) { fontNum = p; fontName = ""; } else st.ff = p !== null ? fonts.get(p) ?? null : null; break;
      case "pard": cur.align = null; cur.indentPx = null; cur.inTable = tableRow ? cur.inTable : false; break;
      case "plain": st.b = st.i = st.u = st.s = st.sup = st.sub = false; st.fs = null; st.cf = 0; st.hl = 0; break;
      case "b": st.b = p !== 0; break; case "i": st.i = p !== 0; break; case "strike": case "striked": st.s = p !== 0; break;
      case "ul": case "uldb": case "ulw": case "uld": st.u = p !== 0; break; case "ulnone": st.u = false; break;
      case "super": st.sup = true; st.sub = false; break; case "sub": st.sub = true; st.sup = false; break; case "nosupersub": st.sup = st.sub = false; break;
      case "fs": st.fs = p; break; case "cf": st.cf = p ?? 0; break; case "highlight": case "chcbpat": st.hl = p ?? 0; break;
      case "uc": st.uc = p ?? 1; break;
      case "u": { if (p !== null) { const cp = p < 0 ? p + 65536 : p; text(String.fromCharCode(cp)); let skipN = st.uc; while (skipN > 0 && i < n) { if (src[i] === "\\" && src[i + 1] === "'") i += 4; else if (src[i] !== "\\" && src[i] !== "{" && src[i] !== "}") i++; else break; skipN--; } } break; }
      case "par": case "sect": if (!st.skip) endPara(); break;
      case "line": text("\n"); break; case "tab": text("\t"); break; case "emdash": text("—"); break; case "endash": text("–"); break;
      case "lquote": text("‘"); break; case "rquote": text("’"); break; case "ldblquote": text("“"); break; case "rdblquote": text("”"); break; case "bullet": text("•"); break;
      case "qc": cur.align = "center"; break; case "qr": cur.align = "right"; break; case "qj": cur.align = "justify"; break; case "ql": cur.align = null; break;
      case "li": cur.indentPx = p ? Math.round(p / 15) : null; break;
      case "trowd": tableRow = { cells: [], cur: [] }; cur.inTable = true; break;
      case "intbl": cur.inTable = true; break;
      case "cell": if (!st.skip) { if (cur.runs.length || tableRow) { tableRow ??= { cells: [], cur: [] }; tableRow.cur.push(cur); tableRow.cells.push(tableRow.cur); tableRow.cur = []; cur = { runs: [], align: null, inTable: true, indentPx: null, heading: null }; } } break;
      case "row": if (tableRow) { if (tableRow.cur.length) { tableRow.cells.push(tableRow.cur); } pendingTable.push(tableRow.cells); tableRow = null; cur = { runs: [], align: null, inTable: false, indentPx: null, heading: null }; } break;
      case "clmgf": case "clmrg": case "clvmgf": case "clvmrg": skipped.add("merged table cells"); break;
      case "pict": case "shppict": case "nonshppict": case "object": case "shp": case "shpinst": if (!st.skip) { st.skip = true; skipped.add(w === "object" ? "embedded objects" : "pictures/shapes"); } break;
      case "ls": case "ilvl": skipped.add("list numbering (list items are kept as plain paragraphs)"); break;
      case "fldrslt": break;
      default: break;
    }
  }
  if (cur.runs.length) endPara(); flushTable();
  for (const s of skipped) rpt.add("rtf-" + s.replace(/\W+/g, "-"), `RTF ${s} are not imported`);
  const color = (n: number) => colors[n] ?? null;
  const runHtml = (r: Run): string => {
    let t = esc(r.text).replace(/\t/g, "&emsp;").replace(/\n/g, "<br>"); const css: string[] = [];
    if (r.st.fs && r.st.fs > 0) css.push(`font-size:${Math.round((r.st.fs / 2) * (96 / 72) * 100) / 100}px`);
    const c = r.st.cf ? color(r.st.cf) : null; if (c) css.push(`color:${c}`); const h = r.st.hl ? color(r.st.hl) : null; if (h) css.push(`background-color:${h}`);
    if (r.st.ff && /^[\w \-.]{1,60}$/.test(r.st.ff)) css.push(`font-family:'${r.st.ff}'`);
    if (css.length) t = `<span style="${css.join(";")}">${t}</span>`;
    if (r.st.sup) t = `<sup>${t}</sup>`; if (r.st.sub) t = `<sub>${t}</sub>`; if (r.st.s) t = `<s>${t}</s>`; if (r.st.u) t = `<u>${t}</u>`; if (r.st.i) t = `<em>${t}</em>`; if (r.st.b) t = `<strong>${t}</strong>`;
    return t;
  };
  const paraHtml = (p: Para) => { const css: string[] = []; if (p.align) css.push(`text-align:${p.align}`); if (p.indentPx) css.push(`margin-left:${Math.min(p.indentPx, 600)}px`); const inner = p.runs.map(runHtml).join(""); return `<p${css.length ? ` style="${css.join(";")}"` : ""}>${inner || "<br>"}</p>`; };
  let html = ""; let tables = 0, paragraphs = 0;
  for (const b of blocks) {
    if (b.kind === "p") { if (!b.p.runs.length && !html.length) continue; html += paraHtml(b.p); paragraphs++; }
    else { tables++; html += "<table><tbody>" + b.rows.map((r) => "<tr>" + r.map((cell) => `<td>${cell.map(paraHtml).join("") || "<p><br></p>"}</td>`).join("") + "</tr>").join("") + "</tbody></table>"; }
  }
  rpt.count("paragraphs", paragraphs); rpt.count("tables", tables);
  return { html: html || "<p><br></p>", report: rpt.build() };
}

function decodeBytes(s: string, codepage: string): string {
  if (!/[\u0080-ÿ]/.test(s)) return s;
  try { return new TextDecoder(codepage).decode(Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff)); } catch { return s; }
}
