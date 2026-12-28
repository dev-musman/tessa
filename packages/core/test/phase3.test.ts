import { describe, it, expect, beforeEach, vi } from "vitest";
import { Tessa } from "../src";
import { toPortableHtml } from "@dev-usma-07/serialization";
import { processClipboard } from "@dev-usma-07/clipboard";

beforeEach(() => {
  (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
  (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  URL.createObjectURL = vi.fn(() => "blob:x/" + Math.random()); URL.revokeObjectURL = vi.fn();
  document.body.innerHTML = '<div id="a"></div><div id="b"></div>';
});
const john = { id: "usr_123", type: "employee", label: "John Smith", username: "jsmith", url: "https://hr.test/u/123" };
const search = async (q: string) => [john].filter((p) => p.label.toLowerCase().includes(q.toLowerCase()));
const tick = () => new Promise((r) => setTimeout(r, 15));

describe("mentions in the editor", () => {
  it("scenario D: type @, search, select, save, reopen — id, label, type intact; events fire once", async () => {
    const ins = vi.fn(), rem = vi.fn();
    const ed = new Tessa("#a", { mentions: { triggers: [{ character: "@", entityType: "employee", search, debounceMs: 0 }] }, events: { onMentionInsert: ins, onMentionRemove: rem } });
    ed.insertText("Hi @joh"); await tick();
    expect(ed.mentions!.getState().items).toHaveLength(1);
    ed.mentions!.select(); expect(ins).toHaveBeenCalledTimes(1);
    const env = await ed.save();
    expect(env.mentions).toEqual([expect.objectContaining({ id: "usr_123", entityType: "employee", label: "John Smith", count: 1 })]);
    const ed2 = new Tessa("#b", { json: env });
    expect(ed2.getMentions()[0]).toMatchObject({ id: "usr_123", entityType: "employee", label: "John Smith" });
    expect(ed2.getHTML()).toMatch(/data-mention-id="usr_123"[^>]*>|class="ue-mention"/); expect(ed2.getText()).toContain("@John Smith");
    // reload from exported HTML keeps the atomic node
    const ed3 = new Tessa("#a", { content: ed2.getHTML() }); expect(ed3.getMentions()).toHaveLength(1);
    // removing the atom emits a removal event
    ed.setHTML("<p>none</p>"); expect(rem).toHaveBeenCalled(); ed.destroy(); ed2.destroy(); ed3.destroy();
  });
  it("export modes: span (default), link when url is authorised, text; unsafe URL never exported", () => {
    const ed = new Tessa("#a"); ed.insertMention(john); ed.insertMention({ id: "9", type: "employee", label: "Bad", url: "javascript:alert(1)" });
    const span = toPortableHtml(ed.doc); expect(span).toContain('class="ue-mention"'); expect(span).toContain('data-mention-type="employee"'); expect(span).not.toContain("javascript:");
    const link = toPortableHtml(ed.doc, { mentions: "link" }); expect(link).toContain('<a href="https://hr.test/u/123"'); expect(link).toContain(">@Bad</span>");
    const text = toPortableHtml(ed.doc, { mentions: "text" }); expect(text).not.toMatch(/data-mention/); expect(text).toContain("@John Smith");
    ed.destroy();
  });
  it("handles renamed, deleted and inaccessible entities", async () => {
    const ed = new Tessa("#a"); ed.insertMention(john); ed.insertMention({ id: "u2", type: "employee", label: "Gone" }); ed.insertMention({ id: "u3", type: "employee", label: "Secret" });
    const n = await ed.refreshMentions((m) => m.id === "usr_123" ? { label: "Johnny Smith" } : m.id === "u2" ? { status: "deleted" } : null);
    expect(n).toBe(3); const ms = ed.getMentions(); expect(ms.find((m) => m.id === "usr_123")!.label).toBe("Johnny Smith");
    expect(ms.find((m) => m.id === "u2")!.status).toBe("deleted"); expect(ms.find((m) => m.id === "u3")!.status).toBe("inaccessible");
    expect(ed.getHTML()).toContain("ue-mention-deleted"); ed.destroy();
  });
  it("pasted mention markup is sanitised but keeps ids; scripts inside are stripped", () => {
    const r = processClipboard({ html: '<p><span class="ue-mention" data-mention-id="x1" data-mention-type="ticket" onclick="alert(1)">@T-1<script>alert(1)</script></span></p>', text: null, rtf: null, files: [], types: ["text/html"] });
    expect(r.kind === "html" && r.html).toContain('data-mention-id="x1"'); expect(r.kind === "html" && r.html).not.toMatch(/onclick|script/); expect(r.kind === "html" && r.report.preserved["mentions"]).toBe(1);
  });
  it("slash-command trigger runs the action instead of inserting a mention", async () => {
    const run = vi.fn();
    const ed = new Tessa("#a", { mentions: { triggers: [{ character: "/", entityType: "command", debounceMs: 0, search: async () => [{ id: "h1", type: "command", label: "Heading 1", action: "h1" }], onSelect: (e) => run(e.action) }] } });
    ed.insertText("/hea"); await tick(); ed.mentions!.select(); expect(run).toHaveBeenCalledWith("h1"); expect(ed.getMentions()).toEqual([]); expect(ed.getText()).toBe(""); ed.destroy();
  });
});

describe("media in the editor", () => {
  it("scenario: file paste -> image; save blocked until settled; assets listed; image survives HTML round trip with align/size/alt", async () => {
    const ed = new Tessa("#a", { media: { upload: async () => ({ assetId: "ast_1", url: "https://cdn.test/ast_1.png" }), compress: false } });
    const { tasks, rejected } = ed.insertFiles([new File([new Uint8Array(5)], "a.png", { type: "image/png" }), new File([new Uint8Array(5)], "bad.exe", { type: "application/x-msdownload" })]);
    expect(tasks).toHaveLength(1); expect(rejected).toHaveLength(1);
    await expect(ed.save()).rejects.toMatchObject({ code: "UPLOADS_PENDING" });
    await ed.media!.whenIdle(); await ed.save();
    expect(ed.getAssets()).toEqual([{ assetId: "ast_1", kind: "image", url: "https://cdn.test/ast_1.png" }]);
    // select + restyle
    let pos = -1; ed.doc.descendants((n, p) => { if (n.type.name === "image") pos = p; });
    const { NodeSelection } = await import("prosemirror-state"); ed.view.dispatch(ed.view.state.tr.setSelection(NodeSelection.create(ed.doc, pos)));
    expect(ed.executeCommand("imageAttrs", { align: "right", width: "120px", alt: "Chart", border: "1px solid #000000" })).toBe(true);
    const html = ed.getHTML(); expect(html).toContain('data-asset-id="ast_1"'); expect(html).toMatch(/float:\s*right/); expect(html).toContain('alt="Chart"');
    const ed2 = new Tessa("#b", { content: html }); const img = ed2.getAssets()[0]; expect(img.assetId).toBe("ast_1");
    let a: any; ed2.doc.descendants((n) => { if (n.type.name === "image") a = n.attrs; }); expect(a).toMatchObject({ align: "right", width: "120px", alt: "Chart" });
    ed.destroy(); ed2.destroy();
  });
  it("throws NOT_CONFIGURED without media; destroy aborts uploads and revokes blobs", async () => {
    const ed = new Tessa("#a"); expect(() => ed.insertFiles([])).toThrowError(expect.objectContaining({ code: "NOT_CONFIGURED" })); ed.destroy();
    let aborted = false; const e2 = new Tessa("#b", { media: { compress: false, upload: (_f, c) => new Promise((_r, rej) => c.signal.addEventListener("abort", () => { aborted = true; rej(new Error("x")); })) } });
    e2.insertFiles([new File([new Uint8Array(5)], "a.png", { type: "image/png" })]); await tick(); e2.destroy(); await tick(); expect(aborted).toBe(true); expect(URL.revokeObjectURL).toHaveBeenCalled();
  });
});

describe("links in the editor", () => {
  it("link command validates, normalises and refuses javascript:", () => {
    const ed = new Tessa("#a", { content: "<p>click here</p>", links: { defaultTarget: "_blank" } }); ed.setSelection({ from: 1, to: 6 });
    expect(ed.executeCommand("link", { href: "javascript:alert(1)" })).toBe(false);
    expect(ed.executeCommand("link", { href: "example.com", title: "Ex" })).toBe(true);
    expect(ed.getHTML()).toContain('href="https://example.com"'); expect(ed.getHTML()).toContain('rel="noopener noreferrer"'); expect(ed.getHTML()).toContain('target="_blank"');
    expect(ed.checkLink("bob@x.org")).toMatchObject({ ok: true, href: "mailto:bob@x.org" });
    ed.setSelection({ from: 3 }); expect(ed.executeCommand("unlink")).toBe(true); expect(ed.getHTML()).not.toContain("<a "); ed.destroy();
  });
  it("pickLink uses the host callback", async () => {
    const ed = new Tessa("#a", { content: "<p>deal</p>", links: { internalSchemes: ["crm"], pick: async () => ({ href: "crm:deal/42", title: "Deal 42" }) } }); ed.setSelection({ from: 1, to: 5 });
    await ed.pickLink(); expect(ed.doc.rangeHasMark(1, 5, ed.doc.type.schema.marks.link)).toBe(true); ed.destroy();
  });
});

describe("clicking links", () => {
  it("openOnClick opens with one click; without it a click only reports the link; unsafe links never open", () => {
    const open = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {}); const click = (ed: Tessa) => ed.view.dom.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const clicked: string[] = []; const content = '<p><a href="https://example.com/a">x</a></p>';
    document.body.innerHTML = '<div id="a"></div>';
    let ed = new Tessa("#a", { content }); ed.on("linkClick", ({ href }) => clicked.push(href)); click(ed); expect(open).not.toHaveBeenCalled(); expect(clicked).toEqual(["https://example.com/a"]); ed.destroy();
    ed = new Tessa("#a", { content, links: { openOnClick: true } }); click(ed); expect(open).toHaveBeenCalledTimes(1); expect(open.mock.contexts[0]).toMatchObject({ href: "https://example.com/a", target: "_blank", rel: "noopener noreferrer" });
    ed.setJSON({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }] } as never); click(ed); expect(open).toHaveBeenCalledTimes(1);
    ed.destroy(); open.mockRestore();
  });
});
