import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
const eds: Tessa[] = [];
const mk = (html: string) => { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html }); eds.push(e); return e; };
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });
const T = (rows: string[][]) => `<table>${rows.map((r) => `<tr>${r.map((c) => `<td><p>${c}</p></td>`).join("")}</tr>`).join("")}</table>`;
const cellsText = (e: Tessa) => { const out: string[][] = []; e.doc.descendants((n) => { if (n.type.name === "table_row") { const r: string[] = []; n.forEach((c) => r.push(c.textContent)); out.push(r); return false; } return true; }); return out; };
const into = (e: Tessa, text: string) => { let p = -1; e.doc.descendants((n, pos) => { if (n.isText && n.text === text && p < 0) p = pos + 1; }); e.setSelection({ from: p }); };

describe("table structure editing", () => {
  it("moves rows up/down, stays selected, one undo step, stops at the edges", () => {
    const e = mk(T([["a1", "a2"], ["b1", "b2"], ["c1", "c2"]])); into(e, "b1");
    expect(e.executeCommand("moveRowUp")).toBe(true); expect(cellsText(e)).toEqual([["b1", "b2"], ["a1", "a2"], ["c1", "c2"]]);
    expect(e.getSelectedText()).toBe(""); expect(e.view.state.selection.$from.parent.textContent).toBe("b1"); expect(e.executeCommand("moveRowUp")).toBe(false);
    e.executeCommand("moveRowDown"); e.executeCommand("moveRowDown"); expect(cellsText(e)[2]).toEqual(["b1", "b2"]); expect(e.executeCommand("moveRowDown")).toBe(false);
    e.undo(); expect(cellsText(e)[1]).toEqual(["b1", "b2"]);
  });
  it("moves columns left/right keeping column widths with their cells", () => {
    const e = mk(`<table><tr><td data-colwidth="100"><p>a</p></td><td data-colwidth="200"><p>b</p></td></tr><tr><td data-colwidth="100"><p>c</p></td><td data-colwidth="200"><p>d</p></td></tr></table>`); into(e, "a");
    expect(e.executeCommand("moveColumnRight")).toBe(true); expect(cellsText(e)).toEqual([["b", "a"], ["d", "c"]]);
    const w: number[] = []; e.doc.descendants((n) => { if (n.type.name === "table_cell") w.push(n.attrs.colwidth?.[0]); }); expect(w).toEqual([200, 100, 200, 100]);
    expect(e.executeCommand("moveColumnRight")).toBe(false); expect(e.executeCommand("moveColumnLeft")).toBe(true); expect(cellsText(e)).toEqual([["a", "b"], ["c", "d"]]);
  });
  it("refuses to move across merged cells instead of corrupting the grid", () => {
    const e = mk(`<table><tr><td rowspan="2"><p>m</p></td><td><p>x</p></td></tr><tr><td><p>y</p></td></tr><tr><td><p>p</p></td><td><p>q</p></td></tr></table>`); into(e, "y");
    expect(e.executeCommand("moveRowUp")).toBe(false); into(e, "q"); expect(e.executeCommand("moveColumnLeft")).toBe(false); expect(() => e.view.state.doc.check()).not.toThrow();
  });
  it("sets and clears column width (incl. across merged cells), validates range", () => {
    const e = mk(T([["a", "b"], ["c", "d"]])); into(e, "b");
    expect(e.executeCommand("columnWidth", { width: 5 })).toBe(false); expect(e.executeCommand("columnWidth", { width: 240 })).toBe(true);
    const w = () => { const o: any[] = []; e.doc.descendants((n) => { if (n.type.name === "table_cell") o.push(n.attrs.colwidth); }); return o; };
    expect(w()).toEqual([null, [240], null, [240]]); expect(e.getHTML()).toMatch(/width:\s*240px/); e.executeCommand("columnWidth", { width: null }); expect(w()).toEqual([null, null, null, null]);
    const m = mk(`<table><tr><td colspan="2"><p>wide</p></td></tr><tr><td><p>l</p></td><td><p>r</p></td></tr></table>`); into(m, "r"); m.executeCommand("columnWidth", { width: 120 });
    const mw: any[] = []; m.doc.descendants((n) => { if (n.type.name === "table_cell") mw.push(n.attrs.colwidth); }); expect(mw).toEqual([[0, 120], null, [120]]);
  });
  it("presets rewrite borders/shading as ordinary attributes and are undoable", () => {
    const e = mk(`<table><tr><th><p>H</p></th><th><p>I</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr><tr><td><p>3</p></td><td><p>4</p></td></tr></table>`); into(e, "1");
    expect(e.executeCommand("tablePreset", "nope")).toBe(false);
    e.executeCommand("tablePreset", "banded"); let h = e.getHTML(); expect(h).toMatch(/background-color:\s*(rgb\(238, 242, 255\)|#eef2ff)/); expect(h).toMatch(/rgb\(249, 250, 251\)|#f9fafb/);
    e.executeCommand("tablePreset", "grid"); h = e.getHTML(); expect(h).not.toMatch(/249, 250, 251|f9fafb/); expect(h).toMatch(/1px solid (#111827|rgb\(17, 24, 39\))/);
    e.executeCommand("tablePreset", "plain"); expect(e.getHTML()).not.toMatch(/1px solid/); e.undo(); expect(e.getHTML()).toMatch(/1px solid/);
    e.executeCommand("tablePreset", "minimal"); h = e.getHTML(); expect((h.match(/border-bottom/g) ?? []).length + (h.match(/border-width/g) ?? []).length).toBeGreaterThan(0); expect(() => e.view.state.doc.check()).not.toThrow();
  });
  it("nested tables: a table can be inserted inside a cell, survives HTML round-trip and the grid stays valid", () => {
    const e = mk(T([["outer", "x"]])); into(e, "outer"); e.executeCommand("insertTable", { rows: 2, cols: 2 });
    let tables = 0; e.doc.descendants((n) => { if (n.type.name === "table") tables++; }); expect(tables).toBe(2); expect(() => e.view.state.doc.check()).not.toThrow();
    const h = e.getHTML(); const e2 = mk(h); let t2 = 0; e2.doc.descendants((n) => { if (n.type.name === "table") t2++; }); expect(t2).toBe(2);
    e.executeCommand("moveColumnRight"); expect(() => e.view.state.doc.check()).not.toThrow();
  });
});
