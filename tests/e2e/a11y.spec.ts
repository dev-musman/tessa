import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const violations = async (page: any) => (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v: any) => `${v.id} (${v.impact}): ${v.nodes.length} node(s) e.g. ${v.nodes[0].target.join(" ")} — ${v.help}`);

test("axe: no WCAG 2.1 A/AA violations on the main playground", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().waitFor();
  expect(await violations(page)).toEqual([]);
});

test("axe: email editor page", async ({ page }) => {
  await page.goto("/email.html"); await page.waitForFunction(() => (window as any).__email?.editor.getDocument().getElementById("intro"));
  expect(await violations(page)).toEqual([]);
});

test("axe: still clean with a table in the document (table toolbar) and the link dialog open", async ({ page }) => {
  await page.goto("/"); const ed = page.locator(".ProseMirror").first(); await ed.click(); await page.keyboard.type("hello");
  await page.getByRole("button", { name: "Insert table" }).click(); await page.getByRole("button", { name: "Insert 3 × 3 table" }).click();
  await page.locator(".ProseMirror td").first().click();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Control+k"); await expect(page.getByRole("dialog")).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("keyboard: each toolbar is one tab stop with arrow/Home/End roving; Escape returns to the editor", async ({ page }) => {
  await page.goto("/"); await page.locator(".ProseMirror").first().waitFor();
  const stops = await page.evaluate(() => Array.from(document.querySelectorAll("[role=toolbar]")).map((tb) => Array.from(tb.querySelectorAll<HTMLElement>("button,select,input")).filter((x) => x.tabIndex === 0).length));
  expect(stops[0]).toBe(1); expect(stops.every((n) => n <= 1)).toBe(true);
  await page.locator(".ue-toolbar [tabindex=\"0\"]").first().focus();
  const name = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  const a = await name(); await page.keyboard.press("ArrowRight"); const b = await name(); expect(b).not.toBe(a); expect(b).not.toBe("");
  await page.keyboard.press("ArrowLeft"); expect(await name()).toBe(a);
  await page.keyboard.press("End"); const last = await name(); expect(last).not.toBe(a); await page.keyboard.press("Home"); expect(await name()).toBe(a);
  await page.keyboard.press("Escape"); expect(await page.evaluate(() => document.activeElement?.classList.contains("ProseMirror"))).toBe(true);
});

test("the editor exposes an accessible name and textbox role", async ({ page }) => {
  await page.goto("/"); const ed = page.locator(".ProseMirror").first();
  await expect(ed).toHaveAttribute("role", "textbox"); await expect(ed).toHaveAttribute("aria-multiline", "true"); await expect(ed).toHaveAttribute("aria-label", /editor/i);
});
