import { DOMParser as PMParser, type Node as PMNode } from "prosemirror-model";
import { schema } from "@dev-usma-07/schema";
import { normalizeHtml } from "@dev-usma-07/clipboard";
import { toPortableHtml } from "@dev-usma-07/serialization";
import { ConversionError, type ConversionReport } from "./common";
import { importDocxToHtml, type DocxImportOptions } from "./docx-import";
import { markdownToHtml } from "./markdown";
import { rtfToHtml } from "./rtf";
import { csvToHtml } from "./csv";
import { isCfb } from "./legacy/cfb";

export * from "./common";
import type { DocxExportOptions, DocxExportResult } from "./docx-export";
export type { DocxExportOptions, DocxExportResult };
/** The `docx` library is loaded on first use (keeps it out of the initial bundle). */
export async function exportDocx(doc: PMNode, opts: DocxExportOptions = {}): Promise<DocxExportResult> { return (await import("./docx-export")).exportDocx(doc, opts); }
export { importDocxToHtml } from "./docx-import";
export { exportXlsx, importXlsxToHtml, inferNumFmt, type XlsxExportResult } from "./xlsx";
export { rtfToHtml } from "./rtf";
export { csvToHtml, exportCsv, parseCsv } from "./csv";
export { configurePdfImport, openPdfView, type PdfViewHandle, type PdfViewOptions } from "./pdf-import";
export { exportMarkdown, markdownToHtml } from "./markdown";
export { createPdfExporter, printHtml, type PdfExporterOptions } from "./pdf";

export type ImportResult = { doc: PMNode; html: string; report: ConversionReport };

/** Run generated HTML through the same sanitising/canonicalising pipeline as paste, then into the schema. */
export function htmlToImportedDoc(html: string, report: ConversionReport, win: Window & typeof globalThis = window): ImportResult {
  const n = normalizeHtml(html, "website", win);
  const removed = n.removed.length;
  const issues = [...report.issues];
  if (removed) issues.push({ code: "sanitised", severity: "warning", message: `${removed} unsafe or unsupported element/attribute/style items were removed by the sanitiser`, count: removed });
  const doc = PMParser.fromSchema(schema).parse(new win.DOMParser().parseFromString(n.html, "text/html").body);
  return { doc, html: toPortableHtml(doc, { document: win.document }), report: { ...report, issues } };
}

export function importDocx(data: ArrayBuffer | Uint8Array, opts: DocxImportOptions = {}): ImportResult {
  const r = importDocxToHtml(data, opts);
  return htmlToImportedDoc(r.html, r.report, opts.win);
}
export async function importXlsx(data: ArrayBuffer | Uint8Array, win?: Window & typeof globalThis): Promise<ImportResult> {
  const { importXlsxToHtml } = await import("./xlsx");
  const r = await importXlsxToHtml(data);
  return htmlToImportedDoc(r.html, r.report, win);
}
export function importRtf(data: ArrayBuffer | Uint8Array | string, win?: Window & typeof globalThis): ImportResult {
  const r = rtfToHtml(data);
  return htmlToImportedDoc(r.html, r.report, win);
}
/** Legacy Word 97–2003 (.doc). Loaded on demand; see legacy/doc.ts for exactly what is and is not imported. */
export async function importDoc(data: ArrayBuffer | Uint8Array, win?: Window & typeof globalThis): Promise<ImportResult> {
  const { docToHtml } = await import("./legacy/doc");
  const r = docToHtml(data);
  return htmlToImportedDoc(r.html, r.report, win);
}
/** Legacy Excel 97–2003 (.xls). Loaded on demand; see legacy/xls.ts. */
export async function importXls(data: ArrayBuffer | Uint8Array, win?: Window & typeof globalThis): Promise<ImportResult> {
  const { xlsToHtml } = await import("./legacy/xls");
  const r = xlsToHtml(data);
  return htmlToImportedDoc(r.html, r.report, win);
}
/** CSV/TSV: delimiter and encoding are detected. */
export function importCsv(data: ArrayBuffer | Uint8Array | string, win?: Window & typeof globalThis): ImportResult {
  const r = csvToHtml(data);
  return htmlToImportedDoc(r.html, r.report, win);
}
export function importMarkdown(md: string, win?: Window & typeof globalThis): ImportResult {
  const r = markdownToHtml(md);
  return htmlToImportedDoc(r.html, r.report, win);
}

