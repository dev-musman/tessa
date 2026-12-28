import { test, expect } from "@playwright/test";
const ed = (page: any) => page.locator(".ProseMirror").first();
const html = (page: any) => page.evaluate(() => (window as any).__editor.getHTML() as string);
test.beforeEach(async ({ page }) => { await page.goto("/"); await ed(page).click(); });

test("link card: YouTube URL becomes a thumbnail card; non-https is refused; HTML has no iframe", async ({ page }) => {
  await page.getByRole("button", { name: "Insert link card" }).click(); const dlg = page.getByRole("dialog");
  await dlg.getByLabel(/Page URL/).fill("http://youtu.be/dQw4w9WgXcQ"); await dlg.getByRole("button", { name: "Insert" }).click(); await expect(dlg.getByRole("alert")).toContainText("https");
  await dlg.getByLabel(/Page URL/).fill("https://youtu.be/dQw4w9WgXcQ"); await dlg.getByRole("button", { name: "Insert" }).click();
  await expect(ed(page).locator("[data-ue-embed=youtube] a")).toHaveAttribute("href", "https://youtu.be/dQw4w9WgXcQ");
  const h = await html(page); expect(h).toContain("i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"); expect(h).not.toMatch(/iframe|<script/i);
});

test("image editor: rotate, grayscale filter, draw, crop, then save replaces the image", async ({ page }) => {
  await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 400; c.height = 200; const x = c.getContext("2d")!; x.fillStyle = "#ff0000"; x.fillRect(0, 0, 400, 200); x.fillStyle = "#0000ff"; x.fillRect(200, 0, 200, 200);
    (window as any).__editor.insertImageUrl(c.toDataURL("image/png"), "test.png");
  });
  const img = ed(page).locator("img:not(.ProseMirror-separator)").first(); await expect(img).toBeVisible(); const oldSrc = (await img.getAttribute("src"))!; await img.click();
  await page.getByRole("button", { name: /Edit image/ }).click(); const dlg = page.getByRole("dialog", { name: "Edit image" }); await expect(dlg).toBeVisible();
  const canvas = dlg.locator("canvas.ue-ie-canvas"); await expect(canvas).toHaveJSProperty("width", 400); await expect(canvas).toHaveJSProperty("height", 200);
  await dlg.getByRole("button", { name: "Rotate right" }).click(); await expect(canvas).toHaveJSProperty("width", 200); await expect(canvas).toHaveJSProperty("height", 400);
  await dlg.getByRole("button", { name: "Flip horizontally" }).click();
  // filters: grayscale preset then apply -> the red/blue halves become grey
  await dlg.getByRole("button", { name: "Filters" }).click(); await dlg.getByRole("button", { name: "Grayscale" }).click(); await dlg.getByRole("button", { name: "Apply filter" }).click();
  const px = (x: number, y: number) => canvas.evaluate((c: HTMLCanvasElement, [a, b]) => Array.from(c.getContext("2d")!.getImageData(a, b, 1, 1).data), [x, y]);
  const g = await px(100, 50); expect(g[0]).toBe(g[1]); expect(g[1]).toBe(g[2]);
  // draw a stroke in white-ish default colour -> changes pixels; undo restores
  const before = await px(100, 200);
  await dlg.getByRole("button", { name: "Draw" }).click(); const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.5); await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.5, { steps: 8 }); await page.mouse.up();
  expect(await px(100, 200)).not.toEqual(before);
  await dlg.getByRole("button", { name: "Undo", exact: true }).click(); expect(await px(100, 200)).toEqual(before);
  // crop the top half
  await dlg.getByRole("button", { name: "Crop" }).click();
  await page.mouse.move(box.x + 2, box.y + 2); await page.mouse.down(); await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 6 }); await page.mouse.up();
  await dlg.getByRole("button", { name: "Apply crop" }).click(); const w = await canvas.evaluate((c: HTMLCanvasElement) => c.width), hh = await canvas.evaluate((c: HTMLCanvasElement) => c.height); expect(w).toBeGreaterThan(190); expect(hh).toBeLessThan(260); expect(hh).toBeGreaterThan(150);
  await dlg.getByRole("button", { name: "Save image" }).click(); await expect(dlg).toBeHidden();
  await expect(ed(page).locator("img:not(.ProseMirror-separator)").first()).not.toHaveAttribute("src", oldSrc); await expect.poll(async () => await html(page)).toContain("data-asset-id"); // upload settled
  const size = await ed(page).locator("img:not(.ProseMirror-separator)").first().evaluate((i: HTMLImageElement) => new Promise<[number, number]>((r) => { const f = () => r([i.naturalWidth, i.naturalHeight]); if (i.complete && i.naturalWidth) f(); else i.onload = f; }));
  expect(size[0]).toBe(w); expect(size[1]).toBe(hh);
});

test("image editor: cancel and Escape leave the image untouched", async ({ page }) => {
  await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 60; c.height = 40; c.getContext("2d")!.fillRect(0, 0, 60, 40); (window as any).__editor.insertImageUrl(c.toDataURL("image/png"), "keep.png"); });
  await ed(page).locator("img:not(.ProseMirror-separator)").first().click(); const before = await html(page);
  await page.getByRole("button", { name: /Edit image/ }).click(); await page.getByRole("dialog", { name: "Edit image" }).getByRole("button", { name: "Rotate left" }).click(); await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Edit image" })).toBeHidden(); expect(await html(page)).toBe(before);
});
