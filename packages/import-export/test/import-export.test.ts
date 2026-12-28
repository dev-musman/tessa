import { describe, it, expect } from "vitest";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import ExcelJS from "exceljs";
import type { Node as PMNode } from "prosemirror-model";
import { htmlToDoc } from "@dev-usma-07/clipboard";
import { toPortableHtml } from "@dev-usma-07/serialization";
import { exportDocx, importDocx, importDocxToHtml, exportXlsx, importXlsx, exportMarkdown, importMarkdown, importFile, detectFileKind, ConversionError, inferNumFmt, createPdfExporter } from "../src";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const RICH = `
<h1>Quarterly report</h1>
<p style="text-align:center;line-height:1.5"><strong>Bold</strong> <em>italic</em> <u>under</u> <s>strike</s> <span style="color:#ff0000;font-size:20px;font-family:Georgia">red big</span> <span style="background-color:#ffff00">marked</span> <a href="https://example.com/x">a link</a> H<sub>2</sub>O x<sup>2</sup></p>
<ul><li><p>one</p><ul><li><p>nested</p></li></ul></li><li><p>two</p></li></ul>
<ol start="3"><li><p>third</p></li><li><p>fourth</p></li></ol>
<blockquote><p>quoted</p></blockquote>
<table style="border-collapse:collapse;width:400px"><tbody>
<tr><th style="background-color:#003366;color:#ffffff">Region</th><th colspan="2" style="background-color:#003366">Sales</th></tr>
<tr><td rowspan="2" style="background-color:#ffeeaa;border-top:2px solid #ff0000;vertical-align:middle">North</td><td style="text-align:right" data-ue-value="1234.5">$1,234.50</td><td>b</td></tr>
<tr><td>c</td><td style="background-color:#e0ffe0">d</td></tr></tbody></table>
<p><img src="${PNG}" alt="pixel" style="width:40px;height:30px"></p>`;

const find = (doc: PMNode, pred: (n: PMNode) => boolean) => { const out: PMNode[] = []; doc.descendants((n) => { if (pred(n)) out.push(n); }); return out; };
const marks = (doc: PMNode, name: string) => find(doc, (n) => n.isText && n.marks.some((m) => m.type.name === name));
const textStyles = (doc: PMNode) => find(doc, (n) => n.isText).flatMap((n) => n.marks.filter((m) => m.type.name === "textStyle").map((m) => m.attrs));

describe("DOCX export", () => {
  it("produces a valid OOXML package with the formatting we put in", async () => {
    const doc = htmlToDoc(RICH);
    const { data, report } = await exportDocx(doc, { title: "T" });
    const files = unzipSync(new Uint8Array(data));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["[Content_Types].xml", "word/document.xml", "word/numbering.xml"]));
    expect(Object.keys(files).some((f) => f.startsWith("word/media/"))).toBe(true);
    const xml = strFromU8(files["word/document.xml"]);
    expect(xml).toContain('w:fill="FFFF00"');           // highlight
    expect(xml).toContain('w:color w:val="FF0000"');   // text colour
    expect(xml).toContain('w:fill="003366"');           // cell background
    expect(xml).toContain("w:gridSpan");
    expect(xml).toContain("w:vMerge");
    expect(xml).toMatch(/w:jc w:val="center"/);
    expect(xml).toMatch(/w:pStyle w:val="Heading1"/);
    expect(report.stats).toMatchObject({ tables: 1, images: 1 });
  });
  it("embeds data-URL images only and reports remote ones instead of fetching them", async () => {
    const doc = htmlToDoc('<p><img src="https://example.com/a.png" alt="remote"></p>');
    let calls = 0;
    const { data, report } = await exportDocx(doc);
    expect(report.issues.map((i) => i.code)).toContain("image-not-embedded");
    expect(Object.keys(unzipSync(new Uint8Array(data))).some((f) => f.startsWith("word/media/"))).toBe(false);
    const withResolver = await exportDocx(doc, { resolveImage: () => { calls++; return { data: Uint8Array.from(atob(PNG.split(",")[1]), (c) => c.charCodeAt(0)), mime: "image/png" }; } });
    expect(calls).toBe(1);
    expect(Object.keys(unzipSync(new Uint8Array(withResolver.data))).some((f) => f.startsWith("word/media/"))).toBe(true);
  });
  it("does not write unsafe link targets", async () => {
    const doc = PMNodeWithLink("javascript:alert(1)");
    const { data, report } = await exportDocx(doc);
    expect(strFromU8(unzipSync(new Uint8Array(data))["word/_rels/document.xml.rels"] ?? new Uint8Array())).not.toContain("javascript");
    expect(report.issues.map((i) => i.code)).toContain("link-unsafe");
  });
});
function PMNodeWithLink(href: string): PMNode {
  const base = htmlToDoc("<p>x</p>");
  const schema = base.type.schema;
  return schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text("click", [schema.marks.link.create({ href })])));
}

