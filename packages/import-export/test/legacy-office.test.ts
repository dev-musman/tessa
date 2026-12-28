import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { importFile, detectFileKind, htmlToImportedDoc, ConversionError } from "../src";
import { docToHtml } from "../src/legacy/doc";
import { xlsToHtml } from "../src/legacy/xls";
import { readCfb } from "../src/legacy/cfb";
import { formatWithExcel } from "../src/legacy/numfmt";

// Real Word/Excel files from the Apache POI project's test data (see fixtures/legacy/NOTICE).
const DIR = resolve(__dirname, "../../../fixtures/legacy");
const bytes = (f: string) => new Uint8Array(readFileSync(resolve(DIR, f)));
const xls = (f: string) => xlsToHtml(bytes(f)); const doc = (f: string) => docToHtml(bytes(f));
const codes = (r: { report: { issues: { code: string }[] } }) => r.report.issues.map((i) => i.code);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe("legacy .xls import (real Excel files)", () => {
  it("cell text, fonts, bold, fills and row heights", () => {
    expect(xls("Simple.xls").html).toContain("replaceMe");
    const s = xls("SimpleWithStyling.xls").html;
    expect(s).toContain("<strong>replaceMe</strong>"); expect(s).toContain("background-color:#ffcc00"); expect(s).toContain("font-size:48px"); expect(s).toContain("font-family:'Courier'"); expect(s).toContain("height:46px");
    const c = xls("SimpleWithColours.xls").html;
    expect(c).toContain("color:#ff0000"); expect(c).toContain("background-color:#00ff00"); expect(c).toContain("color:#ff00ff"); expect(c).toContain("I'm red with a green bg");
  });
  it("shows numbers and dates the way Excel displayed them", () => {
    const f = xls("Formatting.xls").html;
    for (const shown of ["2006/11/24", "2006-11-24", "06/11/24", "24/11/06", "24-11-06", "10.520", "10.5<", "£10.52"]) expect(f, shown).toContain(shown);
    const d = xls("SimpleWithDataFormat.xls").html; expect(d).toContain(">1.3<"); expect(d).toContain('data-ue-value="1.25"'); expect(d).toContain("text-align:right");
  });
  it("merged cells, borders, alignment and fills from real workbooks", () => {
    const m = xls("26100.xls").html; expect(m).toContain('colspan="8"'); expect(m).toContain("background-color:#008080"); expect(m).toContain("font-size:24px"); expect(m).toContain("border-bottom:2px solid");
    const n = xls("13796.xls").html; expect(n).toContain('colspan="2"'); expect(n).toContain("<strong>Total dry production</strong>"); expect(n).toContain("border-top:1px dotted");
    expect(xls("55341_CellStyleBorder.xls").html).toContain("border-left:1px dotted #000000");
  });
  it("formulas keep their last calculated value, and say so", () => {
    const r = xls("SimpleWithFormula.xls"); expect(r.html).toContain("replacemereplaceme"); expect(codes(r)).toContain("formulas-values"); expect(r.report.stats.formulas).toBe(1);
  });
  it("multiple sheets get headings; hidden sheets, drawings and comments are reported, not dropped silently", () => {
    const two = xls("SampleSS.xls").html; expect(two).toContain("<h2>First Sheet</h2>"); expect(two).toContain("<h2>Sheet Number 2</h2>");
    const h = xls("TwoSheetsOneHidden.xls"); expect(h.html).toContain("Sheet2A1"); expect(codes(h)).toContain("hidden-sheet");
    const d = xls("DrawingAndComments.xls"); expect(codes(d)).toEqual(expect.arrayContaining(["drawings", "comments"]));
    expect(codes(xls("empty.xls"))).toContain("sheet-features");
  });
  it("Excel 5/95 files import values and formats with a limitation notice", () => {
    const r = xls("testEXCEL_95.xls"); expect(r.html).toContain("Sample Excel Worksheet - Numbers and their Squares"); expect(codes(r)).toContain("biff5"); expect(r.html).toContain("<strong>");
  });
  it("encrypted and corrupt workbooks give a clear error", () => {
    expect(() => xls("password.xls")).toThrow(/password/i); expect(() => xls("fuzz-broken-chain.xls")).toThrow(ConversionError);
  });
  it("number-format engine: sections, percent, grouping, scientific, dates, unsupported → null", () => {
    expect(formatWithExcel(1234.5, "#,##0.00")).toBe("1,234.50"); expect(formatWithExcel(0.256, "0.0%")).toBe("25.6%"); expect(formatWithExcel(-5, "0;(0)")).toBe("(5)");
    expect(formatWithExcel(12345.678, "0.00E+00")).toBe("1.23E+04"); expect(formatWithExcel(0.5, "#.00")).toBe(".50"); expect(formatWithExcel(7, '"Qty: "0')).toBe("Qty: 7"); expect(formatWithExcel(3.14159, "General")).toBe("3.14159");
    expect(formatWithExcel(39045, "yyyy-mm-dd")).toBe("2006-11-24"); expect(formatWithExcel(39045.5, "d mmmm yyyy h:mm AM/PM")).toBe("24 November 2006 12:00 PM"); expect(formatWithExcel(0.75, "h:mm")).toBe("18:00");
    expect(formatWithExcel(1.5, "# ?/?")).toBeNull(); expect(formatWithExcel(5, "[>10]0")).toBeNull();
  });
});

