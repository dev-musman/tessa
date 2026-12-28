import { describe, it, expect } from "vitest";
import { sanitizeFidelityHtml, FidelityDocument, scopeCss, patchDocument, DomHistory, HtmlEditor, commands as C } from "../src";

const EMAIL = `<!DOCTYPE html><html xmlns:v="urn:schemas-microsoft-com:vml"><head><meta charset="utf-8"><style>@media (max-width:600px){.w{width:100%!important}} .b{color:#123456}</style></head><body style="margin:0;background:#eee"><!--[if mso]><table role="presentation"><tr><td><![endif]--><table class="w" width="600" bgcolor="#ffffff" align="center"><tr><td style="padding:10px;background-color:#ff0000"><p id="s">Hello <b>world</b>. Second sentence.</p><img src="cid:logo" width="50"></td></tr></table><!--[if mso]></td></tr></table><![endif]--></body></html>`;

describe("sanitizer", () => {
  it("keeps tables, styles, @media and conditional comments inert", () => {
    const f = FidelityDocument.parse(EMAIL); const out = f.toFullHTML();
    expect(out).toContain("<!--[if mso]>"); expect(out).toContain("<![endif]-->");
    expect(out).toContain("@media"); expect(out).toContain("width:100% !important"); expect(out).toMatch(/<head>[\s\S]*<style>[\s\S]*<\/head>/); expect(out).toContain('bgcolor="#ffffff"'); expect(out).toContain("cid:logo");
    expect(f.report.styleBlocks).toBeGreaterThan(0);
  });
  it.each([
    `<p onclick="alert(1)">x</p>`, `<script>alert(1)</script><p>x</p>`, `<a href="javascript:alert(1)">x</a>`,
    `<iframe src="https://evil"></iframe>`, `<form action="x"><input></form>`, `<meta http-equiv="refresh" content="0;url=//evil"><p>x</p>`,
    `<base href="//evil/"><p>x</p>`, `<link rel="stylesheet" href="https://evil/x.css"><p>x</p>`,
    `<style>@import url(https://evil/x.css); p{color:red}</style><p>x</p>`, `<p style="background:url(javascript:alert(1))">x</p>`,
    `<!--[if mso]><script>alert(1)</script><img src=x onerror=alert(1)><![endif]--><p>x</p>`,
    `<!--[if mso]>--><script>alert(1)</script><!--<![endif]--><p>x</p>`, `<svg><script>alert(1)</script></svg><p>x</p>`,
  ])("neutralises %s", (html) => {
    const out = FidelityDocument.parse(html).toFullHTML();
    expect(out).not.toMatch(/<script/i); expect(out).not.toMatch(/\son\w+=/i); expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/<iframe|<form|<base|<link|http-equiv="refresh"|@import|evil\/x\.css/i);
  });
  it("enforces size limits", () => { expect(() => FidelityDocument.parse("<p>x</p>".repeat(50), { limits: { maxNodes: 20 } })).toThrow(); });
  it("rejects malformed doctype injection", () => { const r = sanitizeFidelityHtml(`<!DOCTYPE html [<!ENTITY x "y">]><p>x</p>`); expect(r.doctype ?? "").not.toContain("ENTITY"); });
});