describe("DOCX round trip (our exporter -> our importer)", () => {
  it("keeps structure and formatting", async () => {
    const before = htmlToDoc(RICH);
    const { data } = await exportDocx(before);
    const { doc: after, report } = importDocx(data);
    expect(find(after, (n) => n.type.name === "heading")[0].attrs.level).toBe(1);
    expect(find(after, (n) => n.type.name === "heading")[0].textContent).toBe("Quarterly report");
    expect(marks(after, "bold").map((n) => n.text)).toContain("Bold");
    expect(marks(after, "italic").map((n) => n.text)).toContain("italic");
    expect(marks(after, "underline").map((n) => n.text)).toContain("under");
    expect(marks(after, "strike").map((n) => n.text)).toContain("strike");
    expect(marks(after, "sup").length).toBe(1); expect(marks(after, "sub").length).toBe(1);
    expect(marks(after, "link")[0].marks.find((m) => m.type.name === "link")!.attrs.href).toBe("https://example.com/x");
    const ts = textStyles(after);
    expect(ts.some((a) => a.color === "#ff0000")).toBe(true);
    expect(ts.some((a) => a.background === "#ffff00")).toBe(true);
    expect(ts.some((a) => a.fontFamily && /Georgia/.test(a.fontFamily))).toBe(true);
    expect(find(after, (n) => n.type.name === "paragraph").some((p) => p.attrs.align === "center")).toBe(true);
    // lists
    expect(find(after, (n) => n.type.name === "bullet_list").length).toBe(2);          // outer + nested
    const ol = find(after, (n) => n.type.name === "ordered_list")[0]; expect(ol.attrs.order).toBe(3);
    // table: merges, backgrounds, border
    const cells = find(after, (n) => n.type.name === "table_cell" || n.type.name === "table_header");
    expect(cells.find((c) => c.attrs.colspan === 2)).toBeTruthy();
    expect(cells.find((c) => c.attrs.rowspan === 2)?.textContent).toBe("North");
    expect(cells.find((c) => c.attrs.background === "#ffeeaa")).toBeTruthy();
    expect(cells.find((c) => c.attrs.background === "#e0ffe0")).toBeTruthy();
    expect(cells.find((c) => c.attrs.borderTop && /ff0000/i.test(c.attrs.borderTop))).toBeTruthy();
    // image
    const img = find(after, (n) => n.type.name === "image")[0]; expect(img.attrs.src).toMatch(/^data:image\/png;base64,/); expect(img.attrs.alt).toBe("pixel");
    expect(report.issues.filter((i) => i.severity === "warning")).toEqual([]);
  });
});