export type DetectedKind = "docx" | "xlsx" | "doc" | "xls" | "rtf" | "pdf" | "csv" | "markdown" | "html" | "text" | "unknown";
/** Identify by content first (zip entries), file name second. Never trusts the MIME type alone. */
export async function detectFileKind(data: ArrayBuffer | Uint8Array, name = ""): Promise<DetectedKind> {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (b.length > 4 && b[0] === 0x50 && b[1] === 0x4b) {
    const { unzipSync } = await import("fflate");
    try {
      const files = unzipSync(b, { filter: (f) => f.name === "word/document.xml" || f.name === "xl/workbook.xml" });
      if (files["word/document.xml"]) return "docx"; if (files["xl/workbook.xml"]) return "xlsx";
    } catch { return "unknown"; }
    return "unknown";
  }
  if (isCfb(b)) { // legacy OLE2: decide by which stream the file contains, not by its extension
    try { const { readCfb } = await import("./legacy/cfb"); const c = readCfb(b); if (c.has("WordDocument")) return "doc"; if (c.has("Workbook") || c.has("Book")) return "xls"; } catch { return "unknown"; }
    return "unknown";
  }
  if (b.length > 5 && b[0] === 0x7b && b[1] === 0x5c && b[2] === 0x72 && b[3] === 0x74 && b[4] === 0x66) return "rtf";
  if (b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf";
  if (/\.(md|markdown)$/i.test(name)) return "markdown";
  if (/\.html?$/i.test(name)) return "html";
  if (/\.(csv|tsv)$/i.test(name)) return "csv";
  if (/\.txt$/i.test(name)) return "text";
  return "unknown";
}

/** Import a user-selected file (docx, xlsx/xlsm, legacy doc/xls, csv/tsv, rtf, pdf, md, html, txt). Throws ConversionError("UNSUPPORTED") for anything else, e.g. Word 6/95 or PowerPoint. */
export async function importFile(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }, win?: Window & typeof globalThis): Promise<ImportResult & { kind: DetectedKind }> {
  const buf = await file.arrayBuffer();
  const kind = await detectFileKind(buf, file.name);
  if (kind === "docx") return { kind, ...importDocx(buf, { win }) };
  if (kind === "xlsx") return { kind, ...(await importXlsx(buf, win)) };
  if (kind === "doc") return { kind, ...(await importDoc(buf, win)) };
  if (kind === "xls") return { kind, ...(await importXls(buf, win)) };
  if (kind === "csv") return { kind, ...importCsv(buf, win) };
  if (kind === "rtf") return { kind, ...importRtf(buf, win) };
  if (kind === "pdf") { const { pdfToHtml } = await import("./pdf-import"); const r = await pdfToHtml(buf); return { kind, ...htmlToImportedDoc(r.html, r.report, win) }; }
  const text = () => new TextDecoder("utf-8").decode(new Uint8Array(buf));
  if (kind === "markdown") return { kind, ...importMarkdown(text(), win) };
  if (kind === "html") { const rpt: ConversionReport = { format: "html", direction: "import", issues: [], stats: {} }; return { kind, ...htmlToImportedDoc(text(), rpt, win) }; }
  if (kind === "text") { const t = text(); const rpt: ConversionReport = { format: "text", direction: "import", issues: [], stats: {} }; const esc2 = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); return { kind, ...htmlToImportedDoc(t.split(/\r?\n\r?\n/).map((p) => `<p>${esc2(p).replace(/\r?\n/g, "<br>")}</p>`).join(""), rpt, win) }; }
  throw new ConversionError("UNSUPPORTED", `Unsupported file type: ${file.name}. Supported: .docx, .xlsx, .xlsm, .doc, .xls, .csv, .tsv, .rtf, .pdf, .md, .html, .txt.`);
}
