import { describe, it, expect, beforeEach, vi } from "vitest";
import { Tessa } from "../src";
import { conversionReport } from "@dev-usma-07/email";
import { loadFixture } from "@dev-usma-07/test-utils";

beforeEach(() => {
  (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
  (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  URL.createObjectURL = vi.fn(() => "blob:x/1"); document.body.innerHTML = '<div id="a"></div>';
});

describe("rich-text -> email export", () => {
  it("exports a table document as email HTML with tables, inline styles, plain text and a validation report", () => {
    const ed = new Tessa("#a", { content: `<p style="color:#ff0000">Hello <a href="https://example.com">site</a></p><table><tbody><tr><td style="background-color:#e0e7ff;width:200px">Cell</td></tr></tbody></table>` });
    const r = ed.getEmailHTML({ preheader: "Preview" });
    expect(r.html).toMatch(/^<!DOCTYPE html>/); expect(r.html).toContain("bgcolor"); expect(r.text).toContain("site (https://example.com)");
    expect(r.html).not.toMatch(/contenteditable|ProseMirror/); expect(Array.isArray(r.validation.issues)).toBe(true); ed.destroy();
  });
});

describe("mode conversion report", () => {
  it("reports what rich-text conversion would lose from a complex email, and nothing for identical content", () => {
    const tpl = loadFixture("email/complex-template.html");
    const ed = new Tessa("#a", { content: tpl }); const rich = ed.getHTML(); ed.destroy();
    const rep = conversionReport(tpl, rich);
    expect(rep.lossy).toBe(true); expect(rep.lost.map((l) => l.feature)).toEqual(expect.arrayContaining(["conditional-comment"]));
    expect(conversionReport(tpl, tpl)).toMatchObject({ lossy: false, lost: [] });
  });
});
