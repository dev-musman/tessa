import { describe, it, expect } from "vitest";
import { processClipboard, detectSource, htmlToDoc } from "../src";
import { loadFixture, htmlPayload } from "@dev-usma-07/test-utils";
import { schema } from "@dev-usma-07/schema";
import { DOMParser as PM } from "prosemirror-model";

const parse = (html: string) => PM.fromSchema(schema).parse(new DOMParser().parseFromString(html, "text/html").body);
const collect = (doc: any, type: string, attr: string) => { const o: any[] = []; doc.descendants((n: any) => { if (n.type.name === type) o.push(n.attrs[attr]); }); return o; };
const markVals = (doc: any, attr: string) => { const o: any[] = []; doc.descendants((n: any) => n.marks.forEach((m: any) => { if (m.type.name === "textStyle" && m.attrs[attr]) o.push(m.attrs[attr]); })); return o; };
const run = (f: string) => { const r = processClipboard(htmlPayload(loadFixture(f))); if (r.kind !== "html") throw new Error("no html"); return r; };

describe("source detection", () => {
  it.each([
    ["excel/budget-desktop.html", "excel-desktop"], ["word/report.html", "word-desktop"],
    ["google-docs/doc.html", "google-docs"], ["google-sheets/table.html", "google-sheets"],
  ])("%s -> %s", (f, s) => expect(detectSource(htmlPayload(loadFixture(f))).source).toBe(s));
});

describe("Excel desktop", () => {
  const r = run("excel/budget-desktop.html");
  const doc = parse(r.html);
  it("keeps an editable table with merged header", () => {
    expect(r.report.source).toBe("excel-desktop");
    expect(r.report.preserved["tables"]).toBe(1);
    expect(r.report.preserved["merged-cells"]).toBe(1);
  });
  it("preserves colours, borders, widths, values and formula metadata", () => {
    expect(collect(doc, "table_cell", "background")).toEqual(expect.arrayContaining(["#4472c4", "#ffff00"]));
    expect(collect(doc, "table_cell", "borderTop")).toContain("2.25pt double #C00000".toLowerCase().replace("#c00000", "#C00000"));
    expect(r.html).toContain('data-ue-formula="=B3/B9"');
    expect(r.html).toContain('data-ue-value="1250.5"');
    expect(r.report.preserved["column-widths"]).toBeGreaterThan(0);
    const texts = doc.textContent; expect(texts).toContain("$1,250.50"); expect(texts).toContain("25%");
  });
  it("turns td font formatting into marks and keeps white text", () => {
    expect(r.report.preserved["mark-bold"]).toBeGreaterThan(0); expect(markVals(doc, "color")).toContain("white"); expect(markVals(doc, "fontFamily").join()).toMatch(/Calibri/);
  });
  it("keeps a real Excel copy whose fragment markers sit inside the table", () => {
    const html = loadFixture("excel/statement-follow-up-report.html");
    expect(html.indexOf("<table")).toBeGreaterThan(-1);
    expect(html.indexOf("<table")).toBeLessThan(html.indexOf("<!--StartFragment-->"));
    const pasted = processClipboard(htmlPayload(html, loadFixture("excel/statement-follow-up-report.txt")));
    if (pasted.kind !== "html") throw new Error("no html");
    const reportDoc = parse(pasted.html);
    expect(pasted.report.source).toBe("excel-desktop");
    expect(pasted.report.preserved["tables"]).toBe(1);
    expect(pasted.report.preserved["merged-cells"]).toBe(3);
    expect(reportDoc.textContent).toContain("Statement Follow Up Report");
    expect(reportDoc.textContent).toContain("$5,715.06");
    expect(reportDoc.textContent).toContain("$41,885.74");
    expect(collect(reportDoc, "table_cell", "background")).toEqual(expect.arrayContaining(["#305496", "#002060"]));
    expect(markVals(reportDoc, "color")).toContain("white");
    expect(pasted.report.preserved["cell-borders"]).toBeGreaterThan(0);
  });
  it("rebuilds a table when the clipboard HTML has rows but no table tag", () => {
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet></head><body><tr><td>Item</td><td>Qty</td></tr><tr><td>Cable</td><td>4</td></tr></body></html>`;
    const pasted = processClipboard(htmlPayload(html, "Item\tQty\nCable\t4"));
    if (pasted.kind !== "html") throw new Error("no html");
    expect(pasted.html).toContain("<table");
    expect(parse(pasted.html).textContent).toContain("Cable");
  });
  it("falls back to tab-separated text when spreadsheet HTML lost the table", () => {
    const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=ProgId content=Excel.Sheet></head><body>Item Qty Cable 4</body></html>`;
    const pasted = processClipboard(htmlPayload(html, "Item\tQty\nCable\t4"));
    if (pasted.kind !== "html") throw new Error("no html");
    expect(pasted.report.preserved["tables"]).toBe(1);
    expect(parse(pasted.html).textContent).toContain("Cable");
  });
});

