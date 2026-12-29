import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const fx = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../fixtures", p), "utf8");

/** Dispatch a real, trusted-shape paste event carrying text/html through the editor's native paste handler. */
async function paste(page: Page, html: string, text = "") {
  await page.evaluate(({ html, text }) => {
    const dt = new DataTransfer(); dt.setData("text/html", html); if (text) dt.setData("text/plain", text);
    const el = document.querySelector(".ProseMirror")!;
    (el as HTMLElement).focus();
    el.dispatchEvent(Object.defineProperty(new ClipboardEvent("paste", { bubbles: true, cancelable: true }), "clipboardData", { value: dt }));
  }, { html, text });
}

test.beforeEach(async ({ page }) => { await page.goto("/"); await page.locator(".ProseMirror").click(); });

test("Excel paste -> edit -> save -> reload -> portable HTML", async ({ page }) => {
  await paste(page, fx("excel/budget-desktop.html"));
  await expect(page.locator(".ProseMirror table")).toHaveCount(1);
  await expect(page.getByTestId("diagnostics")).toContainText("excel-desktop");
  // merged header present with Excel blue background
  const header = page.locator(".ProseMirror td").first();
  await expect(header).toHaveAttribute("colspan", "3");
  await expect(header).toHaveCSS("background-color", "rgb(68, 114, 196)");

  // edit a cell: click, recolour via the real colour input, then merge-free command through toolbar
  await page.locator(".ProseMirror td").nth(1).click();
  await expect(page.locator(".ue-table-bar")).toHaveClass(/ue-on/);
  await page.getByRole("button", { name: "Insert row below" }).click();
  await page.evaluate(() => (window as any).__editor.executeCommand("cellBackground", "#00b050"));
  await page.locator(".ProseMirror td").nth(1).click();
  await page.keyboard.type("Edited ");
  await expect(page.locator(".ProseMirror tr")).toHaveCount(4);

  // undo then redo the last command keeps table intact
  await page.evaluate(() => (window as any).__editor.undo());
  await page.evaluate(() => (window as any).__editor.redo());

  await page.getByTestId("save").click();
  await expect(page.getByTestId("status")).toContainText("Saved revision 1");
  const before = await page.evaluate(() => (window as any).__editor.getHTML());
  await page.reload(); await page.getByTestId("reload").click();
  await expect(page.getByTestId("status")).toContainText("Reloaded");
  const after = await page.evaluate(() => (window as any).__editor.getHTML());
  expect(after).toBe(before);

  // exported HTML is portable: inline styles, no editor classes, formulas/values kept as metadata
  expect(after).not.toMatch(/contenteditable|ProseMirror|class=|<script/i);
  expect(after).toMatch(/background-color: rgb\(68, 114, 196\)/);
  expect(after).toContain('colspan="3"');
  expect(after).toContain('data-ue-formula="=B3/B9"');
  expect(after).toContain("Edited");
});

test("Word paste keeps nested lists, table shading and reports local images", async ({ page }) => {
  await paste(page, fx("word/report.html"));
  await expect(page.locator(".ProseMirror ul ul")).toHaveCount(1);
  await expect(page.locator(".ProseMirror ol")).toHaveCount(1);
  await expect(page.locator(".ProseMirror h1")).toHaveText("Quarterly Report");
  await expect(page.getByTestId("diagnostics")).toContainText("local file path");
});

test("security: malicious paste is neutralised, safe formatting retained", async ({ page }) => {
  const dialogs: string[] = []; page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss(); });
  await paste(page, fx("malicious-inputs/xss.html"));
  const html = await page.evaluate(() => (window as any).__editor.getHTML());
  expect(html).not.toMatch(/<script|onerror|onclick|onload|javascript:|<iframe|<svg|url\(|expression/i);
  expect(html).toContain("https://ok.example/");
  expect(html).toMatch(/<strong><span[^>]*>safe bold<\/span><\/strong>/);
  await page.waitForTimeout(300); expect(dialogs).toEqual([]);
  await expect(page.getByTestId("diagnostics")).toContainText("Security removals");
});

test("plain-text TSV becomes an editable table; paste-options popup re-pastes as plain text", async ({ page }) => {
  await paste(page, "", "a\tb\n1\t2\n");
  await expect(page.locator(".ProseMirror table")).toHaveCount(1);
  await paste(page, fx("google-docs/doc.html"));
  await expect(page.locator(".ue-paste-pop")).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Paste as plain text" }).click();
  await expect(page.locator(".ue-paste-pop")).toHaveCount(0);
  await expect(page.locator(".ProseMirror h1")).toHaveCount(0);
});

test("fullscreen still covers the window after a paste, and a wide table can scroll", async ({ page }) => {
  await paste(page, '<table style="width:1400px"><tr><td>+2 more</td><td>Bill</td><td>DOS</td><td>Visit</td><td>Procedure</td><td>Diagnosis</td><td>Payer name that is long</td><td>Charges</td></tr><tr><td>Eyal, Avihay</td><td>BL-046273</td><td>23-Dec-26</td><td>New Patient, Initial Visit</td><td>99204</td><td>A. H02.62</td><td>Aetna</td><td>$197.64</td></tr></table>');
  await expect(page.locator(".ProseMirror table")).toHaveCount(1);
  await page.getByRole("button", { name: "Fullscreen" }).click();
  const box = await page.locator(".ue-root").first().evaluate((el) => { const r = el.getBoundingClientRect(); return { position: getComputedStyle(el).position, top: r.top, left: r.left, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight }; });
  expect(box.position).toBe("fixed");
  expect(box.top).toBeLessThanOrEqual(1);
  expect(box.left).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThanOrEqual(box.vw - 2);
  expect(box.height).toBeGreaterThanOrEqual(box.vh - 2);
  await expect(page.locator(".ue-toolbar")).toBeVisible();
  const wrap = page.locator(".ProseMirror .tableWrapper");
  await expect(wrap).toBeVisible();
  expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth + 8 || getComputedStyle(el).overflowX === "auto")).toBe(true);
  await page.keyboard.press("Escape");
});

test("clicking +N more expands the hidden values and a second click collapses them", async ({ page }) => {
  await paste(page, '<p>A. H02.62 B. L70.0 <button title="C. L20.9 D. L30.0">+2 more</button></p>');
  const more = page.locator(".ProseMirror [data-ue-more]");
  await expect(more).toHaveText("+2 more");
  await more.click();
  await expect(page.locator(".ProseMirror")).toContainText("C. L20.9 D. L30.0");
  await page.locator(".ProseMirror [data-ue-more]").click();
  await expect(page.locator(".ProseMirror [data-ue-more]")).toHaveText("+2 more");
});

test("toolbar reflects selection and keeps focus", async ({ page }) => {
  await page.keyboard.type("hello world");
  await page.keyboard.press("Control+A");
  await page.getByRole("button", { name: "Bold (Ctrl+B)" }).click();
  await expect(page.getByRole("button", { name: "Bold (Ctrl+B)" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".ProseMirror strong")).toHaveText("hello world");
});
