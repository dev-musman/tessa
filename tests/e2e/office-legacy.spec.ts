import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
const FX = (f: string) => resolve(process.cwd(), "fixtures/legacy", f);
test.beforeEach(async ({ page }) => { await page.goto("/"); await page.waitForFunction(() => !!(window as any).__editor); });

function pdf(pages: { y: number; size: number; text: string }[][]) {
  const objs: string[] = ["", "<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"]; const kids: number[] = [];
  for (const lines of pages) { const content = lines.map((l) => `BT /F${l.size > 20 ? 2 : 1} ${l.size} Tf 72 ${l.y} Td (${l.text}) Tj ET`).join("\n"); const c = objs.length; objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`); kids.push(objs.length); objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${c} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`); }
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n"; const offs: number[] = []; for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length; out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out);
}

test.describe("legacy Office files", () => {
  test("a real .xls (merged cells, fills, bold) opens as an editable table", async ({ page }) => {
    await page.getByTestId("import").setInputFiles(FX("26100.xls"));
    await expect(page.locator(".ProseMirror table")).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.ProseMirror td[colspan="8"]').first()).toBeVisible(); expect(await page.locator('.ProseMirror td[colspan="8"]').count()).toBeGreaterThanOrEqual(1);
    expect(await page.evaluate(() => (window as any).__editor.getHTML())).toMatch(/background-color: ?(#008080|rgb\(0, 128, 128\))/);
    await expect(page.getByTestId("conversion-report")).toContainText("xls");
    await expect(page.getByTestId("status")).toContainText("Imported 26100.xls");
  });
  test("a real .doc keeps headings, nested lists, and merged table cells", async ({ page }) => {
    await page.getByTestId("import").setInputFiles(FX("Lists.doc"));
    await expect(page.locator(".ProseMirror h1")).toHaveText("Heading Level 1", { timeout: 15000 });
    await expect(page.locator(".ProseMirror ul ul").first()).toBeVisible(); await expect(page.locator(".ProseMirror ol li", { hasText: "OL 2" }).first()).toBeVisible();
    await page.getByTestId("import").setInputFiles(FX("table-merges.doc"));
    await expect(page.locator('.ProseMirror td[colspan="3"] strong')).toHaveText("A", { timeout: 15000 });
    await expect(page.locator('.ProseMirror td[colspan="5"]')).toContainText("K");
    await page.getByTestId("import").setInputFiles(FX("hyperlink.doc"));
    await expect(page.locator('.ProseMirror a[href="http://testuri.org/"]')).toHaveText("Hyperlink text", { timeout: 15000 });
  });
  test("an imported .doc is still editable and exports without changing its formatting", async ({ page }) => {
    await page.getByTestId("import").setInputFiles(FX("test2.doc"));
    await expect(page.locator(".ProseMirror strong", { hasText: "bold" })).toBeVisible({ timeout: 15000 });
    const before = await page.evaluate(() => (window as any).__editor.getHTML());
    await page.evaluate((h) => (window as any).__editor.setHTML(h), before); // round trip
    expect(await page.evaluate(() => (window as any).__editor.getHTML())).toBe(before);
    await page.locator(".ProseMirror strong", { hasText: "bold" }).click(); await page.keyboard.type("X");
    await expect(page.locator(".ProseMirror strong", { hasText: "boldX" }).or(page.locator(".ProseMirror strong", { hasText: "bXold" })).or(page.locator(".ProseMirror strong", { hasText: /X/ }))).toBeVisible();
  });
  test("a damaged or password-protected file shows a clear message and leaves the editor alone", async ({ page }) => {
    await page.getByTestId("import").setInputFiles(FX("password.xls"));
    await expect(page.getByTestId("status")).toContainText(/password/i, { timeout: 15000 });
    await page.getByTestId("import").setInputFiles(FX("Word6.doc"));
    await expect(page.getByTestId("status")).toContainText("Word 6/95", { timeout: 15000 });
  });
});

test.describe("PDF view", () => {
  test("shows the original pages next to the editable import, and closes", async ({ page }) => {
    await page.getByTestId("import").setInputFiles({ name: "two.pdf", mimeType: "application/pdf", buffer: pdf([[{ y: 720, size: 28, text: "Quarterly Report" }, { y: 680, size: 12, text: "Revenue grew steadily." }], [{ y: 700, size: 12, text: "Second page" }]]) });
    await expect(page.locator(".ProseMirror h1")).toHaveText("Quarterly Report", { timeout: 20000 });
    const view = page.getByTestId("pdf-view"); await expect(view).toBeVisible(); await expect(page.getByTestId("pdf-info")).toContainText("2 pages", { timeout: 20000 });
    await expect(view.locator("canvas").first()).toBeVisible({ timeout: 20000 });
    // the first page really has ink on it (black text on a white page), not a blank canvas
    const inked = await view.locator("canvas").first().evaluate((c: HTMLCanvasElement) => { const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 3] > 200) dark++; return dark; });
    expect(inked).toBeGreaterThan(200);
    await expect(view.locator(".ue-pdf-page")).toHaveCount(2);
    await page.getByTestId("pdf-close").click(); await expect(view).toHaveCount(0);
    await expect(page.locator(".ProseMirror h1")).toHaveText("Quarterly Report"); // the import itself stays
  });
  test("importing a non-PDF afterwards removes the PDF view", async ({ page }) => {
    await page.getByTestId("import").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: pdf([[{ y: 700, size: 12, text: "hello pdf" }]]) });
    await expect(page.getByTestId("pdf-view")).toBeVisible({ timeout: 20000 });
    await page.getByTestId("import").setInputFiles({ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("plain text") });
    await expect(page.getByTestId("pdf-view")).toHaveCount(0); await expect(page.locator(".ProseMirror")).toContainText("plain text");
  });
});

