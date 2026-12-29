import { test, expect } from "@playwright/test";

const html = (page: any) => page.evaluate(() => (window as any).__editor.getHTML() as string);

test("grid picker inserts a table of the hovered size; keyboard works; Escape closes", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().click();
  await page.getByRole("button", { name: "Insert table" }).click();
  await page.getByRole("button", { name: "Insert 4 × 2 table" }).hover(); await expect(page.locator(".ue-grid-label")).toHaveText("4 × 2");
  await page.getByRole("button", { name: "Insert 4 × 2 table" }).click();
  const h = await html(page); expect((h.match(/<tr/g) ?? []).length).toBe(2); expect((h.match(/<t[dh][ >]/g) ?? []).length).toBe(8);
  await page.getByRole("button", { name: "Insert table" }).click(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Escape");
  await expect(page.locator(".ue-pop")).toBeHidden(); await expect(page.getByRole("button", { name: "Insert table" })).toBeFocused();
});

test("Table properties stays readable on hover", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().click();
  await page.getByRole("button", { name: "Insert table" }).click();
  await page.getByRole("button", { name: "Insert 2 × 2 table" }).click();
  await page.locator(".ProseMirror td").first().click();
  const props = page.getByRole("button", { name: "Table properties" }).first();
  await expect(props).toHaveText("Table properties");
  await props.hover();
  const colors = await props.evaluate((el) => { const s = getComputedStyle(el); return { color: s.color, bg: s.backgroundColor }; });
  expect(colors.color).not.toBe(colors.bg);
  expect(colors.color).toMatch(/rgb\(255,\s*255,\s*255\)/);
});

test("custom size, header toggle", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().click();
  await page.getByRole("button", { name: "Insert table" }).click();
  await page.locator(".ue-pop label input[type=checkbox]").uncheck();
  await page.locator(".ue-pop input[aria-label=Rows]").fill("5"); await page.locator(".ue-pop input[aria-label=Columns]").fill("2"); await page.locator(".ue-pop").getByRole("button", { name: "Insert", exact: true }).click();
  const h = await html(page); expect((h.match(/<tr/g) ?? []).length).toBe(5); expect(h).not.toContain("<th");
});

test("properties panel: colour, borders, alignment, stripes, width — live, undoable, validated", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().click();
  await page.getByRole("button", { name: "Insert table" }).click(); await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
  await page.locator(".ProseMirror td").first().click();
  await page.getByRole("button", { name: "Table properties" }).first().click(); const panel = page.getByRole("complementary", { name: "Table properties" }); await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Cell colour #dbeafe" }).click(); expect(await html(page)).toMatch(/background-color:\s*(#dbeafe|rgb\(219, 234, 254\))/);
  await panel.getByLabel("Custom colour (hex)").fill("nope"); await panel.getByRole("button", { name: "Apply cell colour" }).click(); await expect(panel.getByRole("alert")).toContainText("#"); await expect(panel.getByLabel("Custom colour (hex)")).toHaveAttribute("aria-invalid", "true");
  await panel.getByLabel("Custom colour (hex)").fill("#ff0000"); await panel.getByRole("button", { name: "Apply cell colour" }).click(); expect(await html(page)).toMatch(/rgb\(255, 0, 0\)|#ff0000/);
  await panel.getByLabel("Border colour (hex)").fill("#00aa00"); await panel.getByLabel("Border thickness").selectOption("2px"); await panel.getByRole("button", { name: "Apply borders" }).first().click(); { const x = await html(page); expect(x).toMatch(/border-width: 2px;/); expect(x).toMatch(/border-color: rgb\(0, 170, 0\)/); }
  await panel.getByRole("button", { name: "Align center" }).click(); expect(await html(page)).toMatch(/text-align:\s*center/);
  await panel.getByRole("button", { name: "Striped rows" }).first().click(); expect(await html(page)).toMatch(/rgb\(243, 244, 246\)|#f3f4f6/);
  await panel.getByLabel("Table width").selectOption("50%"); expect(await html(page)).toMatch(/width:\s*50%/);
  await page.evaluate(() => (window as any).__editor.undo()); expect(await html(page)).not.toMatch(/width:\s*50%/);
  await page.keyboard.press("Escape"); await expect(panel).toBeHidden();
});

test("panel hides when the cursor leaves the table; looks modern (screenshot)", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().click(); await page.keyboard.type("Intro paragraph");
  await page.getByRole("button", { name: "Insert table" }).click(); await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
  await page.locator(".ProseMirror td").first().click(); await page.getByRole("button", { name: "Table properties" }).first().click();
  await page.screenshot({ path: "test-results/table-ui.png" });
  await page.locator(".ProseMirror p").first().click(); await expect(page.getByRole("complementary", { name: "Table properties" })).toBeHidden();
});
