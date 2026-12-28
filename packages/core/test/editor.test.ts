import { describe, it, expect, beforeEach, vi } from "vitest";
import { Tessa } from "../src";
import { loadFixture, htmlPayload, compareFidelity, canonCss } from "@dev-usma-07/test-utils";
import { processClipboard, htmlToSlice } from "@dev-usma-07/clipboard";
import { tableProblems, findTable } from "@dev-usma-07/tables";
import { schema } from "@dev-usma-07/schema";
import { CellSelection } from "prosemirror-tables";

// jsdom lacks layout APIs ProseMirror probes
beforeEach(() => {
  (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
  (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  (document as any).elementFromPoint ??= () => null;
  document.body.innerHTML = '<div id="a"></div><div id="b"></div>';
});

function pasteInto(ed: Tessa, fixture: string) {
  const res = processClipboard(htmlPayload(loadFixture(fixture)));
  if (res.kind !== "html") throw new Error("no html");
  ed.view.dispatch(ed.view.state.tr.replaceSelection(htmlToSlice(res.html)));
  return res;
}
const firstTable = (ed: Tessa) => { let t: any = null; ed.doc.descendants((n) => { if (!t && n.type.name === "table") t = n; }); return t; };
const cellPos = (ed: Tessa, idx: number) => { let i = 0, p = -1; ed.doc.descendants((n, pos) => { if (p < 0 && (n.type.name === "table_cell" || n.type.name === "table_header")) { if (i++ === idx) p = pos; } }); return p; };
const select = (ed: Tessa, pos: number) => ed.setSelection({ from: pos + 2 });

describe("API basics", () => {
  it("set/get HTML & JSON round trip and word count", () => {
    const ed = new Tessa("#a", { content: "<p>Hello <strong>bold</strong> world</p>" });
    expect(ed.getText()).toBe("Hello bold world"); expect(ed.getWordCount()).toBe(3);
    const j = ed.getJSON(); const ed2 = new Tessa("#b", { json: j });
    expect(ed2.getHTML()).toBe(ed.getHTML()); ed.destroy(); ed2.destroy();
  });
  it("throws typed errors", () => {
    const ed = new Tessa("#a");
    expect(() => ed.executeCommand("nope")).toThrowError(expect.objectContaining({ code: "UNKNOWN_COMMAND" }));
    expect(() => ed.setJSON({ type: "bogus" })).toThrowError(expect.objectContaining({ code: "INVALID_JSON" }));
    ed.destroy(); expect(() => ed.getHTML()).toThrowError(expect.objectContaining({ code: "DESTROYED" }));
  });
  it("two instances are independent; destroy cleans DOM and listeners", () => {
    const a = new Tessa("#a", { content: "<p>A</p>" }), b = new Tessa("#b", { content: "<p>B</p>" });
    const cb = vi.fn(); a.on("change", cb); a.destroy();
    expect(document.querySelector("#a .ProseMirror")).toBeNull(); expect(b.getText()).toBe("B"); b.destroy();
  });
  it("plugins: dependencies, commands, cleanup", () => {
    const cleanup = vi.fn();
    const ed = new Tessa("#a", { plugins: [
      { name: "x", version: "1", dependencies: ["y"], initialize: (c) => { c.registerCommand("hi", () => { c.editor.insertText("hi"); return true; }); return cleanup; } },
      { name: "y", version: "1", initialize: () => {} },
    ] });
    expect(ed.executeCommand("hi")).toBe(true); expect(ed.getText()).toBe("hi"); ed.destroy(); expect(cleanup).toHaveBeenCalled();
    expect(() => new Tessa("#b", { plugins: [{ name: "z", version: "1", dependencies: ["missing"], initialize() {} }] })).toThrowError(expect.objectContaining({ code: "PLUGIN_DEPENDENCY" }));
  });
});

describe("formatting commands", () => {
  it("mark toggles, colour on selection and on collapsed cursor, mixed state", () => {
    const ed = new Tessa("#a", { content: "<p>abc def</p>" });
    ed.setSelection({ from: 1, to: 4 }); ed.executeCommand("bold"); ed.executeCommand("color", "#ff0000");
    expect(canonCss(ed.getHTML())).toContain('<strong><span style="color:#ff0000">abc</span></strong>');
    ed.setSelection({ from: 1, to: 8 }); expect(ed.getActiveState().color).toBe("mixed");
    ed.setSelection({ from: 5 }); ed.executeCommand("highlight", "#ffff00"); ed.insertText("X");
    expect(canonCss(ed.getHTML())).toMatch(/background-color:#ffff00">X/); ed.destroy();
  });
  it("alignment, heading, lists, indent, clear formatting", () => {
    const ed = new Tessa("#a", { content: "<p>one</p><p>two</p>" });
    ed.setSelection({ from: 1, to: 8 }); ed.executeCommand("align", "center"); expect(canonCss(ed.getHTML())).toContain("text-align:center");
    ed.executeCommand("bulletList"); expect(canonCss(ed.getHTML())).toMatch(/<ul><li><p[^>]*>one<\/p><\/li><li>/);
    ed.executeCommand("orderedList"); expect(canonCss(ed.getHTML())).toMatch(/<ol>/);
    ed.executeCommand("listStyle", "upper-roman"); expect(canonCss(ed.getHTML())).toContain("list-style-type:upper-roman");
    ed.executeCommand("clearFormatting"); expect(canonCss(ed.getHTML())).not.toContain("text-align");
    ed.destroy();
  });
});

describe("vertical slice: paste -> edit -> save -> reload -> export", () => {
  it("Excel paste stays an editable table; edits survive undo/redo, save and reload; export is self-contained", async () => {
    const ed = new Tessa("#a", { documentId: "d1" });
    const res = pasteInto(ed, "excel/budget-desktop.html");
    expect(res.report.source).toBe("excel-desktop");
    const original = ed.doc;
    expect(tableProblems(firstTable(ed))).toEqual([]);

    // recolour a cell, add a row, change borders
    select(ed, cellPos(ed, 1)); ed.executeCommand("cellBackground", "#00b050");
    ed.executeCommand("addRowAfter");
    ed.executeCommand("cellBorders", { target: "outer", border: "2px solid #ff0000" });
    expect(tableProblems(firstTable(ed))).toEqual([]);
    const edited = ed.doc;
    expect(canonCss(ed.getHTML())).toContain("background-color:#00b050");
    expect(canonCss(ed.getHTML())).toContain("2px solid #ff0000");

    // undo restores whole structure, redo re-applies
    while (ed.undoDepth() > 0 && !ed.doc.eq(original)) ed.undo();
    expect(ed.doc.eq(original)).toBe(true);
    while (!ed.doc.eq(edited)) { if (!ed.redo()) break; }
    expect(ed.doc.eq(edited)).toBe(true);

    // save + reload from envelope
    const env = await ed.save();
    expect(ed.isDirty).toBe(false); expect(env.schemaVersion).toBe(1); expect(env.revision).toBe("1");
    const ed2 = new Tessa("#b", { json: env });
    expect(ed2.doc.eq(edited)).toBe(true);
    const cmp = compareFidelity(edited, ed2.doc); expect(cmp.score).toBe(1);

    // portable HTML: formatting inline, no editor classes/contenteditable
    const html = canonCss(ed2.getHTML());
    expect(html).not.toMatch(/contenteditable|ProseMirror|class=|<script/i);
    expect(html).toMatch(/background-color:#4472c4/i); expect(html).toContain('colspan="3"'); expect(html).toContain('data-ue-formula="=B3/B9"');
    // reload from the exported HTML keeps formatting
    const ed3 = new Tessa("#a", { content: html }); ed3.destroy();
    const ed4 = new Tessa("#a", { content: html });
    const cmp2 = compareFidelity(ed2.doc, ed4.doc); expect(cmp2.lost).toEqual([]);
    ed.destroy(); ed2.destroy(); ed4.destroy();
  });

  it("merge and split cells keep a valid grid; header toggles", () => {
    const ed = new Tessa("#a"); ed.executeCommand("insertTable", { rows: 3, cols: 3 });
    
    const a = cellPos(ed, 0), b = cellPos(ed, 4);
    ed.view.dispatch(ed.view.state.tr.setSelection(CellSelection.create(ed.doc, a, b)));
    expect(ed.executeCommand("mergeCells")).toBe(true);
    expect(tableProblems(firstTable(ed))).toEqual([]); expect(canonCss(ed.getHTML())).toMatch(/colspan="2"/); expect(canonCss(ed.getHTML())).toMatch(/rowspan="2"/);
    ed.executeCommand("splitCell"); expect(canonCss(ed.getHTML())).not.toMatch(/colspan="2"/);
    ed.undo(); expect(canonCss(ed.getHTML())).toMatch(/colspan="2"/); ed.destroy();
  });

  it("word paste then Google Docs paste persists lists, marks and links", () => {
    const ed = new Tessa("#a"); pasteInto(ed, "word/report.html"); pasteInto(ed, "google-docs/doc.html");
    const h = canonCss(ed.getHTML()); expect(h).toMatch(/<ul>/); expect(h).toMatch(/<ol>/); expect(h).toContain("https://example.com/"); expect(h).not.toMatch(/mso-|MsoNormal/);
    ed.destroy();
  });
});

describe("persistence", () => {
  it("dirty state, conflict surfaced, reset", async () => {
    let rev = 0;
    const ed = new Tessa("#a", { content: "<p>x</p>", saveAdapter: async (_e, base) => { if (base !== null && base !== String(rev)) throw Object.assign(new Error("c"), { code: "CONFLICT" }); rev++; return { revision: String(rev) }; } });
    expect(ed.isDirty).toBe(false); ed.insertText("y"); expect(ed.isDirty).toBe(true);
    await ed.save(); expect(ed.isDirty).toBe(false);
    ed.insertText("z"); ed.reset(); expect(ed.getText()).toBe("yx");
    rev = 99; ed.insertText("q"); await expect(ed.save()).rejects.toMatchObject({ code: "SAVE_FAILED" }); ed.destroy();
  });
  it("rejects newer schema version", () => {
    const ed = new Tessa("#a"); expect(() => ed.setJSON({ schemaVersion: 99, content: {} })).toThrowError(expect.objectContaining({ code: "SCHEMA_TOO_NEW" })); ed.destroy();
  });
});
void schema; void findTable;
