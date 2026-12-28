import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import type { Node as PMNode } from "prosemirror-model";
import { exportXlsx, exportCsv, parseCsv, importCsv, importFile, htmlToImportedDoc, importXlsx } from "../src";

const toDoc = (html: string) => htmlToImportedDoc(html, { format: "html", direction: "import", issues: [], stats: {} }).doc;
const table = (...cells: string[]) => toDoc(`<table><tbody><tr>${cells.join("")}</tr></tbody></table>`);
const open = async (doc: PMNode) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await exportXlsx(doc)).data); return wb; };
const sheet = async (doc: PMNode) => (await open(doc)).worksheets[0];
const save = async (wb: ExcelJS.Workbook) => (await wb.xlsx.writeBuffer()) as ArrayBuffer;
const codes = (r: { report: { issues: { code: string }[] } }) => r.report.issues.map((i) => i.code);
const cells = (d: PMNode) => { const o: PMNode[] = []; d.descendants((n) => { if (/^table_(cell|header)$/.test(n.type.name)) o.push(n); }); return o; };
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("XLSX export writes what the user sees", () => {
  it("an edited number replaces the imported value; an untouched one keeps full precision", async () => {
    const ws = await sheet(table(`<td data-ue-value="1234.5"><p>$2,000.00</p></td>`, `<td data-ue-value="92.5875"><p>92.59</p></td>`, `<td data-ue-value="5"><p>cancelled</p></td>`, `<td data-ue-value="5"><p></p></td>`, `<td data-ue-value="-1234"><p>(1,234)</p></td>`, `<td data-ue-value="1234.5"><p>1.234,50 €</p></td>`));
    expect(["A1", "B1", "C1", "D1", "E1", "F1"].map((a) => ws.getCell(a).value)).toEqual([2000, 92.5875, "cancelled", null, -1234, 1234.5]);
    expect(ws.getCell("E1").numFmt).toBe("#,##0;(#,##0)");
  });
  it("numbers typed into a table are numbers in Excel; identifiers stay text", async () => {
    const ws = await sheet(table("<td><p>42</p></td>", "<td><p>-1,250.75</p></td>", "<td><p>15%</p></td>", "<td><p>007</p></td>", "<td><p>4111111111111111</p></td>", "<td><p>+92 300 1234567</p></td>", "<td><p>2024-03-05</p></td>", "<td><p>=1+1</p></td>"));
    expect(["A1", "B1", "C1", "D1", "E1", "F1", "H1"].map((a) => ws.getCell(a).value)).toEqual([42, -1250.75, 0.15, "007", "4111111111111111", "+92 300 1234567", "=1+1"]);
    expect((ws.getCell("G1").value as Date).toISOString()).toContain("2024-03-05");
  });
  it("keeps formulas until the cell is typed over, and asks Excel to recalculate", async () => {
    const d = table(`<td data-ue-formula="=B9*2" data-ue-value="10"><p>10</p></td>`, `<td data-ue-formula="=B9*2" data-ue-value="10"><p>12</p></td>`, `<td data-ue-formula='=IF(B9,"yes","no")' data-ue-value="yes"><p>yes</p></td>`);
    const wb = await open(d); const ws = wb.worksheets[0];
    expect((ws.getCell("A1").value as any).formula).toBe("B9*2"); expect(ws.getCell("B1").value).toBe(12); expect((ws.getCell("C1").value as any).result).toBe("yes");
    expect(codes(await exportXlsx(d))).toEqual(expect.arrayContaining(["formula-overwritten", "formula-references"]));
    const { unzipSync, strFromU8 } = await import("fflate");
    expect(strFromU8(unzipSync(new Uint8Array((await exportXlsx(d)).data))["xl/workbook.xml"])).toContain('fullCalcOnLoad="1"');
  });
  it("carries links, number fonts, header bold and embedded pictures", async () => {
    const wb = await open(table(`<th><p>Head</p></th>`, `<td><p><a href="https://example.com/">site</a></p></td>`, `<td><p><strong>7</strong></p></td>`, `<td><p><img src="${PNG}" style="width:40px;height:30px"></p></td>`)); const ws = wb.worksheets[0];
    expect(ws.getCell("A1").font.bold).toBe(true); expect(ws.getCell("B1").value).toMatchObject({ text: "site", hyperlink: "https://example.com/" });
    expect(ws.getCell("C1").value).toBe(7); expect(ws.getCell("C1").font.bold).toBe(true);
    expect(ws.getImages()).toHaveLength(1); expect(ws.getImages()[0].range.tl.nativeCol).toBe(3);
  });
});

