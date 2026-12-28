import { describe, it, expect } from "vitest";
import { pdfToHtml } from "../src/pdf-import";
import { htmlToImportedDoc, importFile } from "../src";
import { makePdf, type PdfPage } from "./pdf-gen";

const imp = async (pages: PdfPage[]) => pdfToHtml(makePdf(pages));
const para = "Left body line that goes quite long across the page to define the margins of this text";
const body = (y: number) => ({ y, runs: "Ordinary body text that gives the document a normal font size to compare headings against." });

describe("PDF import — formatting, structure and links", () => {
  it("bold, italic and bold-italic come from the real font, with spaces kept outside the tags", async () => {
    const { html, report } = await imp([{ lines: [{ y: 700, runs: [{ text: "Plain " }, { text: "bold", font: "B" }, { text: " and " }, { text: "italic", font: "I" }, { text: " and " }, { text: "both", font: "BI" }, { text: " end." }] }] }]);
    expect(html).toBe("<p>Plain <strong>bold</strong> and <em>italic</em> and <strong><em>both</em></strong> end.</p>");
    expect(report.stats.boldRuns).toBe(2); expect(report.stats.italicRuns).toBe(2);
  });
  it("link annotations become links on just the linked words; unsafe schemes are never emitted", async () => {
    const a = await imp([{ lines: [{ y: 700, runs: "Visit our site now" }], links: [{ rect: [96, 696, 138, 712], url: "https://example.com/a?b=1&c=2" }] }]);
    expect(a.html).toMatch(/Visit <a href="https:\/\/example\.com\/a\?b=1&amp;c=2">our site<\/a>(?: now)?/); expect(a.report.stats.links).toBe(1);
    const evil = await imp([{ lines: [{ y: 700, runs: "click here please" }], links: [{ rect: [60, 690, 400, 720], url: "javascript:alert(1)" }] }]);
    expect(evil.html).not.toMatch(/javascript:|<a /i); expect(evil.html).toContain("click here please");
  });
  it("bullet and numbered lists, nesting, wrapped list items, and a switch from bullets to numbers", async () => {
    const { html } = await imp([{ lines: [{ y: 700, runs: "Intro." }, { y: 670, x: 90, runs: "- first item" }, { y: 655, x: 90, runs: "- second item" }, { y: 640, x: 110, runs: "- nested item" }, { y: 625, x: 90, runs: "- third item that is long" }, { y: 610, x: 104, runs: "and wraps here" }, { y: 580, x: 90, runs: "1. one" }, { y: 565, x: 90, runs: "2. two" }, { y: 530, runs: "Tail." }] }]);
    expect(html).toBe("<p>Intro.</p><ul><li>first item</li><li>second item<ul><li>nested item</li></ul></li><li>third item that is long and wraps here</li></ul><ol><li>one</li><li>two</li></ol><p>Tail.</p>");
  });
  it("tables are rebuilt from columns that line up, keeping bold header cells", async () => {
    const row = (y: number, a: string, b: string, c: string, f: "R" | "B" = "R") => [{ y, x: 72, runs: [{ text: a, font: f }] }, { y, x: 220, runs: [{ text: b, font: f }] }, { y, x: 360, runs: [{ text: c, font: f }] }];
    const { html, report } = await imp([{ lines: [{ y: 700, runs: "Before." }, ...row(660, "Name", "Qty", "Price", "B"), ...row(645, "Apple", "3", "1.20"), ...row(630, "Pear", "10", "0.80"), { y: 590, runs: "After." }] }]);
    expect(html).toBe('<p>Before.</p><table style="border-collapse:collapse"><tbody><tr><td><p><strong>Name</strong></p></td><td><p><strong>Qty</strong></p></td><td><p><strong>Price</strong></p></td></tr><tr><td><p>Apple</p></td><td><p>3</p></td><td><p>1.20</p></td></tr><tr><td><p>Pear</p></td><td><p>10</p></td><td><p>0.80</p></td></tr></tbody></table><p>After.</p>');
    expect(report.stats.tables).toBe(1); expect(report.issues.map((i) => i.code)).toContain("pdf-tables");
  });
  it("a single line with a wide gap is not mistaken for a table", async () => {
    const { html } = await imp([{ lines: [{ y: 700, x: 72, runs: "Chapter title" }, { y: 700, x: 480, runs: "Page 3" }, { y: 650, runs: "Body text follows." }] }]);
    expect(html).not.toContain("<table"); expect(html).toContain("Chapter title"); expect(html).toContain("Page 3");
  });
  it("centred and right-aligned lines keep their alignment; left text stays unstyled", async () => {
    const { html } = await imp([{ lines: [{ y: 720, runs: para }, { y: 705, runs: para }, { y: 650, x: 284, runs: "Centered" }, { y: 600, x: 456, runs: "Right edge" }, { y: 560, runs: para }, { y: 545, runs: para }] }]);
    expect(html).toContain('<p style="text-align:center">Centered</p>'); expect(html).toContain('<p style="text-align:right">Right edge</p>'); expect(html).toContain(`<p>${para} ${para}</p>`);
  });
  it("headings follow font size; first-line indents start new paragraphs; page-spanning paragraphs are joined", async () => {
    const lines = (p: PdfPage[]) => imp(p);
    const h = await lines([{ lines: [{ y: 720, size: 28, runs: "Big Title" }, { y: 690, size: 20, runs: "Section" }, body(660), body(646), body(632), body(618)] }]); expect(h.html).toMatch(/^<h1>Big Title<\/h1><h2>Section<\/h2><p>Ordinary body text/); expect(h.report.stats.headings).toBe(2);
    const ind = await lines([{ lines: [{ y: 700, x: 90, runs: para }, { y: 686, x: 72, runs: para }, { y: 672, x: 72, runs: "ends here." }, { y: 658, x: 90, runs: "A new indented paragraph begins" }, { y: 644, x: 72, runs: "and continues." }] }]); expect(ind.html).toBe(`<p>${para} ${para} ends here.</p><p>A new indented paragraph begins and continues.</p>`);
    const span = await lines([{ lines: [{ y: 100, runs: "A sentence that is cut by the page" }] }, { lines: [{ y: 700, runs: "break and then goes on." }] }]); expect(span.html).toBe("<p>A sentence that is cut by the page break and then goes on.</p>");
    const sep = await lines([{ lines: [{ y: 100, runs: "Finished sentence." }] }, { lines: [{ y: 700, runs: "A new paragraph." }] }]); expect(sep.html).toBe("<p>Finished sentence.</p><p>A new paragraph.</p>");
  });
  it("two-column pages are read column by column", async () => {
    const L = (k: number) => `Left column sentence number ${k} has enough words`, R = (k: number) => `Right column sentence number ${k} has enough words`;
    const { html, report } = await imp([{ lines: [...Array.from({ length: 8 }, (_, k) => ({ y: 700 - k * 14, x: 60, runs: L(k) })), ...Array.from({ length: 8 }, (_, k) => ({ y: 700 - k * 14, x: 330, runs: R(k) }))] }]);
    const text = html.replace(/<[^>]+>/g, " "); expect(text.indexOf(L(7))).toBeLessThan(text.indexOf(R(0))); expect(report.issues.map((i) => i.code)).toContain("pdf-columns");
  });
  it("images are counted and reported (not silently dropped)", async () => {
    const r = await imp([{ lines: [{ y: 700, runs: "A page with a picture" }], image: true }]);
    expect(r.html).toContain("A page with a picture"); expect(r.report.issues.map((i) => i.code)).toContain("pdf-images");
  });
  it("escapes markup in PDF text and is stable when re-imported (formatting does not drift)", async () => {
    const r = await imp([{ lines: [{ y: 700, runs: "<img src=x onerror=alert(1)> & <b>" }, { y: 650, runs: [{ text: "keep ", font: "B" }, { text: "this", font: "I" }] }, { y: 600, x: 90, runs: "- item" }] }]);
    expect(r.html).not.toMatch(/<img|<b>/); expect(r.html).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; &lt;b&gt;");
    const f = await importFile({ name: "x.pdf", arrayBuffer: async () => makePdf([{ lines: [{ y: 700, runs: [{ text: "keep ", font: "B" }, { text: "this", font: "I" }] }, { y: 640, x: 90, runs: "- item" }] }]).buffer as ArrayBuffer });
    expect(f.kind).toBe("pdf"); expect(htmlToImportedDoc(f.html, f.report).html).toBe(f.html);
    const marks = new Set<string>(); f.doc.descendants((n) => { n.marks.forEach((m) => marks.add(m.type.name)); }); expect([...marks]).toEqual(expect.arrayContaining(["bold", "italic"]));
  });
  it("encrypted/corrupt PDFs fail cleanly; scanned pages warn", async () => {
    await expect(pdfToHtml(new TextEncoder().encode("%PDF-1.4 nope"))).rejects.toMatchObject({ code: "INVALID_FILE" });
    expect((await imp([{ lines: [] }])).report.issues.map((i) => i.code)).toContain("pdf-no-text");
  });
});
