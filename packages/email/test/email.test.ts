import { describe, it, expect } from "vitest";
import { toEmailHtml, validateEmail, bulletproofButton, importEml, sendTestEmail, EmailError } from "../src";
import { FidelityDocument } from "@dev-usma-07/html-fidelity";
import { loadFixture } from "@dev-usma-07/test-utils";

const TPL = loadFixture("email/complex-template.html");
const by = (r: ReturnType<typeof validateEmail>, code: string) => r.issues.filter((i) => i.code === code);

describe("toEmailHtml (scenario H)", () => {
  const out = toEmailHtml(TPL);
  const doc = FidelityDocument.parse(out.html).doc;
  it("inlines class rules and keeps responsive/pseudo rules residual in <head>", () => {
    expect(doc.querySelector("td.stat")!.getAttribute("style")).toContain("background-color");
    expect(doc.querySelector("h1")!.getAttribute("style")).toContain("font-size:28px");
    const css = doc.head.querySelector("style")!.textContent!;
    expect(css).toContain("@media"); expect(css).toContain(".cta:hover"); expect(css).not.toContain(".stat {");
    expect(out.html).toContain("width:100% !important");
  });
  it("keeps conditional comments, VML button and mirrors Outlook attributes", () => {
    expect(out.html).toContain("<!--[if mso]><v:roundrect"); expect(out.html).toContain("<!--[if !mso]><!-->"); expect(out.html).toContain("<!--<![endif]-->");
    expect(doc.querySelector("td.stat")!.getAttribute("bgcolor")).toBe("#e0e7ff");
    expect(out.stats.mirroredAttributes).toBeGreaterThan(0);
  });
  it("preserves the unrelated content and has no editor artefacts or scripts", () => {
    expect(out.html).not.toMatch(/contenteditable|data-ue|<script/i); expect(doc.getElementById("intro")!.textContent).toContain("Revenue grew");
    expect(out.html).toMatch(/^<!DOCTYPE html>/); expect(out.html).toContain("charset");
  });
  it("is idempotent", () => { const again = toEmailHtml(out.html); expect(again.html).toBe(out.html); });
  it("plain text alternative lists links and skips hidden preheader", () => {
    expect(out.text).toContain("Quarterly update"); expect(out.text).toContain("View report (https://example.com/report)"); expect(out.text).not.toContain("Your Q3 numbers");
  });
  it("moves data: images to cid attachments", () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const r = toEmailHtml(`<p>x</p><img src="data:image/png;base64,${png}" alt="a">`, { images: "cid" });
    expect(r.inlineAttachments).toHaveLength(1); expect(r.html).toContain(`src="cid:${r.inlineAttachments[0].cid}"`); expect(r.inlineAttachments[0].data.length).toBeGreaterThan(20);
  });
  it("adds a hidden preheader", () => { expect(toEmailHtml("<p>x</p>", { preheader: "Preview text" }).html).toMatch(/display:none[^>]*>Preview text/); });
  it("rejects unsafe input rather than exporting it", () => {
    const r = toEmailHtml(`<p onclick="x()">a</p><script>alert(1)</script>`); expect(r.html).not.toMatch(/onclick|<script/);
    expect(() => toEmailHtml("x".repeat(6 * 1024 * 1024))).toThrow(EmailError);
  });
});

describe("validateEmail", () => {
  it("flags Gmail/Outlook specifics, with the profile named", () => {
    const r = validateEmail(`<html><head><style>.a{position:absolute;display:flex;color:rgb(255 0 0)} @media not all and (min-width:600px){.a{color:red}}</style></head><body><div class="a" style="box-shadow:0 0 1px #000;max-width:300px;border-radius:4px">x</div><img src="/rel.png"></body></html>`);
    expect(by(r, "gmail-unsupported-property").map((i) => i.detail)).toEqual(expect.arrayContaining([expect.stringContaining("box-shadow")]));
    expect(by(r, "gmail-modern-color")[0].severity).toBe("error"); expect(by(r, "gmail-media-syntax")).toHaveLength(1);
    expect(by(r, "outlook-unsupported-property").length).toBeGreaterThan(0); expect(by(r, "relative-image-url")).toHaveLength(1); expect(by(r, "image-missing-alt")).toHaveLength(1);
  });
  it("flags the Gmail <style> size limit and body styles", () => {
    const r = validateEmail(`<html><head><style>${".x{color:red}".repeat(1500)}</style></head><body><style>p{color:red}</style><p>a</p></body></html>`);
    expect(by(r, "gmail-style-limit")).toHaveLength(1); expect(by(r, "gmail-style-in-body")).toHaveLength(1);
  });
  it("can be limited to chosen profiles", () => { expect(validateEmail(`<div style="position:absolute">x</div>`, { profiles: ["apple-mail"] }).issues.filter((i) => i.profile === "gmail-web")).toHaveLength(0); });
  it("passes the complex template without errors", () => { expect(validateEmail(TPL).issues.filter((i) => i.severity === "error")).toEqual([]); });
  it("reports remote images and tracking pixels as info", () => { const r = validateEmail(`<img src="https://t.example/p.gif" width="1" height="1" alt="">`); expect(by(r, "remote-images")).toHaveLength(1); expect(by(r, "tracking-pixel")).toHaveLength(1); });
});

describe("bulletproofButton", () => {
  it("round-trips through the sanitiser with the VML intact", () => {
    const html = `<html xmlns:v="urn:schemas-microsoft-com:vml"><body>${bulletproofButton({ href: "https://example.com/a?b=1&c=2", label: "Go <now>" })}</body></html>`;
    const out = toEmailHtml(html).html; expect(out).toContain("<v:roundrect"); expect(out).toContain("Go &lt;now&gt;"); expect(out).not.toContain("<now>");
  });
  it("rejects javascript: hrefs", () => { expect(() => bulletproofButton({ href: "javascript:alert(1)", label: "x" })).toThrow(); });
});

describe("EML import", () => {
  it("parses headers, html and cid images", async () => {
    const eml = await importEml(loadFixture("email/sample.eml"));
    expect(eml.subject).toBe("Logo test"); expect(eml.from).toBe("jane@example.com"); expect(eml.to).toEqual(["bob@example.com"]);
    expect(eml.html).toContain("cid:logo123"); expect(eml.cidMap.logo123).toMatch(/^data:image\/png;base64,/);
  });
  it("rejects oversized input", async () => { await expect(importEml("x".repeat(100), { maxBytes: 10 })).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" }); });
});

describe("sendTestEmail", () => {
  const msg = { to: ["a@example.com"], subject: "s", html: "<p>x</p>", text: "x", inlineAttachments: [] };
  it("never sends without confirmation or adapter", async () => {
    let sent = 0; const adapter = { sendTest: async () => { sent++; return { id: "1" }; } };
    await expect(sendTestEmail(adapter, msg, () => false)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    await expect(sendTestEmail(undefined, msg, () => true)).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    await expect(sendTestEmail(adapter, { ...msg, to: ["bad"] }, () => true)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(sent).toBe(0); await expect(sendTestEmail(adapter, msg, () => true)).resolves.toEqual({ id: "1" }); expect(sent).toBe(1);
  });
});
