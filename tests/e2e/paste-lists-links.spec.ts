import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dir = path.dirname(fileURLToPath(import.meta.url));
/** Written by Excel itself (Publish as web page), not hand-made. */
const EXCEL = fs.readFileSync(path.resolve(dir, "../../fixtures/excel/range-real-excel.html"), "utf8");
const EXCEL_REPORT = fs.readFileSync(path.resolve(dir, "../../fixtures/excel/statement-follow-up-report.html"), "utf8");
const EXCEL_REPORT_TEXT = fs.readFileSync(path.resolve(dir, "../../fixtures/excel/statement-follow-up-report.txt"), "utf8");
const excelTable = (table: string) => EXCEL.replace(/<table[\s\S]*<\/table>/, table);
const html = (page: Page) => page.evaluate(() => (window as any).__editor.getHTML() as string);
const set = (page: Page, h: string) => page.evaluate((h) => { (window as any).__editor.setHTML(h); }, h);
async function paste(page: Page, h: string, text = "x") {
  await page.evaluate(({ h, text }) => {
    const dt = new DataTransfer(); if (h) dt.setData("text/html", h); dt.setData("text/plain", text);
    // Excel also puts a picture of the cells on the clipboard; it must not win over the table
    if (h) dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
    const el = document.querySelector<HTMLElement>(".ProseMirror")!; el.focus();
    el.dispatchEvent(Object.defineProperty(new ClipboardEvent("paste", { bubbles: true, cancelable: true }), "clipboardData", { value: dt }));
  }, { h, text });
}
const grid = "<table><tbody>" + [1, 2, 3].map((r) => "<tr>" + [1, 2, 3].map((c) => `<td><p>${r}${c}</p></td>`).join("") + "</tr>").join("") + "</tbody></table>";
/** The document is valid and survives being saved and opened again. */
const reopens = async (page: Page) => expect(await page.evaluate(() => { const e = (window as any).__editor; e.doc.check(); const h = e.getHTML(), at = e.getSelection(); e.setJSON(JSON.parse(JSON.stringify(e.getJSON()))); const same = e.getHTML() === h; e.setSelection(at); return same; })).toBe(true);
const cells = (page: Page) => page.locator(".ProseMirror tr").evaluateAll((rs) => rs.map((r) => [...r.children].map((c) => c.textContent)));

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  // the resets Tailwind's base styles apply to the host page
  await page.evaluate(() => { const s = document.createElement("style"); s.textContent = "*{border-width:0;border-style:solid}ol,ul{list-style:none;margin:0;padding:0}a{color:inherit;text-decoration:inherit}h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit;margin:0}img{display:block}"; document.head.prepend(s); });
  await page.locator(".ProseMirror").click();
});

test("a range copied from Excel keeps its look, without blank rows or lines, and typing continues below", async ({ page }) => {
  await paste(page, EXCEL);
  expect(await cells(page)).toEqual([["Ticket report"], ["Ticket", "Site", "Hours", "Cost", "Due"], ["T-100", "Open ticket", "7.5", "$1,234.50", "09/12/2025"], ["T-101", "help@example.com", "2", "$99.00", "19/12/2025"], ["Total", "", "9.5", "$1,333.50", ""], ["Line oneLine two", "Red and strike", "00123", "", ""]]);
  const td = page.locator(".ProseMirror td");
  await expect(td.first()).toHaveAttribute("colspan", "5"); await expect(td.first()).toHaveCSS("background-color", "rgb(19, 69, 139)"); await expect(td.first()).toHaveCSS("text-align", "center");
  await expect(td.nth(8)).toHaveCSS("text-align", "right"); await expect(td.nth(8)).toHaveCSS("border-bottom-style", "solid");
  expect(await html(page)).toMatch(/^<table/); await reopens(page);
  await page.keyboard.type("below"); expect(await html(page)).toMatch(/<\/table><p>below<\/p>$/);
});

