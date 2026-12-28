import { test, expect, type Page } from "@playwright/test";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const png = (name = "pixel.png") => ({ name, mimeType: "image/png", buffer: PNG });
const ed = (page: Page) => page.locator(".ProseMirror");
const api = (page: Page) => page.evaluate(() => (window as any).__editor);

test.beforeEach(async ({ page }) => { await page.goto("/"); await ed(page).click(); });

test("scenario D: @mention search, keyboard select, save, reload keeps id/label/type", async ({ page }) => {
  await page.keyboard.type("Please coordinate with @joh");
  const list = page.getByRole("listbox", { name: "Suggestions" });
  await expect(list.getByRole("option")).toHaveCount(2); // John Smith, Johnny Appleseed
  await expect(list.getByRole("option").first()).toContainText("Finance Manager");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  const m = ed(page).locator(".ue-mention");
  await expect(m).toHaveText("@John Smith"); await expect(m).toHaveAttribute("data-mention-id", "usr_123"); await expect(m).toHaveAttribute("data-mention-type", "employee");
  await page.keyboard.type("for updates.");
  await page.getByTestId("save").click(); await expect(page.getByTestId("status")).toContainText("Saved revision");
  await page.reload(); await page.getByTestId("reload").click();
  await expect(ed(page).locator(".ue-mention")).toHaveAttribute("data-mention-id", "usr_123");
  const mentions = await page.evaluate(() => (window as any).__editor.getMentions());
  expect(mentions).toEqual([expect.objectContaining({ id: "usr_123", entityType: "employee", label: "John Smith", url: "https://intranet.example/people/usr_123" })]);
});

test("mention dropdown: Escape dismisses, empty state, '#' trigger for tickets, pagination", async ({ page }) => {
  await page.keyboard.type("@zzz"); await expect(page.getByText("No matches")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.press("Control+A"); await page.keyboard.press("Backspace");
  await page.keyboard.type("@team"); await expect(page.getByRole("listbox", { name: "Suggestions" }).getByRole("option")).toHaveCount(8);
  await page.getByRole("button", { name: "Load more" }).click(); await expect(page.getByRole("listbox", { name: "Suggestions" }).getByRole("option")).toHaveCount(16);
  await page.keyboard.press("Escape"); await page.keyboard.press("Control+A"); await page.keyboard.press("Backspace");
  await page.keyboard.type("#T-10"); await page.getByRole("listbox", { name: "Suggestions" }).getByRole("option").first().click();
  await expect(ed(page).locator(".ue-mention")).toHaveAttribute("data-mention-type", "ticket");
});

test("image upload: preview, durable url + asset id, failure blocks save, retry, cancel", async ({ page }) => {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Upload image" }).click()]);
  await chooser.setFiles(png());
  const img = ed(page).locator("img:not(.ProseMirror-separator)");
  await expect(img).toHaveAttribute("src", /^blob:/); await expect(ed(page).locator(".ue-upload")).toHaveCount(1);
  await expect(img).toHaveAttribute("src", /^data:image\/png/, { timeout: 5000 }); await expect(img).toHaveAttribute("data-asset-id", /^local_/);
  await expect(ed(page).locator(".ue-upload")).toHaveCount(0);

  // failure path
  await page.getByTestId("fail-next").check();
  const [c2] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Upload image" }).click()]);
  await c2.setFiles(png("second.png"));
  await expect(page.getByRole("button", { name: /Retry upload second.png/ })).toBeVisible();
  await page.getByTestId("save").click(); await expect(page.getByTestId("status")).toContainText("UPLOADS_PENDING");
  await page.getByRole("button", { name: /Retry upload second.png/ }).click();
  await expect(ed(page).locator("img[data-asset-id]")).toHaveCount(2, { timeout: 5000 });
  await page.getByTestId("save").click(); await expect(page.getByTestId("status")).toContainText("Saved revision");
  const assets = await page.evaluate(() => (window as any).__editor.getAssets());
  expect(assets).toHaveLength(2); expect(assets.every((a: any) => a.assetId.startsWith("local_"))).toBe(true);

  // cancel removes the placeholder
  const [c3] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Upload image" }).click()]);
  await c3.setFiles(png("third.png"));
  await page.getByRole("button", { name: /Cancel upload third.png/ }).click();
  await expect(ed(page).locator("img:not(.ProseMirror-separator)")).toHaveCount(2);
});

test("pasted image file and rejected file types", async ({ page }) => {
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], "clip.png", { type: "image/png" }));
    document.querySelector(".ProseMirror")!.dispatchEvent(Object.defineProperty(new ClipboardEvent("paste", { bubbles: true, cancelable: true }), "clipboardData", { value: dt }));
  }, PNG.toString("base64"));
  await expect(ed(page).locator("img:not(.ProseMirror-separator)")).toHaveCount(1); await expect(ed(page).locator("img:not(.ProseMirror-separator)")).toHaveAttribute("src", /^data:image/, { timeout: 5000 });
  const [c] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Attach file" }).click()]);
  await c.setFiles({ name: "evil.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
  await expect(page.getByTestId("error")).toContainText("MEDIA_REJECTED");
});