// A hand-written Word-style package (not produced by our exporter) to test reading of real-world constructs.
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
function makeDocx(body: string, extra: Record<string, string> = {}, bin: Record<string, Uint8Array> = {}) {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`),
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, strToU8(v)])), ...bin,
  };
  return zipSync(files);
}
const STYLES = `<?xml version="1.0"?><w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="2F5496"/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Emph"><w:name w:val="Emphasis"/><w:rPr><w:i/><w:color w:val="C00000"/></w:rPr></w:style></w:styles>`;
const NUMBERING = `<?xml version="1.0"?><w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperRoman"/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

describe("DOCX import of Word-style packages", () => {
  it("resolves styles, run styles, numbering, tracked changes and reports unsupported parts", () => {
    const body = `
<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Section</w:t></w:r></w:p>
<w:p><w:pPr><w:jc w:val="both"/><w:spacing w:before="240" w:after="120" w:line="360" w:lineRule="auto"/><w:ind w:left="720" w:hanging="360"/></w:pPr>
  <w:r><w:rPr><w:b/><w:u w:val="single"/><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">Bold </w:t></w:r>
  <w:r><w:rPr><w:rStyle w:val="Emph"/></w:rPr><w:t>emphasis</w:t></w:r>
  <w:ins w:id="1" w:author="a"><w:r><w:t> inserted</w:t></w:r></w:ins><w:del w:id="2" w:author="a"><w:r><w:delText>deleted</w:delText></w:r></w:del>
  <w:hyperlink w:anchor="bm1"><w:r><w:t> inner</w:t></w:r></w:hyperlink><w:r><w:footnoteReference w:id="2"/></w:r>
  <w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr><w:r><w:t>roman one</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="5"/></w:numPr></w:pPr><w:r><w:t>sub bullet</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr><w:r><w:t>roman two</w:t></w:r></w:p>
<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://example.org/" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>field link</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><wp:docPr id="1" name="c" descr="a chart"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></wp:inline></w:drawing></w:r></w:p>
<w:sectPr/>`;
    const files = { "word/styles.xml": STYLES, "word/numbering.xml": NUMBERING, "word/footnotes.xml": `<?xml version="1.0"?><w:footnotes ${NS}><w:footnote w:id="2"><w:p><w:r><w:t>Note text</w:t></w:r></w:p></w:footnote></w:footnotes>` };
    const { html, report } = importDocxToHtml(makeDocx(body, files));
    expect(html).toMatch(/<h2[^>]*>.*Section/);
    expect(html).toContain("color:#2F5496");            // style-derived colour kept
    expect(html.match(/<h2.*?<\/h2>/)![0]).not.toContain("<strong>");     // heading semantic replaces style bold
    expect(html).not.toContain("font-family:Calibri");   // document default font is the baseline, not inline noise
    expect(html).toContain("text-align:justify");
    expect(html).toContain("margin-left:48px");
    expect(html).toContain("text-indent:-24px");
    expect(html).toContain("line-height:1.5");
    expect(html).toContain("background-color:#FFFF00");
    expect(html).toContain("color:#C00000");              // character style resolved
    expect(html).toContain(" inserted");
    expect(html).not.toContain("deleted");
    expect(html).not.toContain("hidden");
    expect(html).toMatch(/<ol style="list-style-type:upper-roman">/);
    expect(html).toMatch(/<ul>.*sub bullet/);
    expect(html).toContain('<a href="https://example.org/">');
    expect(html).toContain("[chart]");
    const codes = report.issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["tracked-changes", "footnotes", "chart", "internal-link", "hidden-text", "page-layout"]));
    // end to end into the schema
    const { doc } = importDocx(makeDocx(body, files));
    expect(find(doc, (n) => n.type.name === "ordered_list")[0].attrs.listStyle).toBe("upper-roman");
    expect(find(doc, (n) => n.type.name === "heading")[0].attrs.level).toBe(2);
  });
  it("imports tables: merged cells, shading, borders from tblBorders and table style", () => {
    const tbl = `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr>
<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:shd w:val="clear" w:fill="D9E2F3"/></w:tcPr><w:p><w:r><w:t>Head</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="16" w:color="FF0000"/></w:tcBorders></w:tcPr><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const styles = `<?xml version="1.0"?><w:styles ${NS}><w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="auto"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr></w:style></w:styles>`;
    const { doc } = importDocx(makeDocx(tbl, { "word/styles.xml": styles }));
    const cells = find(doc, (n) => /^table_(cell|header)$/.test(n.type.name));
    expect(cells.find((c) => c.attrs.colspan === 2)?.attrs.background).toBe("#d9e2f3");
    expect(cells.find((c) => c.attrs.colspan === 2)?.type.name).toBe("table_header");
    const a = cells.find((c) => c.textContent === "A")!; expect(a.attrs.rowspan).toBe(2); expect(a.attrs.vAlign).toBe("middle");
    expect(a.attrs.borderLeft).toMatch(/solid/);
    expect(cells.find((c) => c.textContent === "C")!.attrs.borderBottom).toMatch(/ff0000/i);
  });
  it("embeds raster images from the package and reports unsupported formats", () => {
    const png = Uint8Array.from(atob(PNG.split(",")[1]), (c) => c.charCodeAt(0));
    const draw = (id: string) => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="190500" cy="95250"/><wp:docPr id="1" name="p" descr="alt text"/><a:graphic><a:graphicData uri="x"><a:pic><a:blipFill><a:blip r:embed="${id}"/></a:blipFill></a:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="media/a.png"/><Relationship Id="rId2" Type="x" Target="media/b.emf"/></Relationships>`;
    const r = importDocxToHtml(makeDocx(draw("rId1") + draw("rId2"), { "word/_rels/document.xml.rels": rels }, { "word/media/a.png": png, "word/media/b.emf": new Uint8Array([1, 2, 3]) }));
    expect(r.html).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="alt text" style="width:20px;height:10px">/);
    expect(r.report.issues.map((i) => i.code)).toContain("image-format:emf");
  });
  it("neutralises hostile content: script text, javascript: links, event-handler-like text", () => {
    const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="x" Target="javascript:alert(1)" TargetMode="External"/></Relationships>`;
    const body = `<w:p><w:hyperlink r:id="rId9"><w:r><w:t>click</w:t></w:r></w:hyperlink><w:r><w:t>&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(2)&lt;/script&gt;</w:t></w:r></w:p>`;
    const { doc, html, report } = importDocx(makeDocx(body, { "word/_rels/document.xml.rels": rels }));
    expect(html).not.toMatch(/javascript:/i);
    expect(toPortableHtml(doc)).not.toMatch(/<script|<img[^>]*onerror/i);
    expect(doc.textContent).toContain("<script>alert(2)</script>");   // kept as inert text
    expect(report.issues.map((i) => i.code)).toContain("link-unsafe");
  });
  it("refuses malformed, DOCTYPE-bearing, oversized and bomb-like files", () => {
    expect(() => importDocxToHtml(strToU8("not a zip"))).toThrowError(ConversionError);
    expect(() => importDocxToHtml(zipSync({ "x.txt": strToU8("hi") }))).toThrowError(/not a Word document/);
    const withDoctype = zipSync({ "word/document.xml": strToU8('<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY a "aaaa">]><w:document xmlns:w="x"><w:body/></w:document>') });
    expect(() => importDocxToHtml(withDoctype)).toThrowError(/DOCTYPE/);
    expect(() => importDocxToHtml(makeDocx("<w:p/>"), { maxInputBytes: 10 })).toThrowError(/larger than/);
    const bomb = zipSync({ "word/document.xml": new Uint8Array(210 * 1024 * 1024) });  // compresses to ~200 KB, expands past the cap
    expect(bomb.length).toBeLessThan(2_000_000);
    expect(() => importDocxToHtml(bomb)).toThrowError(/zip bomb|expands/);
  });
});