describe("legacy .doc import (real Word files)", () => {
  it("paragraphs and character formatting", () => {
    expect(doc("simple.doc").html).toBe("<p>This is a simple file created with Word 97-SR2.</p>");
    const t = doc("test2.doc").html; expect(t).toContain("<strong>bold</strong>"); expect(t).toContain("<em>italic</em>"); expect(t).toContain("<u>underlined</u>"); expect(t).toContain("color:#ff0000");
    const s = doc("SampleDoc.doc").html; expect(s).toContain("font-family:'Arial Black'"); expect(s).toContain("color:#548dd4"); expect(s).toContain("font-size:21.33px");
    expect(doc("test.doc").html).toContain('text-align:center');
  });
  it("tables: rows, cells, borders, and merged cells derived from per-row column edges", () => {
    const t = doc("simple-table.doc").html; expect(count(t, /<tr>/g)).toBe(2); expect(count(t, /<td/g)).toBe(6); for (const x of ["Cell 1,1", "Cell 1,3", "Cell 2,2"]) expect(t).toContain(x); expect(t).toContain("border-top:1px solid #000000");
    const m = doc("table-merges.doc").html; expect(m).toMatch(/<td colspan="3"[^>]*><p><strong>A<\/strong>/); expect(m).toMatch(/<td colspan="2"[^>]*><p><strong>B<\/strong>/); expect(m).toMatch(/<td colspan="5"[^>]*><p>K<\/p>/);
    expect(count(m, /<tr>/g)).toBe(4);
  });
  it("headings, bullet and numbered lists, nesting, indents", () => {
    const l = doc("Lists.doc").html;
    expect(l).toContain("<h1>Heading Level 1</h1>"); expect(l).toContain("<ul><li>Unordered list 1</li><li>UL 2</li><li>UL 3</li></ul>"); expect(l).toContain("<ol><li>Ordered list 1</li><li>OL 2</li><li>OL 3</li></ol>");
    expect(l).toContain("<li>ML 1:2<ul><li>ML 2:1</li>"); expect(l).toContain("<li>OL 2<ol><li>OL 2.1</li>"); expect(l).toContain('<p style="margin-left:48px">Indented once</p>');
    expect(doc("simple-list.doc").html).toContain("<ol><li>First item in list</li><li>Second item in list</li><li>Third item in list</li></ol>");
  });
  it("hyperlink fields become links", () => { expect(doc("hyperlink.doc").html).toBe('<p>Before text; <a href="http://testuri.org/">Hyperlink text</a>; after text</p>'); });
  it("unsupported content is reported, not silently dropped", () => {
    const f = doc("footnote.doc"); expect(codes(f)).toEqual(expect.arrayContaining(["footnotes", "comments", "endnotes", "images"])); expect(f.html).toContain("Test text");
    expect(doc("empty.doc").html).toBe("<p></p>");
  });
  it("Word 6/95 and encrypted documents are refused with a specific message", () => {
    expect(() => doc("Word6.doc")).toThrow(/Word 6\/95/); expect(() => doc("PasswordProtected.doc")).toThrow(/password/i);
  });
  it("a hostile link target is never emitted", () => {
    const raw = bytes("hyperlink.doc").slice(); const A = "http://testuri.org/", B = "javascript:alert(1)"; expect(A.length).toBe(B.length);
    const enc = (t: string, wide: boolean) => Uint8Array.from(Array.from(t).flatMap((c) => (wide ? [c.charCodeAt(0), 0] : [c.charCodeAt(0)])));
    let patched = 0; // the field instruction may be stored as ANSI or UTF-16 depending on the piece: patch every occurrence of either
    for (const wide of [false, true]) { const from = enc(A, wide), to = enc(B, wide); for (let i = 0; i + from.length <= raw.length; i++) { let ok = true; for (let k = 0; k < from.length && ok; k++) ok = raw[i + k] === from[k]; if (ok) { raw.set(to, i); patched++; } } }
    expect(patched, "the link target must exist in the file for this test to mean anything").toBeGreaterThan(0);
    const html = docToHtml(raw).html; expect(html).not.toMatch(/javascript:/i); expect(html).toContain("Hyperlink text");
  });
});

