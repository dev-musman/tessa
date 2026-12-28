import { test, expect } from "@playwright/test";
import fs from "node:fs";

const ed = (page: any) => page.locator(".ProseMirror").first();

test("DOCX: export from the browser, re-import it, content and table survive; report shown", async ({ page }) => {
  await page.goto("/"); await ed(page).waitFor();
  await page.evaluate(() => (window as any).__editor.setHTML('<h2>Quarterly report</h2><p>Revenue <strong>grew</strong> <span style="color:#c00000">strongly</span>.</p><table><tr><th style="background-color:#dbeafe">Item</th><th>Amount</th></tr><tr><td>Licences</td><td>1,200</td></tr></table>'));
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export DOCX" }).click()]);
  expect(dl.suggestedFilename()).toBe("export.docx");
  const file = await dl.path(); const bytes = fs.readFileSync(file!); expect(bytes.subarray(0, 2).toString()).toBe("PK");
  await page.evaluate(() => (window as any).__editor.setHTML("<p>different</p>"));
  await page.getByTestId("import").setInputFiles(file!);
  await expect(page.getByTestId("conversion-report")).toContainText("import");
  const html = await page.evaluate(() => (window as any).__editor.getHTML() as string);
  expect(html).toContain("Quarterly report"); expect(html).toContain("<table"); expect(html).toMatch(/rgb\(219, 234, 254\)|#dbeafe/i); expect(html).toMatch(/rgb\(192, 0, 0\)|#c00000/i); expect(html).toMatch(/<h2>Quarterly report<\/h2>/); expect(html).not.toContain("different");
  await page.evaluate(() => (window as any).__editor.undo()); expect(await page.evaluate(() => (window as any).__editor.getText())).toContain("different"); // one undo step
});

test("XLSX export of a table and Markdown export download with correct names", async ({ page }) => {
  await page.goto("/"); await ed(page).waitFor();
  await page.evaluate(() => (window as any).__editor.setHTML("<h3>Budget</h3><table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>"));
  const [x] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export XLSX" }).click()]); expect(x.suggestedFilename()).toBe("export.xlsx");
  const [m] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export Markdown" }).click()]); expect(m.suggestedFilename()).toBe("export.md");
  expect(fs.readFileSync((await m.path())!, "utf8")).toContain("### Budget");
});

test("importing a malformed/hostile file shows an error and leaves the document unchanged", async ({ page }) => {
  await page.goto("/"); await ed(page).waitFor();
  await page.evaluate(() => (window as any).__editor.setHTML("<p>keep me</p>"));
  await page.getByTestId("import").setInputFiles({ name: "evil.docx", mimeType: "application/octet-stream", buffer: Buffer.from("PK\x03\x04 this is not a real zip") });
  await expect(page.getByTestId("status")).toContainText("Import failed");
  expect(await page.evaluate(() => (window as any).__editor.getText())).toContain("keep me");
});

test("language switch re-labels the toolbar and flips direction for Arabic, then back to English", async ({ page }) => {
  await page.goto("/"); await ed(page).waitFor();
  await page.getByTestId("locale").selectOption("es"); await expect(page.getByRole("button", { name: /^Negrita/ })).toBeVisible();
  await page.getByTestId("locale").selectOption("ar"); await expect(page.locator(".ue-root")).toHaveAttribute("dir", "rtl");
  await page.getByTestId("locale").selectOption("en"); await expect(page.getByRole("button", { name: /^Bold/ })).toBeVisible(); await expect(page.locator(".ue-root")).toHaveAttribute("dir", "ltr");
});

test("collaboration demo: two editors converge, presence shown, offline edits merge on reconnect", async ({ page }) => {
  await page.goto("/collab.html"); await page.waitForFunction(() => (window as any).__collab);
  const a = page.locator("#a .ProseMirror"), b = page.locator("#b .ProseMirror");
  await expect(b).toContainText("Shared document");
  await a.click(); await page.keyboard.press("Control+End"); await page.keyboard.type(" Alice was here.");
  await expect(b).toContainText("Alice was here.");
  await expect(page.locator("#presence")).toContainText("Bob (you)");
  await page.getByRole("button", { name: "Take Bob offline" }).click();
  await a.click(); await page.keyboard.press("Control+End"); await page.keyboard.type(" A-offline.");
  await b.click(); await page.keyboard.press("Control+End"); await page.keyboard.type(" B-offline.");
  await expect(b).not.toContainText("A-offline."); await expect(a).not.toContainText("B-offline.");
  await page.getByRole("button", { name: "Bring Bob online" }).click();
  for (const p of [a, b]) { await expect(p).toContainText("A-offline."); await expect(p).toContainText("B-offline."); }
  const [ta, tb] = await Promise.all([a.innerText(), b.innerText()]); expect(ta).toBe(tb);
});