describe("XLSX", () => {
  const SHEET = `<table style="border-collapse:collapse"><tbody>
<tr><th style="background-color:#003366;color:#ffffff;width:140px">Item</th><th>Amount</th><th>Rate</th></tr>
<tr><td><p><strong>Widget</strong></p></td><td data-ue-value="1234.5" style="text-align:right;background-color:#ffeeaa"><p>$1,234.50</p></td><td data-ue-value="0.075"><p>7.5%</p></td></tr>
<tr><td colspan="2" style="border-bottom:2px solid #ff0000"><p>merged</p></td><td data-ue-formula="=B2*C2" data-ue-value="92.5875"><p>92.59</p></td></tr></tbody></table>`;
  it("round trips values, formulas, merges, fills, borders, number formats", async () => {
    const before = htmlToDoc(SHEET);
    const { data, report } = await exportXlsx(before);
    expect(report.stats).toMatchObject({ sheets: 1, merges: 1, formulas: 1 });
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(data);
    const ws = wb.worksheets[0];
    expect(ws.getCell("B2").value).toBe(1234.5);
    expect(ws.getCell("B2").numFmt).toBe('"$"#,##0.00');
    expect(ws.getCell("C2").numFmt).toBe("0.0%");
    expect((ws.getCell("B2").fill as any).fgColor.argb).toBe("FFFFEEAA");
    expect((ws.getCell("C3").value as any).formula).toBe("B2*C2");
    expect(ws.getCell("A2").font?.bold).toBe(true);
    expect(ws.getCell("A3").isMerged).toBe(true);
    const { doc: after, report: ir } = await importXlsx(data);
    const cells = find(after, (n) => /^table_(cell|header)$/.test(n.type.name));
    const amount = cells.find((c) => c.textContent === "$1,234.50")!; expect(amount.attrs.background).toBe("#ffeeaa"); expect(amount.attrs.rawValue).toBe("1234.5");
    expect(cells.find((c) => c.textContent === "7.5%")).toBeTruthy();
    const f = cells.find((c) => c.attrs.formula)!; expect(f.attrs.formula).toBe("=B2*C2");
    expect(cells.find((c) => c.attrs.colspan === 2)?.attrs.borderBottom).toMatch(/ff0000/i);
    expect(cells.find((c) => c.textContent === "Widget")!.textContent).toBe("Widget");
    expect(ir.stats.cells).toBeGreaterThan(5);
  });
  it("names sheets from headings, reports non-table content, handles no tables", async () => {
    const doc = htmlToDoc("<h2>Q1: Sales/EU</h2><table><tbody><tr><td><p>1</p></td></tr></tbody></table><p>text</p>");
    const { data, report } = await exportXlsx(doc);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(data);
    expect(wb.worksheets[0].name).toBe("Q1 Sales EU");
    expect(report.issues.map((i) => i.code)).toContain("non-table-content");
    const none = await exportXlsx(htmlToDoc("<p>only text</p>"));
    expect(none.report.issues.map((i) => i.code)).toContain("no-tables");
  });
  it("imports a workbook authored elsewhere: dates, hidden columns, theme colours, multiple sheets", async () => {
    const wb = new ExcelJS.Workbook();
    const s1 = wb.addWorksheet("Data");
    s1.addRow(["When", "Hidden", "Pct"]); s1.addRow([new Date(Date.UTC(2024, 2, 5)), "secret", 0.256]);
    s1.getCell("C2").numFmt = "0.0%"; s1.getColumn(2).hidden = true;
    s1.getCell("A1").font = { bold: true, color: { argb: "FF0000FF" } };
    s1.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { theme: 4 } } as any;
    wb.addWorksheet("Other").addRow(["x"]);
    const buf = await wb.xlsx.writeBuffer();
    const r = await importXlsx(buf as ArrayBuffer);
    expect(r.doc.textContent).toContain("2024-03-05");
    expect(r.doc.textContent).toContain("25.6%");
    expect(r.doc.textContent).not.toContain("secret");
    expect(find(r.doc, (n) => /^table_/.test(n.type.name) && n.textContent === "When" && !!n.attrs.background)[0].attrs.background).toMatch(/^#4[0-9a-f]{5}$/); // theme accent 1 is resolved to a real colour
    expect(find(r.doc, (n) => n.type.name === "heading").map((h) => h.textContent)).toEqual(["Data", "Other"]);
    expect(r.report.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["hidden-columns", "sheet-features"]));
  });
  it("enforces the cell limit and rejects non-xlsx input", async () => {
    await expect(importXlsx(strToU8("nope"))).rejects.toBeInstanceOf(ConversionError);
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Big"); ws.getCell("Z100").value = 1;
    await expect((async () => { const { importXlsxToHtml } = await import("../src"); return importXlsxToHtml(await wb.xlsx.writeBuffer() as ArrayBuffer, { maxCells: 100 }); })()).rejects.toThrowError(/more than 100 cells/);
  });
  it("infers number formats from displayed text", () => {
    expect(inferNumFmt("$1,234.50", 1234.5)).toBe('"$"#,##0.00');
    expect(inferNumFmt("12%", 0.12)).toBe("0%");
    expect(inferNumFmt("1,000", 1000)).toBe("#,##0");
    expect(inferNumFmt("3", 3)).toBeNull();
  });
});

