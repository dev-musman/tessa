import { test, expect } from "@playwright/test";

const ready = async (page: any) => { await page.goto("/email.html"); await page.waitForFunction(() => (window as any).__email?.editor.getDocument().getElementById("intro")); };
const html = (page: any) => page.evaluate(() => (window as any).__email.editor.getFullHTML() as string);

test("scenario C: edit one sentence in an imported complex email; nothing else changes", async ({ page }) => {
  await ready(page); const before = await html(page);
  expect(before).toContain("<!--[if mso]>"); expect(before).toContain("@media");
  const intro = page.frameLocator("iframe").locator("#intro");
  await intro.getByText("Revenue grew steadily").dblclick({ position: { x: 20, y: 8 } }); // selects the word "Revenue"
  await page.keyboard.type("Income "); // Chromium on Windows selects the trailing space with the word
  const after = await html(page);
  expect(after.replace(/Income(?:&nbsp;|\s)+grew/, "Income grew")).toBe(before.replace("Revenue grew", "Income grew")); // word-selection differs per engine: WebKit does not select the trailing space
  await page.evaluate(() => (window as any).__email.editor.undo()); expect(await html(page)).toBe(before);
});

test("formatting via toolbar changes only the selection; export has no editor artefacts", async ({ page }) => {
  await ready(page); const before = await html(page);
  await page.frameLocator("iframe").locator("#intro").getByText("Revenue grew steadily").dblclick({ position: { x: 150, y: 8 } });
  await page.getByRole("button", { name: "Bold" }).click();
  const after = await html(page); expect(after).toMatch(/<(b|strong)>\w+\s?<\/(b|strong)>/); expect(after).not.toMatch(/contenteditable|data-ue/);
  expect(after.replace(/<\/?(b|strong)>/g, "")).toBe(before.replace(/<\/?(b|strong)>/g, ""));
});

test("scenario J: edit inline style in source; unrelated DOM nodes keep identity; undoable", async ({ page }) => {
  await ready(page);
  await page.evaluate(() => { const d = (window as any).__email.editor.getDocument(); d.querySelector("img").__mark = 1; d.getElementById("intro").__mark = 1; });
  await page.getByRole("button", { name: "Source" }).click(); await expect(page.locator(".cm-content")).toBeVisible();
  await page.evaluate(() => { const s = (window as any).__email.getSource(); s.setValue(s.getValue().replace("background-color:#111827", "background-color:#ff0000")); });
  await page.getByRole("button", { name: "Apply source" }).click();
  const r = await page.evaluate(() => { const d = (window as any).__email.editor.getDocument(); return { img: d.querySelector("img").__mark, intro: d.getElementById("intro").__mark, td: d.querySelector("td[align=left]")?.getAttribute("style") }; });
  expect(r).toMatchObject({ img: 1, intro: 1 }); expect(r.td).toContain("#ff0000");
  await page.evaluate(() => (window as any).__email.editor.undo()); expect(await html(page)).toContain("#111827");
});

test("security: scripts/handlers in source never execute; remote images are blocked by default", async ({ page }) => {
  const requests: string[] = [], failed: string[] = []; page.on("request", (r) => requests.push(r.url())); page.on("requestfailed", (r) => failed.push(r.url() + " " + r.failure()?.errorText));
  await ready(page);
  await page.evaluate(() => { (window as any).__pwn = 0; const e = (window as any).__email.editor; e.setHTML(`<p>x</p><img src="x" onerror="window.top.__pwn=1"><script>window.top.__pwn=2</script><img src="https://tracker.invalid/p.gif" width="1" height="1"><a href="javascript:window.top.__pwn=3">l</a>`); });
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as any).__pwn)).toBe(0);
  const out = await html(page); expect(out).not.toMatch(/onerror|<script|javascript:/i);
  // Chromium reports the attempt, but the CSP refuses it before any network I/O: every attempt must have failed with "csp"
  const tr = requests.filter((u) => u.includes("tracker.invalid")); expect(tr.every((u) => failed.some((f) => f.startsWith(u) && /csp/i.test(f)))).toBe(true);
  await page.frameLocator("iframe").locator("a").click().catch(() => {}); expect(await page.evaluate(() => (window as any).__pwn)).toBe(0);
  expect(await page.locator("iframe").getAttribute("sandbox")).toBe("allow-same-origin");
});

test("email export reports compatibility findings and requires confirmation to send", async ({ page }) => {
  await ready(page); await page.getByRole("button", { name: "Export email HTML" }).click();
  await expect(page.locator("#export-info")).toContainText("static analysis only");
  page.once("dialog", (d) => d.dismiss()); await page.getByRole("button", { name: "Send test…" }).click();
  await expect(page.locator("#export-info")).toContainText("CONFIRMATION_REQUIRED");
});