test("a real Excel report copied with the fragment inside the table keeps merges, colours and the last row", async ({ page }) => {
  expect(EXCEL_REPORT.indexOf("<table")).toBeLessThan(EXCEL_REPORT.indexOf("<!--StartFragment-->"));
  await paste(page, EXCEL_REPORT, EXCEL_REPORT_TEXT);
  await expect(page.locator(".ProseMirror table")).toHaveCount(1);
  const report = (await cells(page)).map((row) => row.map((c) => (c ?? "").replace(/\s+/g, " ").trim()));
  expect(report).toEqual(expect.arrayContaining([
    ["Statement Follow Up Report"],
    ["Contact Established with Patient", "73"],
    ["Description", "Count", "Balance"],
    ["Foreign Language", "24", "$5,715.06"],
    ["Sub-Total", "170", "$41,885.74"],
  ]));
  const title = page.locator(".ProseMirror td").first();
  await expect(title).toHaveAttribute("colspan", "3");
  await expect(title).toHaveCSS("background-color", "rgb(48, 84, 150)");
  await expect(title.locator("span").first()).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(page.locator(".ProseMirror td", { hasText: "Foreign Language" })).toHaveCSS("border-left-style", "solid");
  await reopens(page);
});

test("Excel cells pasted into a table fill it from the cursor, growing it if needed; one undo restores it", async ({ page }) => {
  const block = excelTable("<table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>");
  await set(page, grid); await page.locator(".ProseMirror td").first().click(); await paste(page, block);
  expect(await cells(page)).toEqual([["A", "B", "13"], ["C", "D", "23"], ["31", "32", "33"]]);
  await page.keyboard.press("Control+z"); expect(await cells(page)).toEqual([["11", "12", "13"], ["21", "22", "23"], ["31", "32", "33"]]);
  await page.locator(".ProseMirror td").nth(8).click(); await paste(page, block);
  expect(await cells(page)).toEqual([["11", "12", "13", ""], ["21", "22", "23", ""], ["31", "32", "A", "B"], ["", "", "C", "D"]]); await reopens(page);
});

test("one Excel cell pastes as text; paste options replace the paste", async ({ page }) => {
  await page.keyboard.type("ab"); await paste(page, excelTable("<table><tr><td>Only cell</td></tr></table>"), "Only cell");
  await expect(page.locator(".ProseMirror table")).toHaveCount(0); await expect(page.locator(".ProseMirror p")).toHaveText("abOnly cell");
  await set(page, "<p></p>"); await page.locator(".ProseMirror").click(); await paste(page, EXCEL, "a\tb");
  await expect(page.locator(".ue-paste-pop")).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Paste as plain text" }).click(); await expect(page.locator(".ProseMirror table")).toHaveCount(0);
  await expect(page.locator(".ue-paste-pop")).toHaveCount(0);
});

for (const [name, tag, style] of [["Bulleted list", "ul", "disc"], ["Numbered list", "ol", "decimal"]] as const) test(`${name}: visible on pages with a CSS reset; Enter, Tab, Shift+Tab and leaving the list`, async ({ page }) => {
  await page.getByRole("button", { name }).click(); await page.keyboard.type("one"); await page.keyboard.press("Enter"); await page.keyboard.type("two");
  await expect(page.locator(`.ProseMirror > ${tag} > li`)).toHaveCount(2);
  await expect(page.locator(`.ProseMirror ${tag}`)).toHaveCSS("list-style-type", style); await expect(page.locator(`.ProseMirror ${tag}`)).toHaveCSS("padding-left", "28px");
  await page.keyboard.press("Tab"); await expect(page.locator(`.ProseMirror ${tag} ${tag} li`)).toHaveText("two");
  await page.keyboard.press("Shift+Tab"); await expect(page.locator(`.ProseMirror ${tag} ${tag}`)).toHaveCount(0);
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await page.keyboard.type("after");
  expect(await html(page)).toBe(`<${tag}><li><p>one</p></li><li><p>two</p></li></${tag}><p>after</p>`);
});