describe("Markdown", () => {
  it("exports headings, marks, lists, code, quotes, links, simple tables; reports lost formatting", () => {
    const doc = htmlToDoc(`<h2>Title</h2><p><strong>b</strong> <em>i</em> <s>s</s> <code>c</code> <a href="https://e.com/a b">l</a> <span style="color:#f00">red</span> * _ [x]</p>
<ul><li><p>a</p><ul><li><p>a1</p></li></ul></li></ul><ol start="2"><li><p>two</p></li></ol><blockquote><p>q</p></blockquote><pre>code\nline</pre><hr>
<table><tbody><tr><th>H1</th><th>H2</th></tr><tr><td>1</td><td>a|b</td></tr></tbody></table>`);
    const { markdown, report } = exportMarkdown(doc);
    expect(markdown).toContain("## Title");
    expect(markdown).toContain("**b** *i* ~~s~~ `c` [l](https://e.com/a%20b)");
    expect(markdown).toContain("\\* \\_ \\[x\\]");
    expect(markdown).toContain("- a\n  - a1");
    expect(markdown).toContain("2. two");
    expect(markdown).toContain("> q");
    expect(markdown).toContain("```\ncode\nline\n```");
    expect(markdown).toContain("| H1 | H2 |\n| --- | --- |\n| 1 | a\\|b |");
    expect(report.issues.find((i) => i.code === "formatting-not-in-markdown")?.message).toMatch(/colour/);
  });
  it("falls back to an HTML table for merged cells", () => {
    const { markdown, report } = exportMarkdown(htmlToDoc('<table><tbody><tr><td colspan="2">x</td></tr><tr><td>a</td><td>b</td></tr></tbody></table>'));
    expect(markdown).toContain("<table>"); expect(report.issues.map((i) => i.code)).toContain("table-as-html");
  });
  it("imports GFM and strips active content via the pipeline", () => {
    const r = importMarkdown("# Hi\n\n- [ ] task\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(2)>");
    expect(find(r.doc, (n) => n.type.name === "heading")[0].textContent).toBe("Hi");
    expect(find(r.doc, (n) => n.type.name === "table").length).toBe(1);
    expect(r.html).not.toMatch(/<script|javascript:|onerror/i);
    expect(r.report.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["raw-html", "sanitised"]));
  });
});

