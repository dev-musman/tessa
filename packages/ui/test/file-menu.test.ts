import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { exportXlsx, htmlToImportedDoc } from "@dev-usma-07/import-export";
import { EditorUI, type UIOptions } from "../src";

beforeAll(() => { (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }); (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }); }); // jsdom has no layout
afterEach(() => { document.body.innerHTML = ""; });
const mk = (o: UIOptions = {}) => { const h = document.createElement("div"); document.body.append(h); return { ui: new EditorUI(h, o), h }; };
const xlsx = async () => { const d = htmlToImportedDoc("<table><tbody><tr><td><p>Pen</p></td><td><p>3</p></td></tr></tbody></table>", { format: "html", direction: "import", issues: [], stats: {} }).doc; const { data } = await exportXlsx(d); return { name: "a.xlsx", arrayBuffer: async () => data } as File; };
const tables = (ui: EditorUI) => { let n = 0; ui.editor.doc.forEach((c) => { if (c.type.name === "table") n++; }); return n; };

describe("toolbar import/export", () => {
  it("fills an empty document, then adds later files after the current table instead of replacing or nesting", async () => {
    const { ui } = mk(); const f = await xlsx();
    expect(await ui.importFile(f)).toBe(true); expect(tables(ui)).toBe(1);
    ui.editor.setSelection({ from: 4 }); expect(await ui.importFile(f)).toBe(true); expect(tables(ui)).toBe(2);
    ui.destroy();
  }, 30000); // the first call loads the Excel library
  it("shows a readable error for an unreadable file and leaves the document alone", async () => {
    const { ui, h } = mk({ content: "<p>keep</p>" });
    expect(await ui.importFile({ name: "x.zip", arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as File)).toBe(false);
    expect(h.querySelector(".ue-status")!.textContent).toMatch(/Import failed: Unsupported file type/); expect(ui.editor.getHTML()).toContain("keep"); ui.destroy();
  });
  it("is disabled when read-only and can be switched off", async () => {
    const a = mk({ readOnly: true }); expect(a.h.querySelector<HTMLButtonElement>('[aria-label^="Import file"]')!.disabled).toBe(true); expect(await a.ui.importFile(await xlsx())).toBe(false); a.ui.destroy();
    const b = mk({ fileMenu: false }); expect(b.h.querySelector('[aria-label^="Import file"]')).toBeNull(); b.ui.destroy();
  });
});
