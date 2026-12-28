import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
import { limitNesting } from "@dev-usma-07/sanitization";

/** Benchmarks run under jsdom (no layout/paint), so they measure the model/pipeline cost only. Numbers are logged; ceilings are generous to avoid CI flakiness. */
const eds: Tessa[] = [];
const mk = (html = "<p></p>") => { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html }); eds.push(e); return e; };
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });
const time = <T,>(label: string, fn: () => T, ceilingMs: number): T => { const t = performance.now(); const r = fn(); const ms = performance.now() - t; console.info(`[perf] ${label}: ${ms.toFixed(0)}ms`); expect(ms).toBeLessThan(ceilingMs); return r; };

describe("performance (model + pipeline cost, jsdom)", () => {
  it("loads, exports and edits a 2,000-paragraph document", () => {
    const html = Array.from({ length: 2000 }, (_, i) => `<p>Paragraph ${i} with <strong>bold</strong> and <em>italic</em> text and a <a href="https://example.com/${i}">link</a>.</p>`).join("");
    const e = mk(); time("setHTML 2,000 paragraphs", () => e.setHTML(html), 15000);
    time("getHTML 2,000 paragraphs", () => e.getHTML(), 5000);
    e.setSelection({ from: 5 });
    const t = performance.now(); for (let i = 0; i < 100; i++) e.insertText("x"); const per = (performance.now() - t) / 100; console.info(`[perf] insertText in 2,000-paragraph doc: ${per.toFixed(2)}ms/keystroke`); expect(per).toBeLessThan(100);
    time("undo 100 keystrokes (grouped)", () => { while (e.undoDepth() > 0) e.undo(); }, 3000);
  });
  it("loads a 1,000 x 10 table (10,000 cells) and a 100 x 50 spreadsheet paste", () => {
    const rows = (r: number, c: number) => `<table>${Array.from({ length: r }, (_, i) => `<tr>${Array.from({ length: c }, (_, j) => `<td style="background-color:#${(i * 7 + j) % 2 ? "ffeeee" : "eeffee"}">${i},${j}</td>`).join("")}</tr>`).join("")}</table>`;
    const e = mk(); time("setHTML 10,000-cell table", () => e.setHTML(rows(1000, 10)), 30000);
    time("getHTML 10,000-cell table", () => e.getHTML(), 10000);
    const e2 = mk(); time("insertHTML 5,000-cell paste", () => e2.insertHTML(rows(100, 50)), 15000);
  });
  it("limitNesting is linear and leaves normal markup byte-identical", () => {
    const normal = "<ul>" + "<li>item <b>x</b></li>".repeat(5000) + "</ul><p>unclosed<p>paragraphs<p>are fine" + "<li>implicit".repeat(3000);
    const r = time("limitNesting 5,000 items", () => limitNesting(normal), 1000); expect(r.dropped).toBe(0); expect(r.html).toBe(normal);
    const deep = "<div>".repeat(100000) + "t" + "</div>".repeat(100000); const d = time("limitNesting 100k-deep", () => limitNesting(deep), 3000); expect(d.dropped).toBeGreaterThan(0); expect((d.html.match(/<div>/g) ?? []).length).toBe(100);
  });
});
