import { TableMap } from "prosemirror-tables";
import type { Node as PMNode } from "prosemirror-model";
import { ReportBuilder, ConversionError, LIMITS, esc, type ConversionReport } from "./common";
import { cellText } from "./xlsx";

/** Decode CSV bytes: UTF-8/UTF-16 by BOM, otherwise UTF-8, falling back to Windows-1252 (what Excel writes for plain "CSV"). */
export function decodeCsv(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
}

/** The delimiter that appears most in the first record, ignoring quoted text. */
function sniff(s: string): string {
  const n: Record<string, number> = { ",": 0, ";": 0, "\t": 0 }; let q = false;
  for (const c of s) { if (c === '"') q = !q; else if (!q && c === "\n") break; else if (!q && c in n) n[c]++; }
  return Object.keys(n).reduce((a, b) => (n[b] > n[a] ? b : a));
}

/** RFC 4180 parser (quoted fields, doubled quotes, line breaks inside quotes) with delimiter detection and Excel's "sep=" line. */
export function parseCsv(input: string, delimiter?: string): string[][] {
  let s = input.replace(/^\ufeff/, ""); const sep = s.match(/^sep=(.)\r?\n/i); if (sep) s = s.slice(sep[0].length);
  const d = delimiter ?? sep?.[1] ?? sniff(s);
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false, started = false;
  const endRow = () => { row.push(cur); rows.push(row); row = []; cur = ""; started = false; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c !== '"') cur += c; else if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; continue; }
    if (c === '"' && cur === "") { q = true; started = true; }
    else if (c === d) { row.push(cur); cur = ""; started = true; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; endRow(); }
    else { cur += c; started = true; }
  }
  if (started || row.length) endRow();
  return rows;
}

export function csvToHtml(data: ArrayBuffer | Uint8Array | string, opts: { delimiter?: string } = {}): { html: string; report: ConversionReport } {
  const rb = new ReportBuilder("csv", "import");
  const bytes = typeof data === "string" ? null : data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes && bytes.length > LIMITS.maxInputBytes) throw new ConversionError("FILE_TOO_LARGE", "File is larger than 50 MB");
  const rows = parseCsv(bytes ? decodeCsv(bytes) : (data as string), opts.delimiter);
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
  if (rows.length * cols > LIMITS.maxCells) throw new ConversionError("LIMIT_EXCEEDED", `File has more than ${LIMITS.maxCells} cells`);
  if (!rows.length) return { html: "<p></p>", report: rb.build() };
  rb.count("sheets"); rb.count("cells", rows.length * cols);
  const td = (v: string) => `<td><p>${esc(v).replace(/\r?\n/g, "<br>")}</p></td>`;
  return { html: `<table style="border-collapse:collapse"><tbody>${rows.map((r) => `<tr>${Array.from({ length: cols }, (_, i) => td(r[i] ?? "")).join("")}</tr>`).join("")}</tbody></table>`, report: rb.build() };
}

// A cell starting with = or @ (or +/- followed by something that is not a number or phone number) would run as a formula when the CSV is opened in Excel.
const RISKY = /^[=@\t\r]|^[+-](?![\d\s().,%-]*$)/;

/** Every table in the document as CSV, separated by a blank line. UTF-8 with a BOM so Excel shows accents and non-Latin text correctly. */
export function exportCsv(doc: PMNode): { csv: string; report: ConversionReport } {
  const rb = new ReportBuilder("csv", "export"); const blocks: string[] = [];
  doc.descendants((t) => {
    if (t.type.name !== "table") return true;
    const map = TableMap.get(t); const seen = new Set<number>(); const lines: string[] = [];
    for (let r = 0; r < map.height; r++) {
      const line: string[] = [];
      for (let c = 0; c < map.width; c++) {
        const pos = map.map[r * map.width + c]; let v = "";
        if (!seen.has(pos)) { seen.add(pos); v = cellText(t.nodeAt(pos)!); } else rb.add("merges", "Merged cells were written as one value followed by empty cells", "info");
        if (RISKY.test(v)) { v = "'" + v; rb.add("formula-guard", "Text that a spreadsheet would run as a formula was prefixed with an apostrophe"); }
        line.push(/[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      }
      lines.push(line.join(","));
    }
    blocks.push(lines.join("\r\n")); rb.count("sheets");
    return false;
  });
  if (!blocks.length) rb.add("no-tables", "The document has no tables; the CSV file is empty. CSV export applies to tables.");
  rb.add("formatting", "CSV holds text only: colours, fonts, borders and formulas are not included", "info");
  return { csv: "\ufeff" + blocks.join("\r\n\r\n") + (blocks.length ? "\r\n" : ""), report: rb.build() };
}