describe("file detection and PDF exporter", () => {
  it("detects by content, not by extension", async () => {
    const d = (await exportDocx(htmlToDoc("<p>x</p>"))).data;
    const x = (await exportXlsx(htmlToDoc("<table><tbody><tr><td><p>1</p></td></tr></tbody></table>"))).data;
    expect(await detectFileKind(d, "whatever.bin")).toBe("docx");
    expect(await detectFileKind(x, "report.docx")).toBe("xlsx");
    expect(await detectFileKind(new TextEncoder().encode("# hi"), "n.md")).toBe("markdown");
    expect(await detectFileKind(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), "old.doc")).toBe("unknown");
  });
  it("importFile dispatches and rejects unreadable files with a clear error", async () => {
    const d = (await exportDocx(htmlToDoc("<h1>Hello</h1>"))).data;
    const r = await importFile({ name: "a.docx", arrayBuffer: async () => d });
    expect(r.kind).toBe("docx"); expect(r.doc.textContent).toBe("Hello");
    const t = await importFile({ name: "a.txt", arrayBuffer: async () => new TextEncoder().encode("one\n\n<b>two</b>").buffer as ArrayBuffer });
    expect(t.doc.childCount).toBe(2); expect(t.doc.textContent).toContain("<b>two</b>");
    await expect(importFile({ name: "old.doc", arrayBuffer: async () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]).buffer as ArrayBuffer })).rejects.toThrowError(/Unsupported file type/); // a truncated OLE header is not a readable .doc
  });
  it("PDF exporter posts only when called and validates the response type", async () => {
    let sent: any = null;
    const ok = createPdfExporter({ endpoint: "/pdf", headers: () => ({ authorization: "t" }), fetch: (async (_u: string, init: any) => { sent = init; return new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } }); }) as any });
    expect(sent).toBeNull();
    const buf = await ok("<p>x</p>"); expect(new Uint8Array(buf)[1]).toBe(80);
    expect(sent.headers.authorization).toBe("t"); expect(JSON.parse(sent.body).html).toBe("<p>x</p>");
    const bad = createPdfExporter({ endpoint: "/pdf", fetch: (async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })) as any });
    await expect(bad("<p/>")).rejects.toBeInstanceOf(ConversionError);
  });
});

describe("DOCX table fidelity details", () => {
  it("does not invent borders or header rows, and keeps percentage widths", async () => {
    const before = htmlToDoc('<table style="width:50%"><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table><p>after</p>');
    const { data } = await exportDocx(before);
    const { doc } = importDocx(data);
    const cells = find(doc, (n) => /^table_(cell|header)$/.test(n.type.name));
    expect(cells.every((c) => c.type.name === "table_cell")).toBe(true);
    expect(cells.every((c) => !c.attrs.borderTop && !c.attrs.borderLeft)).toBe(true);
    expect(find(doc, (n) => n.type.name === "table")[0].attrs.width).toBe("50%");
    expect(find(doc, (n) => n.type.name === "paragraph").map((p) => p.textContent)).toEqual(["a", "b", "after"]);
  });
});
