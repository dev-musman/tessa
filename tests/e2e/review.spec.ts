import { test, expect } from "@playwright/test";
const ed = (page: any) => page.locator(".ProseMirror").first();
const E = (page: any, fn: string, ...a: any[]) => page.evaluate(([f, args]: any) => (window as any).__editor[f](...args), [fn, a]);
test.beforeEach(async ({ page }) => { await page.goto("/"); await page.evaluate(() => localStorage.clear()); await page.reload(); await ed(page).click(); });

test("review panel: comment on a selection, reply, resolve", async ({ page }) => {
  await E(page, "setHTML", "<p>Please check this sentence.</p>"); await ed(page).click();
  await page.evaluate(() => { const e = (window as any).__editor; let p = -1; e.doc.descendants((n: any, pos: number) => { if (n.isText && p < 0) p = pos + n.text.indexOf("this sentence"); }); e.setSelection({ from: p, to: p + 13 }); });
  await page.getByRole("button", { name: /Review: comments/ }).click(); const panel = page.getByRole("complementary", { name: "Review" }); await expect(panel).toBeVisible();
  await panel.getByLabel("Comment", { exact: true }).fill("Is this right?"); await panel.getByRole("button", { name: "Add comment" }).click();
  await expect(panel.locator("[data-thread]")).toHaveCount(1); await expect(panel.locator(".ue-quote")).toHaveText("this sentence"); await expect(ed(page).locator(".ue-comment[data-thread]")).toHaveText("this sentence");
  await panel.getByLabel("Reply").fill("Yes it is"); await panel.getByLabel("Reply").press("Enter"); await expect(panel.locator(".ue-msg")).toHaveCount(2);
  await panel.getByRole("button", { name: "Resolve" }).click(); await expect(panel.locator(".ue-resolved")).toHaveCount(1);
  expect(await E(page, "getHTML")).toContain("data-ue-comment");
});

test("suggesting mode: typing becomes a suggestion that can be accepted or rejected; history snapshot + compare + restore", async ({ page }) => {
  await E(page, "setHTML", "<p>Hello world</p>"); await ed(page).click(); await page.keyboard.press("Control+End");
  await page.getByRole("button", { name: /Review: comments/ }).click(); const panel = page.getByRole("complementary", { name: "Review" });
  await panel.getByRole("tab", { name: "History" }).click(); await panel.getByLabel("Version name").fill("first"); await panel.getByRole("button", { name: "Save version" }).click(); await expect(panel.locator("[data-rev]")).toHaveCount(1);
  await panel.getByRole("tab", { name: "Suggestions" }).click(); await panel.getByLabel("Suggesting mode").check();
  await ed(page).click(); await page.keyboard.press("Control+End"); await page.keyboard.type("!!!");
  await expect(ed(page).locator("ins")).toHaveText("!!!"); await expect(panel.locator("[data-suggestion]")).toHaveCount(1);
  await panel.getByRole("button", { name: "Accept", exact: true }).click(); await expect(ed(page).locator("ins")).toHaveCount(0); expect(await E(page, "getText")).toBe("Hello world!!!");
  await panel.getByRole("tab", { name: "History" }).click(); await panel.locator("[data-rev]").filter({ hasText: "first" }).getByRole("button", { name: "Compare" }).click(); await expect(panel.locator(".ue-diff ins")).toContainText("!!!");
  await panel.locator("[data-rev]").filter({ hasText: "first" }).getByRole("button", { name: "Restore" }).click(); expect(await E(page, "getText")).toBe("Hello world");
});

test("configuration sidebar: plugins switch off/on without losing text; roles restrict editing; word limit", async ({ page }) => {
  await ed(page).click(); await page.keyboard.type("keep me");
  await expect(page.getByRole("button", { name: /Find and replace/ })).toBeVisible();
  await page.getByTestId("cfg-plugin-find").uncheck(); await expect(page.getByRole("button", { name: /Find and replace/ })).toHaveCount(0); expect(await E(page, "getText")).toContain("keep me");
  await page.getByTestId("cfg-plugin-find").check(); await expect(page.getByRole("button", { name: /Find and replace/ })).toBeVisible();
  await page.getByTestId("cfg-role").selectOption("viewer"); await ed(page).click(); await page.keyboard.type("nope"); expect(await E(page, "getText")).not.toContain("nope");
  await page.getByTestId("cfg-role").selectOption("editor"); await page.getByTestId("cfg-words").fill("3"); await E(page, "setHTML", "<p>one two three</p>"); await ed(page).click(); await page.keyboard.press("Control+End"); await page.keyboard.type(" four"); expect((await E(page, "getText")).trim()).toBe("one two three");
  await page.reload(); await expect(page.getByTestId("cfg-words")).toHaveValue("3");   // persisted
});

test("dark theme is applied and readable (screenshot saved for review)", async ({ page }, info) => {
  await page.getByTestId("cfg-theme").selectOption("dark"); const root = page.locator(".ue-root"); await expect(root).toHaveAttribute("data-theme", "dark");
  const [bg, fg] = await root.evaluate((el) => [getComputedStyle(el.querySelector(".ProseMirror")!).backgroundColor, getComputedStyle(el.querySelector(".ProseMirror")!).color]);
  const lum = (c: string) => { const m = c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
  const ratio = (Math.max(lum(bg), lum(fg)) + 0.05) / (Math.min(lum(bg), lum(fg)) + 0.05); expect(ratio).toBeGreaterThan(7);
  await E(page, "setHTML", "<h1>Dark</h1><p>Body <strong>bold</strong> <a href='https://example.com'>link</a></p><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>");
  await page.screenshot({ path: `artifacts/shots/dark-${info.project.name}.png`, fullPage: false });
});

test("mobile viewport: the page does not scroll sideways and the toolbar stays reachable", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 800 }); await page.reload(); await ed(page).click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); expect(overflow).toBeLessThanOrEqual(1);
  const bar = page.locator(".ue-toolbar"); await expect(bar).toBeVisible(); const box = await bar.boundingBox(); expect(box!.width).toBeLessThanOrEqual(376);
  const tiny = await page.locator(".ue-toolbar button").evaluateAll((bs) => bs.filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.width < 28 || r.height < 28); }).length); expect(tiny).toBe(0);
  await page.screenshot({ path: `artifacts/shots/mobile-${info.project.name}.png` });
});