test("attachment, image property bar and portable export", async ({ page }) => {
  // attachments need a durable URL; the offline data-URL adapter is image-only, so the failure is reported rather than saved
  const [c] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Attach file" }).click()]);
  await c.setFiles({ name: "r.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(page.getByRole("button", { name: /Retry upload r.pdf/ })).toBeVisible();
  await page.getByRole("button", { name: /Remove r.pdf/ }).click(); await expect(ed(page).locator("[data-ue-attachment]")).toHaveCount(0);

  const [c2] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Upload image" }).click()]);
  await c2.setFiles(png()); await expect(ed(page).locator("img[data-asset-id]")).toHaveCount(1, { timeout: 5000 });
  await ed(page).locator("img:not(.ProseMirror-separator)").click({ force: true });
  await expect(page.locator(".ue-image-bar")).toHaveClass(/ue-on/);
  await page.getByLabel("Alternative text").fill("Company logo"); await page.getByLabel("Alternative text").press("Tab");
  await page.getByLabel("Width in pixels").fill("120"); await page.getByLabel("Width in pixels").press("Tab");
  await page.getByRole("button", { name: "Align image center" }).click();
  const html = await page.evaluate(() => (window as any).__editor.getHTML());
  expect(html).toContain('alt="Company logo"'); expect(html).toMatch(/width:\s*120px/); expect(html).toMatch(/margin-left:\s*auto/); expect(html).toContain('data-ue-align="center"');
  expect(html).not.toMatch(/contenteditable|ue-upload|blob:|class="ue-img/);
});

test("link dialog: validates, applies with target, edits, removes; autolink; Ctrl+K", async ({ page }) => {
  await page.keyboard.type("Visit our site now"); await page.keyboard.press("Control+A");
  await page.getByRole("button", { name: /Insert or edit link/ }).click();
  const dlg = page.getByRole("dialog", { name: "Insert link" }); await expect(dlg).toBeVisible(); await expect(dlg.getByLabel("URL, email or phone")).toBeFocused();
  await dlg.getByLabel("URL, email or phone").fill("javascript:alert(1)"); await dlg.getByRole("button", { name: "Apply" }).click();
  await expect(dlg.getByRole("alert")).toContainText("not allowed");
  await dlg.getByLabel("URL, email or phone").fill("example.com/pricing"); await dlg.getByLabel("Title (tooltip)").fill("Pricing"); await dlg.getByRole("button", { name: "Apply" }).click();
  await expect(dlg).toHaveCount(0);
  const a = ed(page).locator("a"); await expect(a).toHaveAttribute("href", "https://example.com/pricing"); await expect(a).toHaveAttribute("target", "_blank"); await expect(a).toHaveAttribute("rel", "noopener noreferrer");
  // edit via Ctrl+K with cursor inside, then remove
  await a.click(); await page.keyboard.press("Control+k");
  const d2 = page.getByRole("dialog", { name: "Edit link" }); await expect(d2.getByLabel("URL, email or phone")).toHaveValue("https://example.com/pricing");
  await d2.getByRole("button", { name: "Remove link" }).click(); await expect(ed(page).locator("a")).toHaveCount(0);
  // autolink on space
  await page.keyboard.press("Control+End"); await page.keyboard.type(" see https://docs.test/a?b=1 and mail bob@corp.test ");
  await expect(ed(page).locator('a[href="https://docs.test/a?b=1"]')).toHaveCount(1); await expect(ed(page).locator('a[href="mailto:bob@corp.test"]')).toHaveCount(1);
  void api;
});