describe("scopeCss", () => {
  it("prefixes selectors and maps body", () => {
    const o = scopeCss("body{margin:0} .a, p{color:red} @media (max-width:600px){.a{width:1px}}", ".s");
    expect(o).toContain(".s .a"); expect(o).toContain(".s p"); expect(o).not.toMatch(/(^|[{,}\s])body\s*\{/);
  });
});

describe("patchDocument", () => {
  it("preserves identity of unchanged nodes and changes only the diff", () => {
    const live = FidelityDocument.parse(EMAIL).doc; const td = live.querySelector("td")!; const img = live.querySelector("img")!;
    const next = FidelityDocument.parse(EMAIL.replace("Second sentence", "Edited sentence")).doc;
    const st = patchDocument(live, next);
    expect(live.querySelector("td")).toBe(td); expect(live.querySelector("img")).toBe(img);
    expect(live.body.textContent).toContain("Edited sentence"); expect(st.inserted + st.removed + st.replaced).toBe(0);
  });
  it("applies style attribute changes without touching siblings", () => {
    const live = FidelityDocument.parse(EMAIL).doc; const p = live.querySelector("p")!;
    patchDocument(live, FidelityDocument.parse(EMAIL.replace("padding:10px;background-color:#ff0000", "padding:10px;background-color:#00ff00")).doc);
    expect(live.querySelector("td")!.getAttribute("style")).toContain("#00ff00"); expect(live.querySelector("p")).toBe(p);
  });
});

describe("DomHistory", () => {
  it("undoes and redoes with the same nodes", () => {
    document.body.innerHTML = "<p id=a>one</p><p id=b>two</p>"; const a = document.getElementById("a")!; const b = document.getElementById("b")!;
    const h = new DomHistory(document.body, MutationObserver);
    h.transact(() => { a.textContent = "ONE"; b.setAttribute("style", "color:red"); });
    expect(h.undo()).toBeTruthy(); expect(a.textContent).toBe("one"); expect(b.hasAttribute("style")).toBe(false);
    expect(h.redo()).toBeTruthy(); expect(a.textContent).toBe("ONE"); expect(b.getAttribute("style")).toBe("color:red");
    expect(document.getElementById("a")).toBe(a); h.destroy();
  });
});

describe("commands", () => {
  const sel = (root: Element, text: string) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n: Text | null; while ((n = w.nextNode() as Text | null)) { const i = n.data.indexOf(text); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + text.length); return r; } } throw new Error("no text"); };
  it("bolds a word and toggles it off", () => {
    document.body.innerHTML = `<p>Hello world today</p>`; const root = document.body;
    expect(C.toggleInline(root, sel(root, "world"), "bold")).toBe(true); expect(root.innerHTML).toMatch(/^<p>Hello <(b|strong)>world<\/(b|strong)> today<\/p>$/);
    expect(C.isInlineActive(root, sel(root, "world"), "bold")).toBe(true);
    C.toggleInline(root, sel(root, "world"), "bold"); expect(root.querySelector("b")).toBeNull(); expect(root.textContent).toBe("Hello world today");
  });
  it("sets colour and link; rejects unsafe link", () => {
    document.body.innerHTML = `<p>Hello world</p>`; const root = document.body as HTMLElement;
    C.applyTextStyle(root, sel(root, "world"), { color: "#ff0000" }); expect(root.querySelector("span")!.getAttribute("style")).toContain("color");
    expect(C.setLink(root, sel(root, "Hello"), "https://example.com")).toBe(true); expect(root.querySelector("a")!.getAttribute("href")).toBe("https://example.com");
    expect(C.setLink(root, sel(root, "world"), "javascript:alert(1)")).toBe(false);
  });
  it("finds islands and flattens pasted blocks", () => {
    document.body.innerHTML = `<table><tr><td><p>A</p></td></tr></table><div>text<br>more</div>`;
    expect(C.findIslands(document.body).map((e) => e.tagName)).toEqual(["P", "DIV"]);
    const d = document.createElement("div"); d.innerHTML = "<p>a</p><p>b</p>"; expect(C.flattenToInline(d).textContent).toBe("a b".replace(" ", "")) ;
  });
});

describe("HtmlEditor (detached)", () => {
  const mk = (content = EMAIL) => new HtmlEditor(null, { content, isolation: "none", changeDebounceMs: 1 });
  it("scenario C: editing one sentence leaves everything else byte-identical", () => {
    const ed = mk(); const before = ed.getHTML();
    const p = ed.getDocument().getElementById("s")!; const t = Array.from(p.childNodes).find((n) => n.nodeType === 3 && n.textContent!.includes("Second"))!;
    t.textContent = t.textContent!.replace("Second", "Revised");
    const after = ed.getHTML(); expect(after).toBe(before.replace("Second", "Revised")); ed.destroy();
  });
  it("scenario J: setHTML with a modified inline style keeps unrelated nodes and is undoable", () => {
    const ed = mk(); const img = ed.getDocument().querySelector("img")!;
    ed.setHTML(ed.getFullHTML().replace("#ff0000", "#0000ff"));
    expect(ed.getHTML()).toContain("#0000ff"); expect(ed.getDocument().querySelector("img")).toBe(img);
    expect(ed.undo()).toBe(true); expect(ed.getHTML()).toContain("#ff0000"); ed.destroy();
  });
  it("exports without editor artefacts and rejects commands after destroy", () => {
    const ed = mk(); ed.getDocument().querySelector("p")!.setAttribute("contenteditable", "true");
    expect(ed.getHTML()).not.toContain("contenteditable"); ed.destroy(); expect(() => ed.getHTML()).toThrow();
  });
  it("applies commands through the selection", () => {
    const ed = mk(); const t = Array.from(ed.getDocument().getElementById("s")!.childNodes)[0] as Text;
    ed.getDocument().getElementById("s")!.setAttribute("contenteditable", "true");
    const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 5); ed.setRange(r);
    expect(ed.executeCommand("italic")).toBe(true); expect(ed.getHTML()).toMatch(/<(i|em)>Hello<\/(i|em)>/);
    expect(ed.undo()).toBe(true); expect(ed.getHTML()).not.toMatch(/<(i|em)>/); ed.destroy();
  });
});