describe("Google Sheets", () => {
  const r = run("google-sheets/table.html");
  it("keeps colours, merged cell, formula metadata", () => {
    expect(r.report.source).toBe("google-sheets");
    expect(r.html).toMatch(/background-color:#ff9900/i); expect(r.html).toMatch(/color:#ff0000/i);
    expect(r.html).toContain('data-ue-formula="=R[-1]C[-1]*2"'); expect(r.report.preserved["merged-cells"]).toBe(1);
  });
});

describe("Google Docs", () => {
  const r = run("google-docs/doc.html");
  const doc = parse(r.html);
  it("keeps heading, marks, link, nested list", () => {
    expect(r.report.preserved["headings"]).toBe(1);
    expect(r.report.preserved["mark-bold"]).toBe(1); expect(r.report.preserved["mark-italic"]).toBe(1); expect(r.report.preserved["mark-underline"]).toBeGreaterThan(0);
    expect(r.html).toMatch(/background-color:#ffff00/i); expect(r.html).toContain('href="https://example.com/"');
    expect(doc.textContent).toContain("Nested");
    expect(r.report.preserved["lists"]).toBe(2);
    expect(r.html).not.toMatch(/docs-internal-guid/);
  });
});

describe("Word desktop", () => {
  const r = run("word/report.html");
  it("rebuilds nested lists from mso-list", () => {
    expect(r.html).toMatch(/<ul[^>]*><li><p[^>]*>First bullet<\/p><ul[^>]*><li><p[^>]*>Nested bullet/);
    expect(r.html).toMatch(/<ol/);
    expect(r.html).not.toMatch(/mso-/);
  });
  it("keeps inline formatting, heading and table formatting", () => {
    expect(r.report.preserved["headings"]).toBe(1);
    expect(r.report.preserved["mark-bold"]).toBe(2); expect(r.report.preserved["mark-italic"]).toBe(1); expect(r.html).toMatch(/color:red/i);
    expect(markVals(parse(r.html), "fontFamily").join()).toMatch(/Times New Roman/);
    expect(r.report.preserved["cell-background"]).toBe(1); expect(r.report.preserved["merged-cells"]).toBe(1);
    expect(collect(parse(r.html), "table_cell", "background")).toContain("#d9e2f3");
  });
  it("reports unavailable local images instead of dropping silently", () => {
    expect(r.report.unavailable.some((n) => n.category === "image")).toBe(true);
    expect(r.html).not.toMatch(/file:/);
  });
});

describe("security", () => {
  const r = run("malicious-inputs/xss.html");
  it("blocks scripts, handlers, javascript: links and unsafe CSS but keeps safe formatting", () => {
    expect(r.html).not.toMatch(/script|onclick|onerror|onload|javascript:|iframe|<svg|url\(|expression|behavior|position/i);
    expect(r.html).toMatch(/color:red/); expect(r.html).toContain('href="https://ok.example/"');
    expect(r.report.preserved["mark-bold"]).toBe(1); expect(r.html).toMatch(/background-color:#00ff00/i);
    expect(r.report.securityRemoved.length).toBeGreaterThan(3);
  });
});

describe("plain text and TSV", () => {
  it("detects TSV as table", () => {
    const r = processClipboard({ html: null, text: "a\tb\n1\t2\n", rtf: null, files: [], types: ["text/plain"] });
    expect(r.kind).toBe("html"); expect(r.kind === "html" && r.report.preserved["tables"]).toBe(1);
  });
  it("detects paragraphs, line breaks, URLs", () => {
    const r = processClipboard({ html: null, text: "one\ntwo https://x.test/a\n\nthree", rtf: null, files: [], types: ["text/plain"] });
    expect(r.kind === "html" && r.html).toBe('<p>one<br>two <a href="https://x.test/a">https://x.test/a</a></p><p>three</p>');
  });
});

describe("paste modes", () => {
  it("match-destination strips colours; no-links unwraps", () => {
    const r = processClipboard(htmlPayload(loadFixture("google-docs/doc.html")), { mode: "match-destination" });
    expect(r.kind === "html" && r.html).not.toMatch(/color:/);
    const r2 = processClipboard(htmlPayload(loadFixture("google-docs/doc.html")), { mode: "no-links" });
    expect(r2.kind === "html" && r2.html).not.toMatch(/<a /);
  });
});

describe("htmlToDoc", () => { it("roundtrips", () => expect(htmlToDoc("<p>x</p>").textContent).toBe("x")); });

describe("collapse toggles", () => {
  it("keeps a +N more button and the hidden values it reveals", () => {
    const r = processClipboard(htmlPayload('<table><tr><td>A. H02.62 B. L70.0 <span style="display:none">C. L20.9 D. L30.0</span> <button type="button" title="C. L20.9 D. L30.0">+2 more</button></td></tr></table>'));
    if (r.kind !== "html") throw new Error("no html");
    expect(r.html).toContain("+2 more");
    expect(r.html).toContain('data-ue-more="C. L20.9 D. L30.0"');
    expect(parse(r.html).textContent).toContain("+2 more");
  });
});

describe("regression: computed rgb() colours (Chrome/Gmail/web pastes)", () => {
  it("keeps the whole rgb() value for text and cell backgrounds", () => {
    const r = processClipboard(htmlPayload('<table><tr><td style="background: rgb(224, 231, 255) none repeat scroll 0% 0%">x</td></tr></table><p style="background-color: rgb(1, 2, 3)"><span style="background-color: rgb(224, 231, 255)">y</span></p>'));
    if (r.kind !== "html") throw new Error("no html");
    const doc = parse(r.html);
    expect(collect(doc, "table_cell", "background")).toEqual(["#e0e7ff"]); expect(markVals(doc, "background")).toEqual(["#e0e7ff"]); expect(collect(doc, "paragraph", "background")).toContain("#010203");
  });
});
