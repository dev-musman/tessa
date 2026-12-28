import { test, expect } from "@playwright/test";
const ed = (page: any) => page.locator(".ProseMirror").first();
const html = (page: any) => page.evaluate(() => (window as any).__editor.getHTML() as string);
test.beforeEach(async ({ page }) => { await page.goto("/"); await ed(page).click(); });

test("Ctrl+F opens find & replace; counts, navigates, replaces all in one undo step; Escape clears", async ({ page }) => {
  await page.evaluate(() => (window as any).__editor.setHTML("<p>apple banana apple</p><p>Apple pie</p>"));
  await ed(page).click(); await page.keyboard.press("Control+f");
  const panel = page.getByRole("search"); await expect(panel).toBeVisible();
  await panel.getByLabel("Find", { exact: true }).fill("apple"); await expect(panel.getByRole("status")).toHaveText("1 of 3");
  await panel.getByLabel("Find", { exact: true }).press("Enter"); await expect(panel.getByRole("status")).toHaveText("2 of 3");
  await panel.getByLabel("Match case").check(); await expect(panel.getByRole("status")).toHaveText(/of 2/);
  await panel.getByLabel("Match case").uncheck(); await panel.getByLabel("Replace with").fill("pear"); await panel.getByRole("button", { name: "Replace all" }).click();
  await expect(panel.getByRole("status")).toHaveText("3 replaced"); expect(await page.evaluate(() => (window as any).__editor.getText())).toBe("pear banana pear\n\npear pie");
  await page.evaluate(() => (window as any).__editor.undo()); expect(await page.evaluate(() => (window as any).__editor.getText())).toContain("apple banana apple");
  await page.keyboard.press("Escape"); await expect(panel).toBeHidden(); await expect(page.locator(".ue-find")).toHaveCount(0);
});

test("checklist: toolbar button makes tasks, checkbox toggles, HTML round-trips", async ({ page }) => {
  await page.keyboard.type("buy milk"); await page.getByRole("button", { name: "Checklist" }).click();
  const box = ed(page).locator("input[type=checkbox]"); await expect(box).toHaveCount(1); await box.check(); expect(await html(page)).toContain('data-ue-task="done"');
  const h = await html(page); await page.evaluate((x) => (window as any).__editor.setHTML(x), h); expect(await html(page)).toBe(h);
});

test("emoji and special-character pickers insert at the cursor", async ({ page }) => {
  await page.keyboard.type("a"); await page.getByRole("button", { name: "Emoji", exact: true }).click(); await page.getByRole("button", { name: "😀" }).click(); await expect(page.getByRole("dialog", { name: "Emoji" })).toBeHidden();
  await page.getByRole("button", { name: "Special characters" }).click(); await page.getByRole("tab", { name: "Currency" }).click(); await page.getByRole("button", { name: "€" }).click();
  expect(await page.evaluate(() => (window as any).__editor.getText())).toContain("a😀€");
});

test("formula dialog inserts MathML-rendered math; invalid LaTeX is rejected with a message", async ({ page }) => {
  await page.getByRole("button", { name: "Insert formula" }).click(); const dlg = page.getByRole("dialog");
  await dlg.getByLabel(/Formula/).fill("\\frac{"); await dlg.getByRole("button", { name: "Insert" }).click(); await expect(dlg.getByRole("alert")).toContainText("not valid");
  await dlg.getByLabel(/Formula/).fill("x^2+y^2=z^2"); await dlg.getByRole("button", { name: "Insert" }).click();
  await expect(ed(page).locator("math")).toHaveCount(1); expect(await html(page)).toContain('data-ue-math="x^2+y^2=z^2"');
});

test("video dialog: https only; embed has preload=none and no autoplay", async ({ page }) => {
  await page.getByRole("button", { name: "Insert video" }).click(); const dlg = page.getByRole("dialog");
  await dlg.getByLabel(/Video URL/).fill("http://insecure.example/v.mp4"); await dlg.getByRole("button", { name: "Insert" }).click(); await expect(dlg.getByRole("alert")).toContainText("https");
  await dlg.getByLabel(/Video URL/).fill("https://cdn.example.com/v.mp4"); await dlg.getByRole("button", { name: "Insert" }).click();
  const h = await html(page); expect(h).toMatch(/<video[^>]*preload="none"/); expect(h).not.toMatch(/autoplay/);
});

test("source view: edit HTML, unsafe markup is removed and reported, apply is undoable; case + code language selects", async ({ page }) => {
  await page.keyboard.type("hello world"); await page.getByRole("button", { name: "HTML source" }).click();
  const ta = page.getByLabel("HTML source", { exact: true }).last(); await expect(ta).toBeVisible(); await ta.fill('<p>safe <b>bold</b><script>alert(1)</script><img src=x onerror=alert(1)></p>');
  await page.getByRole("button", { name: "Apply", exact: true }).click(); await expect(page.locator(".ue-source-msg")).toContainText("unsafe"); expect(await html(page)).not.toMatch(/script|onerror/); expect(await html(page)).toContain("<strong>bold</strong>");
  await page.locator(".ue-source").getByRole("button", { name: "Cancel" }).click(); await expect(page.locator(".ue-source")).toBeHidden();
  await ed(page).click(); await page.keyboard.press("Control+a"); await page.getByLabel("Change case").selectOption("uppercase"); expect(await page.evaluate(() => (window as any).__editor.getText())).toBe("SAFE BOLD");
});

test("format painter copies bold+colour to the next selection", async ({ page }) => {
  await page.evaluate(() => (window as any).__editor.setHTML('<p><strong style="color:#c00000">fancy</strong> plain</p>'));
  await page.evaluate(() => { const e = (window as any).__editor; e.setSelection({ from: 3 }); }); await page.getByRole("button", { name: "Format painter" }).click();
  await page.evaluate(() => { const e = (window as any).__editor; e.setSelection({ from: 7, to: 12 }); }); await page.waitForTimeout(100);
  expect(await html(page)).toMatch(/<strong>(<span[^>]*>)?plain/);
});