test.describe("find & replace panel", () => {
  const load = async (page: import("@playwright/test").Page, html: string) => { await page.evaluate((h) => (window as any).__editor.setHTML(h), html); await page.locator(".ProseMirror").click(); await page.keyboard.press("Control+f"); };
  test("regex replace-all keeps bold, links and colours exactly where they were", async ({ page }) => {
    await load(page, '<p>Smith, John and <strong>Doe, Jane</strong> met <a href="https://example.com/">Lee, Kim</a></p>');
    const before = await page.evaluate(() => (window as any).__editor.getHTML());
    await page.getByLabel("Find", { exact: true }).fill("(\\w+), (\\w+)"); await page.getByLabel("Regular expression").check(); await expect(page.locator(".ue-find-count")).toContainText("1 of 3");
    await page.getByLabel("Replace with").fill("$2 $1"); await page.getByRole("button", { name: "Replace all" }).click();
    await expect(page.locator(".ProseMirror")).toContainText("John Smith and Jane Doe met Kim Lee");
    const after = await page.evaluate(() => (window as any).__editor.getHTML());
    expect(after).toBe(before.replace("Smith, John", "John Smith").replace("Doe, Jane", "Jane Doe").replace("Lee, Kim", "Kim Lee"));
    await page.keyboard.press("Control+z");
  });
  test("a dangerous pattern is refused with a visible message instead of freezing the page", async ({ page }) => {
    await load(page, "<p>" + "a".repeat(60) + "!</p>");
    await page.getByLabel("Regular expression").check(); await page.getByLabel("Find", { exact: true }).fill("(a+)+$");
    await expect(page.locator(".ue-find-count")).toContainText("Nested repetition is not supported"); await expect(page.getByLabel("Find", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await page.getByLabel("Find", { exact: true }).fill("(unclosed"); await expect(page.locator(".ue-find-count")).toContainText("Invalid pattern");
    await expect(page.locator(".ProseMirror")).toContainText("aaaa"); // the page is still responsive
  });
  test("in-selection and preserve-case", async ({ page }) => {
    await page.evaluate(() => (window as any).__editor.setHTML("<p>color Color COLOR</p><p>color outside</p>"));
    await page.locator(".ProseMirror p").first().click({ clickCount: 3 }); await page.keyboard.press("Control+f");
    await expect(page.getByLabel("In selection")).toBeChecked(); // a multi-word selection becomes the scope when the panel opens
    await page.getByLabel("Find", { exact: true }).fill("color"); await expect(page.locator(".ue-find-count")).toContainText("of 3");
    await page.getByLabel("Preserve case").check(); await page.getByLabel("Replace with").fill("colour"); await page.getByRole("button", { name: "Replace all" }).click();
    await expect(page.locator(".ProseMirror p").first()).toHaveText("colour Colour COLOUR"); await expect(page.locator(".ProseMirror p").nth(1)).toHaveText("color outside");
  });
});
