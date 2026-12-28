import { describe, it, expect } from "vitest";
import { rtfToHtml, importRtf, importFile, detectFileKind, ConversionError } from "../src";
import { pdfToHtml } from "../src/pdf-import";

const rtf = (body: string, head = "") => `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Arial;}{\\f1\\fmodern Courier New;}}{\\colortbl;\\red255\\green0\\blue0;\\red0\\green128\\blue0;}${head}${body}}`;

describe("RTF import", () => {
  it("character formatting, colours, fonts, sizes, alignment", () => {
    const { html } = rtfToHtml(rtf("\\pard\\qc {\\b Bold} and {\\i italic} and {\\ul under} {\\strike gone} {\\super up}{\\sub dn}\\par \\pard {\\cf1 red} {\\highlight2 hl} {\\f1\\fs48 big mono}\\par"));
    expect(html).toContain("<p style=\"text-align:center\">"); expect(html).toContain("<strong>Bold</strong>"); expect(html).toContain("<em>italic</em>"); expect(html).toContain("<u>under</u>"); expect(html).toContain("<s>gone</s>"); expect(html).toContain("<sup>up</sup>"); expect(html).toContain("<sub>dn</sub>");
    expect(html).toContain("color:#ff0000"); expect(html).toContain("background-color:#008000"); expect(html).toContain("font-family:'Courier New'"); expect(html).toContain("font-size:32px");
  });
  it("escapes: hex code page, unicode with fallback, specials, and HTML metacharacters are escaped", () => {
    const { html } = rtfToHtml(rtf("caf\\'e9 \\u8364?uro \\u-10179?\\u-8704? \\{x\\} <b>&</b>\\emdash\\tab\\line z\\par"));
    expect(html).toContain("café"); expect(html).toContain("€uro"); expect(html).toContain("{x}"); expect(html).toContain("&lt;b&gt;&amp;&lt;/b&gt;"); expect(html).toContain("—"); expect(html).toContain("<br>"); expect(html).not.toContain("<b>");
  });
  it("tables become real tables", () => {
    const { html, report } = rtfToHtml(rtf("\\trowd\\cellx3000\\cellx6000\\intbl A1\\cell B1\\cell\\row\\trowd\\cellx3000\\cellx6000\\intbl A2\\cell B2\\cell\\row\\pard After\\par"));
    expect(html).toMatch(/<table><tbody><tr><td><p>A1<\/p><\/td><td><p>B1<\/p><\/td><\/tr><tr><td><p>A2<\/p><\/td><td><p>B2<\/p><\/td><\/tr><\/tbody><\/table><p>After<\/p>/); expect(report.stats.tables).toBe(1);
  });
  it("skipped content is reported, not silently dropped: pictures, headers, footnotes, lists, merged cells", () => {
    const { html, report } = rtfToHtml(rtf("{\\header HEADER TEXT\\par}{\\pict\\pngblip 89504e47}{\\footnote FOOT\\par}\\ls1\\ilvl0 item\\par\\trowd\\clmgf\\cellx1000\\cellx2000\\intbl m\\cell n\\cell\\row"));
    expect(html).not.toContain("HEADER TEXT"); expect(html).not.toContain("FOOT"); expect(html).not.toContain("89504e47");
    const codes = report.issues.map((i) => i.message).join("|"); expect(codes).toMatch(/headers\/footers/); expect(codes).toMatch(/pictures/); expect(codes).toMatch(/footnotes/); expect(codes).toMatch(/list numbering/); expect(codes).toMatch(/merged table cells/);
  });
  it("is safe: rejects non-RTF, bounds nesting, never produces script, and survives garbage", () => {
    expect(() => rtfToHtml("hello")).toThrow(ConversionError);
    expect(() => rtfToHtml("{\\rtf1" + "{".repeat(500) + "x")).toThrow(/too deep/);
    const evil = rtfToHtml(rtf("<script>alert(1)</script><img src=x onerror=alert(1)> {\\field{\\*\\fldinst HYPERLINK \"javascript:alert(1)\"}{\\fldrslt click}}\\par")).html; expect(evil).not.toMatch(/<script|<img|javascript:/i);
    const fuzz = (s: string) => { try { rtfToHtml(s); } catch (e) { expect(e).toBeInstanceOf(ConversionError); } };
    for (let i = 0; i < 300; i++) { let s = "{\\rtf1"; for (let j = 0; j < 40; j++) s += ["\\b", "{", "}", "\\par", "\\'", "\\u", "\\*\\x", "\\cell", "text", "\\", "\\fs9999999999", "\\trowd"][Math.floor(Math.random() * 12)]; fuzz(s); }
  });
  it("goes through the sanitising pipeline into the schema, and importFile detects RTF by content", async () => {
    const r = importRtf(rtf("{\\b Hello} world\\par")); expect(r.doc.textContent).toBe("Hello world"); expect(r.html).toContain("<strong>Hello</strong>");
    const bytes = new TextEncoder().encode(rtf("Hi\\par")); expect(await detectFileKind(bytes, "x.bin")).toBe("rtf");
    const f = await importFile({ name: "letter.doc", arrayBuffer: async () => bytes.buffer as ArrayBuffer }); expect(f.kind).toBe("rtf"); expect(f.doc.textContent).toBe("Hi");
  });
});

function tinyPdf(pages: { y: number; size: number; text: string }[][]) {
  const objs: string[] = []; const kids: number[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>"; objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  let n = 4;
  for (const lines of pages) {
    const content = lines.map((l) => `BT /F1 ${l.size} Tf 72 ${l.y} Td (${l.text.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n"); const c = n++, p = n++;
    objs[c] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`; objs[p] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${c} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`; kids.push(p);
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n"; const offs: number[] = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length; out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(out);
}
describe("PDF text import", () => {
  it("extracts text, joins wrapped lines into paragraphs, splits on gaps, and turns large text into headings", async () => {
    const pdf = tinyPdf([[{ y: 720, size: 28, text: "Annual Report" }, { y: 680, size: 12, text: "This is the first line of a paragraph" }, { y: 665, size: 12, text: "and it continues here." }, { y: 600, size: 12, text: "A separate paragraph." }], [{ y: 700, size: 12, text: "Page two text" }]]);
    const { html, report } = await pdfToHtml(pdf); expect(html).toContain("<h1>Annual Report</h1>"); expect(html).toContain("<p>This is the first line of a paragraph and it continues here.</p>"); expect(html).toContain("<p>A separate paragraph.</p>"); expect(html).toContain("<p>Page two text</p>");
    expect(report.stats.pages).toBe(2); expect(report.issues.some((i) => i.code === "pdf-layout")).toBe(true);
  }, 30000);
  it("reports a PDF without text, rejects garbage, escapes markup", async () => {
    expect((await pdfToHtml(tinyPdf([[]]))).report.issues.some((i) => i.code === "pdf-no-text")).toBe(true);
    await expect(pdfToHtml(new TextEncoder().encode("%PDF-1.4 this is not a pdf"))).rejects.toMatchObject({ code: "INVALID_FILE" });
    expect((await pdfToHtml(tinyPdf([[{ y: 700, size: 12, text: "<script>x</script>" }]]))).html).toContain("&lt;script&gt;");
  }, 30000);
});