describe("legacy import through importFile (detection, sanitiser, round-trip stability)", () => {
  const asFile = (f: string) => ({ name: f, arrayBuffer: async () => { const b = readFileSync(resolve(DIR, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; } });
  it("detects by content, not extension", async () => {
    expect(await detectFileKind(bytes("simple.doc"), "whatever.bin")).toBe("doc"); expect(await detectFileKind(bytes("Simple.xls"), "x.doc")).toBe("xls");
    expect(await detectFileKind(bytes("testEXCEL_95.xls"))).toBe("xls");
  });
  it("produces editor documents with real marks, links, lists and tables", async () => {
    const d = await importFile(asFile("test2.doc")); expect(d.kind).toBe("doc");
    const marks = new Set<string>(); d.doc.descendants((n) => { n.marks.forEach((m) => marks.add(m.type.name)); }); expect([...marks]).toEqual(expect.arrayContaining(["bold", "italic", "underline"]));
    const l = await importFile(asFile("Lists.doc")); const types = new Set<string>(); l.doc.descendants((n) => { types.add(n.type.name); }); expect([...types]).toEqual(expect.arrayContaining(["heading", "bullet_list", "ordered_list", "list_item"]));
    const h = await importFile(asFile("hyperlink.doc")); expect(h.html).toContain('href="http://testuri.org/"');
    const t = await importFile(asFile("table-merges.doc")); expect(t.html).toMatch(/colspan="3"/);
    const x = await importFile(asFile("26100.xls")); expect(x.kind).toBe("xls"); expect(x.html).toMatch(/colspan="8"/); expect(x.report.issues.map((i) => i.code)).not.toContain("sanitised");
  });
  it("formatting does not change when an imported document is exported and imported again", async () => {
    for (const f of readdirSync(DIR).filter((n) => /\.(doc|xls)$/.test(n) && !/password|Password|Word6|fuzz|colwidth/.test(n))) {
      const first = await importFile(asFile(f)); const again = htmlToImportedDoc(first.html, first.report);
      expect(again.html, f).toBe(first.html);
    }
  });
});

describe("legacy readers are robust against damaged and hostile files", () => {
  const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const run = (fn: (b: Uint8Array) => unknown, b: Uint8Array) => { try { fn(b); } catch (e) { expect(e, String(e)).toBeInstanceOf(ConversionError); } };
  it("random byte flips and truncations only ever produce ConversionError (never RangeError/TypeError) and finish quickly", () => {
    const r = rng(42); const t0 = Date.now();
    for (const [f, fn] of [["simple-table.doc", docToHtml], ["Lists.doc", docToHtml], ["table-merges.doc", docToHtml], ["SimpleWithStyling.xls", xlsToHtml], ["26100.xls", xlsToHtml], ["Formatting.xls", xlsToHtml]] as const) {
      const src = bytes(f);
      for (let i = 0; i < 120; i++) {
        const b = src.slice(); const n = 1 + Math.floor(r() * 12); for (let k = 0; k < n; k++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
        run(fn, i % 5 === 4 ? b.subarray(0, Math.floor(r() * b.length)) : b);
      }
    }
    expect(Date.now() - t0).toBeLessThan(20000);
  });
  it("garbage that is not an OLE file, and an OLE file with no Word/Excel stream, are rejected cleanly", () => {
    expect(() => readCfb(new Uint8Array(1000))).toThrow(ConversionError); expect(() => docToHtml(new Uint8Array(10))).toThrow(ConversionError);
    expect(() => xlsToHtml(bytes("simple.doc"))).toThrow(/does not contain an Excel workbook/); expect(() => docToHtml(bytes("Simple.xls"))).toThrow(/does not contain a Word document/);
  });
});