describe("XLSX import", () => {
  it("shared formulas keep their own formula text", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("S");
    ws.getCell("A1").value = 1; ws.getCell("A2").value = 2;
    ws.fillFormula("B1:B2", "A1*2", [2, 4]);
    const { html } = await importXlsx(await save(wb));
    expect(html).toContain('data-ue-formula="=A1*2"');
    expect(html).toContain('data-ue-formula="=A2*2"');
  });
  it("links, rich text, theme colours, formatted formula results and pictures come through", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("S");
    ws.getCell("A1").value = { text: "site", hyperlink: "https://example.com/" };
    ws.getCell("B1").value = { richText: [{ text: "plain " }, { text: "bold", font: { bold: true } }] };
    ws.getCell("C1").value = { formula: "1/4", result: 0.25 }; ws.getCell("C1").numFmt = "0.0%";
    ws.getCell("D1").value = "x"; ws.getCell("D1").fill = { type: "pattern", pattern: "solid", fgColor: { theme: 0, tint: -0.25 } as any };
    ws.getCell("E1").value = { text: "bad", hyperlink: "javascript:alert(1)" };
    ws.addImage(wb.addImage({ base64: PNG, extension: "png" }), { tl: { col: 0, row: 0 }, ext: { width: 40, height: 30 } });
    const r = await importXlsx(await save(wb));
    expect(r.html).toContain('href="https://example.com/"'); expect(r.html).toMatch(/plain <strong>bold<\/strong>/); expect(r.html).toContain("25.0%");
    expect(cells(r.doc)[3].attrs.background).toBe("#bfbfbf"); expect(r.html).not.toContain("javascript:"); expect(r.html).toContain('<img src="data:image/png'); expect(codes(r)).not.toContain("theme-colour");
  });
  it("dates show as displayed and go back to Excel as dates", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("S"); const when = new Date(Date.UTC(2024, 2, 5));
    ["dd/mm/yyyy", "d-mmm-yy", "mm-dd-yy"].forEach((f, i) => { ws.getCell(1, i + 1).value = when; ws.getCell(1, i + 1).numFmt = f; });
    const r = await importXlsx(await save(wb));
    expect(cells(r.doc).map((c) => c.textContent)).toEqual(["05/03/2024", "5-Mar-24", "2024-03-05"]);
    const back = await sheet(r.doc); for (const a of ["A1", "B1", "C1"]) expect((back.getCell(a).value as Date).getTime()).toBe(when.getTime());
  });
  it("hidden rows drop out without stretching merges or leaving wrong formulas", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("S");
    ws.getCell("A1").value = "m"; ws.mergeCells("A1:A3"); ws.getRow(2).hidden = true;
    ws.getCell("B4").value = 3; ws.getCell("C4").value = { formula: "B4*2", result: 6 };
    const r = await importXlsx(await save(wb));
    expect(cells(r.doc)[0].attrs.rowspan).toBe(2); expect(r.html).not.toContain("data-ue-formula"); expect(codes(r)).toContain("formulas-values"); expect(r.doc.textContent).toContain("6");
  });
  it("import → export → import is stable", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("S");
    ws.addRow(["Item", "Qty", "Price", "Total"]); ws.addRow(["Pen", 3, 1.5, { formula: "B2*C2", result: 4.5 }]); ws.getCell("C2").numFmt = '"$"#,##0.00'; ws.getRow(1).font = { bold: true, color: { argb: "FFFF0000" } };
    const a = await importXlsx(await save(wb)); const b = await importXlsx((await exportXlsx(a.doc)).data);
    expect(cells(b.doc).map((c) => [c.textContent, c.attrs.rawValue, c.attrs.formula])).toEqual(cells(a.doc).map((c) => [c.textContent, c.attrs.rawValue, c.attrs.formula]));
  });
});

describe("CSV", () => {
  it("parses quotes, line breaks, delimiters and sep=", () => {
    expect(parseCsv('a,"b ""q"", c","x\ny"\r\n1,,3')).toEqual([["a", 'b "q", c', "x\ny"], ["1", "", "3"]]);
    expect(parseCsv("a;b,c;d\n1;2;3\n")).toEqual([["a", "b,c", "d"], ["1", "2", "3"]]);
    expect(parseCsv("sep=|\na|b")).toEqual([["a", "b"]]); expect(parseCsv("a\tb")).toEqual([["a", "b"]]); expect(parseCsv("")).toEqual([]);
  });
  it("detects the encoding, pads short rows, and is imported by file name", async () => {
    const enc = (b: number[]) => ({ name: "data.csv", arrayBuffer: async () => new Uint8Array(b).buffer as ArrayBuffer });
    expect((await importFile(enc([0x63, 0x61, 0x66, 0xe9, 0x2c, 0x31]))).doc.textContent).toBe("café1"); // Windows-1252
    expect((await importFile(enc([0xff, 0xfe, 0x41, 0, 0x2c, 0, 0x42, 0]))).doc.textContent).toBe("AB"); // UTF-16LE
    expect(cells(importCsv("a,b\nc").doc)).toHaveLength(4);
  });
  it("exports with quoting, a BOM, and guards against formula injection", () => {
    const r = exportCsv(table("<td><p>a, b</p></td>", '<td><p>say "hi"</p></td>', "<td><p>=HYPERLINK(1)</p></td>", "<td><p>-5</p></td>", "<td><p>+92 300 1</p></td>"));
    expect(r.csv).toBe(`\ufeff"a, b","say ""hi""",'=HYPERLINK(1),-5,+92 300 1\r\n`); expect(codes(r)).toContain("formula-guard");
    expect(codes(exportCsv(toDoc("<p>x</p>")))).toContain("no-tables");
  });
});
