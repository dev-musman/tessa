import { describe, it, expect, afterEach } from "vitest";
import fc from "fast-check";
import { Tessa } from "@dev-usma-07/core";

const eds: Tessa[] = [];
function mk(html = "<p></p>") { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html }); eds.push(e); return e; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });

const DANGEROUS = /<script|<iframe|<object|<embed|<svg|<math|<form|<link|<meta|<base|\son[a-z]+\s*=|javascript:|vbscript:|data:text\/html|expression\s*\(|@import|url\(\s*["']?https?:/i;

const evil = fc.constantFrom(
  "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "<a href=\"javascript:alert(1)\">x</a>", "<a href=\" jav&#x09;ascript:alert(1)\">x</a>", "<svg onload=alert(1)><script>1</script></svg>",
  "<iframe src=//evil></iframe>", "<style>@import 'https://evil/x.css'; p{background:url(https://evil/p.png)}</style>", "<p style=\"background:url(https://evil/x);width:expression(alert(1))\">s</p>",
  "<math><mi xlink:href=javascript:alert(1)>x</mi></math>", "<form action=//evil><input name=a></form>", "<object data=//evil></object>", "<meta http-equiv=refresh content='0;url=//evil'>",
  "<b onclick=alert(1)>b</b>", "<link rel=stylesheet href=//evil/x.css>", "<base href=//evil/>", "<a href=\"data:text/html,<script>alert(1)</script>\">d</a>", "<div style=\"behavior:url(x.htc)\">b</div>",
  "<table><tr><td onmouseover=alert(1)>c</td></tr></table>", "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\"></noscript>", "<template><script>alert(1)</script></template>",
);
const benign = fc.constantFrom("<p>text</p>", "<b>bold</b>", "<ul><li>a</li><li>b</li></ul>", "<table><tr><td>1</td><td>2</td></tr></table>", "plain", "<h2>h</h2>", "</div>", "<p><b><i>", "&lt;&amp;&gt;", "<td>orphan</td>", "<li>orphan</li>", "\u0000‮");
const soup = fc.array(fc.oneof(evil, benign), { minLength: 1, maxLength: 12 }).map((a) => a.join(""));

describe("fuzz: untrusted HTML can never put executable or remote-loading markup in the document", () => {
  it("setHTML / insertHTML / getHTML on random tag soup", () => {
    fc.assert(fc.property(soup, (html) => {
      const e = mk(); e.setHTML(html); expect(e.getHTML()).not.toMatch(DANGEROUS);
      e.insertHTML(html); const out = e.getHTML(); expect(out).not.toMatch(DANGEROUS);
      const e2 = mk(out); expect(e2.getHTML()).toBe(out);                       // stable after one more load: no mutation-XSS drift
      e.destroy(); e2.destroy(); eds.length = 0;
    }), { numRuns: 120 });
  });
  it("the live DOM (not just the export) contains nothing executable", () => {
    fc.assert(fc.property(soup, (html) => { const e = mk(); e.setHTML(html); const d = e.view.dom; expect(d.querySelector("script,iframe,object,embed,form,link,meta,base,svg,math")).toBeNull(); expect([...d.querySelectorAll("*")].some((n) => [...n.attributes].some((a) => /^on/i.test(a.name)))).toBe(false); e.destroy(); eds.length = 0; }), { numRuns: 60 });
  });
  it("arbitrary strings (including broken markup and control characters) never throw", () => {
    fc.assert(fc.property(fc.string({ maxLength: 400 }), fc.array(fc.constantFrom("<", ">", "&", "\"", "'", "<td>", "</table>", "<table>", "<li>", "<!--", "-->", "\u0000", "\ud800"), { maxLength: 30 }), (s, bits) => {
      const e = mk(); expect(() => { e.setHTML(s + bits.join("")); e.getHTML(); e.getJSON(); e.getText(); }).not.toThrow(); e.destroy(); eds.length = 0;
    }), { numRuns: 150 });
  });
  it("random table/row/cell soup always yields a structurally valid document", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom("<table>", "</table>", "<tr>", "</tr>", "<td>", "<td colspan=3>", "<td rowspan=2>", "<th>", "</td>", "x", "<p>p</p>", "<ul><li>l</li></ul>", "<td colspan=999999>", "<td rowspan=-4>"), { minLength: 1, maxLength: 40 }), (parts) => {
      const e = mk(); e.setHTML(parts.join("")); expect(() => e.view.state.doc.check()).not.toThrow(); e.destroy(); eds.length = 0;
    }), { numRuns: 150 });
  });
});

describe("resource limits", () => {
  it("a 20,000-level nested <div> bomb does not hang or crash the editor", () => {
    const e = mk(); const bomb = "<div>".repeat(20000) + "deep" + "</div>".repeat(20000);
    const t = performance.now(); expect(() => e.setHTML(bomb)).not.toThrow(); const ms = performance.now() - t;
    expect(e.getText()).toContain("deep"); expect(ms).toBeLessThan(10000); console.info(`[perf] 20k-deep nesting parsed in ${ms.toFixed(0)}ms`);
  });
  it("deeply nested lists and blockquotes stay bounded", () => {
    const e = mk(); expect(() => e.setHTML("<ul><li>".repeat(2000) + "x" + "</li></ul>".repeat(2000))).not.toThrow(); expect(() => e.setHTML("<blockquote>".repeat(2000) + "q")).not.toThrow(); expect(e.getText()).toContain("q");
  });
  it("a 1 MB attribute value and a 5 MB text paste complete", () => {
    const e = mk(); expect(() => e.setHTML(`<p title="${"a".repeat(1_000_000)}">x</p>`)).not.toThrow();
    const t = performance.now(); e.setHTML("<p>" + "word ".repeat(1_000_000) + "</p>"); console.info(`[perf] 5MB paragraph loaded in ${(performance.now() - t).toFixed(0)}ms`); expect(e.getText().length).toBeGreaterThan(4_000_000);
  });
});
