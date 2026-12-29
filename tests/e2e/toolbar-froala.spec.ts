import { test, expect } from "@playwright/test";

const html = (page: import("@playwright/test").Page) => page.evaluate(() => (window as any).__editor.getHTML() as string);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.locator(".ProseMirror").first().click();
});

test("toolbar applies and removes bold, colour, heading, alignment, line spacing and clear formatting", async ({ page }) => {
  await page.keyboard.type("Hello");
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Bold (Ctrl+B)" }).click();
  expect(await html(page)).toMatch(/<strong>Hello<\/strong>/);
  await page.getByRole("button", { name: "Bold (Ctrl+B)" }).click();
  expect(await html(page)).not.toMatch(/strong/);

  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Text color" }).click();
  await page.getByRole("button", { name: "#ff0000" }).first().click();
  expect(await html(page)).toMatch(/color:\s*(#ff0000|rgb\(255,\s*0,\s*0\))/);

  await page.getByRole("combobox", { name: "Style" }).selectOption("2");
  expect(await html(page)).toMatch(/<h2[\s>]/);
  await page.getByRole("button", { name: "Align center" }).click();
  expect(await html(page)).toMatch(/text-align:\s*center/);
  await page.getByLabel("Line spacing").selectOption("1.5");
  expect(await html(page)).toMatch(/line-height:\s*1\.5/);

  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Clear formatting" }).click();
  const cleared = await html(page);
  expect(cleared).toContain("Hello");
  expect(cleared).not.toMatch(/color:|text-align|line-height|<h2/);
});

test("keyboard shortcuts format, undo, redo and open the link dialog", async ({ page }) => {
  await page.keyboard.type("Word");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+i");
  await page.keyboard.press("Control+u");
  expect(await html(page)).toMatch(/<(strong|em|u)[\s>]/);
  await page.keyboard.press("Control+z");
  expect(await html(page)).not.toMatch(/<u[\s>]/);
  await page.keyboard.press("Control+y");
  expect(await html(page)).toMatch(/<u[\s>]/);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Insert link" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("fullscreen fills the window and Escape leaves it; image URL insert refuses javascript", async ({ page }) => {
  await page.getByRole("button", { name: "Fullscreen" }).click();
  await expect(page.locator(".ue-root").first()).toHaveClass(/ue-fullscreen/);
  expect(await page.locator(".ue-root").first().evaluate((el) => getComputedStyle(el).position)).toBe("fixed");
  await page.locator(".ProseMirror").first().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" @joh");
  const list = page.getByRole("listbox", { name: "Suggestions" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("option").first()).toContainText("John Smith");
  const mentionBox = await list.evaluate((el) => { const r = el.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 40, inView: r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1 }; });
  expect(mentionBox.visible).toBe(true);
  expect(mentionBox.inView).toBe(true);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(page.locator(".ue-root").first()).toHaveClass(/ue-fullscreen/);
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("search", { name: "Find and replace" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("search", { name: "Find and replace" })).toBeHidden();
  await expect(page.locator(".ue-root").first()).toHaveClass(/ue-fullscreen/);
  await page.getByRole("button", { name: "Insert or edit link (Ctrl+K)" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".ue-root").first()).toHaveClass(/ue-fullscreen/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ue-root").first()).not.toHaveClass(/ue-fullscreen/);

  await page.getByRole("button", { name: "Insert image from URL" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel(/Image URL/).fill("javascript:alert(1)");
  await dlg.getByRole("button", { name: "Insert" }).click();
  await expect(dlg.getByRole("alert")).toContainText("not allowed");
  await dlg.getByLabel(/Image URL/).fill("https://example.com/a.png");
  await dlg.getByLabel("Alternative text").fill("diagram");
  await dlg.getByRole("button", { name: "Insert" }).click();
  await expect(page.getByRole("img", { name: "diagram" })).toHaveAttribute("src", "https://example.com/a.png");
});

test("unsafe pasted HTML is removed and a Word-style paste keeps bold and a list", async ({ page }) => {
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/html", '<p onclick="alert(1)"><b>Safe</b><script>alert(1)<\/script><a href="javascript:alert(1)">x</a></p><ul><li>One</li></ul>');
    dt.setData("text/plain", "Safe x One");
    const el = document.querySelector<HTMLElement>(".ProseMirror")!;
    el.dispatchEvent(Object.defineProperty(new ClipboardEvent("paste", { bubbles: true, cancelable: true }), "clipboardData", { value: dt }));
  });
  const out = await html(page);
  expect(out).toContain("Safe");
  expect(out).toMatch(/<ul/);
  expect(out).not.toMatch(/script|onclick|javascript:/i);
});