test("lists: selected lines become items; bold continues on the next item; a new checklist item is unchecked; Shift+Enter breaks the line", async ({ page }) => {
  await set(page, "<p>a</p><p>b</p><p>c</p>"); await page.keyboard.press("Control+a"); await page.getByRole("button", { name: "Bulleted list" }).click(); await expect(page.locator(".ProseMirror > ul > li")).toHaveCount(3);
  await set(page, "<p></p>"); await page.locator(".ProseMirror").click(); await page.getByRole("button", { name: "Bulleted list" }).click(); await page.keyboard.press("Control+b"); await page.keyboard.type("x"); await page.keyboard.press("Enter"); await page.keyboard.type("y"); await page.keyboard.press("Shift+Enter"); await page.keyboard.type("z");
  expect(await html(page)).toBe("<ul><li><p><strong>x</strong></p></li><li><p><strong>y<br>z</strong></p></li></ul>");
  await set(page, '<ul><li data-ue-task="done"><p>done</p></li></ul>'); await page.locator(".ProseMirror li p").click(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.type("next");
  expect(await html(page)).toMatch(/data-ue-task="done"[^>]*><p>done<\/p><\/li><li data-ue-task="todo"[^>]*><p>next/);
});

test("links: click shows options, Open and Ctrl+click open a new tab, edit and remove work", async ({ page, context }) => {
  await context.route("https://example.com/**", (r) => r.fulfill({ contentType: "text/html", body: "ok" }));
  await set(page, '<p>see <a href="https://example.com/a">my link</a> now</p>'); const link = page.locator(".ProseMirror a"); const pop = page.getByRole("dialog", { name: "Link options" });
  await expect(link).toHaveCSS("text-decoration-line", "underline"); await expect(link).toHaveCSS("cursor", "pointer");
  const opened = async (run: () => Promise<void>) => { const [p] = await Promise.all([context.waitForEvent("page"), run()]); await p.waitForLoadState(); const r = { url: p.url(), opener: await p.evaluate(() => window.opener) }; await p.close(); return r; };
  await link.click(); await expect(pop).toBeVisible(); await page.waitForTimeout(400); await expect(pop).toBeVisible();
  expect(await opened(() => pop.getByRole("button", { name: "Open link" }).click())).toEqual({ url: "https://example.com/a", opener: null });
  expect(await opened(() => pop.getByRole("link").click())).toEqual({ url: "https://example.com/a", opener: null });
  expect((await opened(() => link.click({ modifiers: ["Control"] }))).url).toBe("https://example.com/a");
  await link.click(); await page.keyboard.press("Escape"); await expect(pop).toHaveCount(0);
  await link.click(); await pop.getByRole("button", { name: "Edit link" }).click(); await page.getByLabel("URL, email or phone").fill("https://example.com/b"); await page.getByRole("button", { name: "Apply" }).click(); await expect(link).toHaveAttribute("href", "https://example.com/b"); await expect(link).toHaveText("my link");
  await link.click(); await pop.getByRole("button", { name: "Remove link" }).click(); await expect(link).toHaveCount(0); await expect(page.locator(".ProseMirror p")).toHaveText("see my link now"); await expect(pop).toHaveCount(0);
  await expect(page).toHaveURL(/localhost/);
});

test("links: pasted and typed addresses become links; read-only links open in a new tab; unsafe links never open", async ({ page, context }) => {
  await context.route("https://example.com/**", (r) => r.fulfill({ contentType: "text/html", body: "ok" }));
  await paste(page, "", "See https://example.com/x. Mail help@example.com");
  await expect(page.locator(".ProseMirror a")).toHaveCount(2); expect(await page.locator(".ProseMirror a").evaluateAll((a) => a.map((x) => x.getAttribute("href")))).toEqual(["https://example.com/x", "mailto:help@example.com"]);
  await set(page, "<p></p>"); await page.locator(".ProseMirror").click(); await page.keyboard.type("https://example.com/t"); await page.keyboard.press("Enter"); await expect(page.locator(".ProseMirror a")).toHaveAttribute("href", "https://example.com/t"); await expect(page.locator(".ProseMirror p")).toHaveCount(2);
  await set(page, "<p>https://example.com/kept-as-text</p>"); await expect(page.locator(".ProseMirror a")).toHaveCount(0); // loading content never changes it
  await set(page, '<p><a href="https://example.com/r">read</a></p>'); await page.getByLabel("Read-only").check();
  const [p] = await Promise.all([context.waitForEvent("page"), page.locator(".ProseMirror a").click()]); expect(p.url()).toBe("https://example.com/r"); await p.close();
  await page.getByLabel("Read-only").uncheck();
  const dialogs: string[] = []; page.on("dialog", (d) => { dialogs.push(d.message()); void d.dismiss(); });
  await page.evaluate(() => (window as any).__editor.setJSON({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "bad", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }] }));
  await page.locator(".ProseMirror a").click({ modifiers: ["Control"] }); await page.waitForTimeout(300); expect(dialogs).toEqual([]); expect(context.pages()).toHaveLength(1);
});
