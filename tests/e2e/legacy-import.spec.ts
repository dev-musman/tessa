import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => { await page.goto("/"); });

function tinyPdf(lines: { y: number; size: number; text: string }[]) {
  const content = lines.map((l) => `BT /F1 ${l.size} Tf 72 ${l.y} Td (${l.text}) Tj ET`).join("\n");
  const objs = ["", "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [5 0 R] /Count 1 >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 3 0 R >> >> >>"];
  let out = "%PDF-1.4\n"; const offs: number[] = []; for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length; out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out);
}

test("RTF file import keeps formatting and reports skipped content", async ({ page }) => {
  const rtf = "{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red255\\green0\\blue0;}\\pard\\qc {\\b Title}\\par\\pard Plain {\\cf1 red} caf\\'e9\\par{\\pict\\pngblip 89504e47}}";
  await page.getByTestId("import").setInputFiles({ name: "letter.rtf", mimeType: "application/rtf", buffer: Buffer.from(rtf) });
  await expect(page.locator(".ProseMirror strong")).toHaveText("Title"); await expect(page.locator(".ProseMirror")).toContainText("café");
  expect(await page.evaluate(() => (window as any).__editor.getHTML())).toMatch(/color: ?(#ff0000|rgb\(255, 0, 0\))/);
  await expect(page.getByTestId("conversion-report")).toContainText("pictures");
});

test("PDF file import extracts text with pdf.js in the browser (worker included) and says layout is not kept", async ({ page }) => {
  await page.getByTestId("import").setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: tinyPdf([{ y: 720, size: 28, text: "Quarterly Report" }, { y: 680, size: 12, text: "Revenue grew steadily." }]) });
  await expect(page.locator(".ProseMirror h1")).toHaveText("Quarterly Report", { timeout: 20000 }); await expect(page.locator(".ProseMirror")).toContainText("Revenue grew steadily.");
  await expect(page.getByTestId("conversion-report")).toContainText("not reproduced");
});
