import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
import { Node as PMNode } from "prosemirror-model";
import { schema } from "@dev-usma-07/schema";
import { trackChanges, comments, revisions, diffDocs, createMemoryCommentStore, createHttpRevisionStore } from "../src";

const eds: Tessa[] = [];
function mk(html: string, plugins: any[]) { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html, plugins }); eds.push(e); return e; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });
const at = (e: Tessa, text: string) => { let p = -1; e.doc.descendants((n, pos) => { if (n.isText && p < 0 && n.text!.includes(text)) p = pos + n.text!.indexOf(text); }); return p; };
const del = (e: Tessa, from: number, to: number) => e.view.dispatch(e.view.state.tr.delete(from, to));

describe("track changes (suggesting mode)", () => {
  it("typing becomes a marked insertion; the export carries <ins> with author/time; nothing changes when the mode is off", () => {
    const t = trackChanges({ author: "Ann" }); const e = mk("<p>Hello world</p>", [t]);
    e.setSelection({ from: 1 }); e.insertText("A "); expect(e.getText()).toBe("A Hello world"); expect(t.list()).toEqual([]);          // off: untracked
    t.setSuggesting(true); e.setSelection({ from: at(e, "world") + 5 }); e.insertText("!");
    const s = t.list(); expect(s).toHaveLength(1); expect(s[0]).toMatchObject({ type: "add", author: "Ann", text: "!" }); expect(e.getHTML()).toMatch(/<ins [^>]*data-ue-author="Ann"[^>]*>!<\/ins>/);
    expect(e.view.state.selection.from).toBe(at(e, "!") + 1);
  });
  it("Backspace/Delete/selection-replace keep the text visible as <del>; own insertions are removed for real", () => {
    const t = trackChanges({ author: "Ann" }); const e = mk("<p>one two three</p>", [t]); t.setSuggesting(true);
    const p = at(e, "two"); e.setSelection({ from: p + 3 }); del(e, p + 2, p + 3);       // backspace the "o"
    expect(e.getText()).toBe("one two three"); expect(t.list()[0]).toMatchObject({ type: "del", text: "o" }); expect(e.view.state.selection.from).toBe(p + 2);
    e.setSelection({ from: at(e, "three"), to: at(e, "three") + 5 }); e.insertText("four");   // replace selection
    const kinds = t.list().map((x) => `${x.type}:${x.text}`); expect(kinds).toContain("del:three"); expect(kinds).toContain("add:four"); expect(e.getText()).toBe("one two threefour");
    const q = at(e, "four"); e.setSelection({ from: q + 4 }); del(e, q + 3, q + 4);        // delete own insertion -> really gone
    expect(e.getText()).toBe("one two threefou"); expect(t.list().find((x) => x.type === "add")!.text).toBe("fou");
  });
  it("accept/reject one, or all: accepted deletions disappear, rejected insertions disappear, marks are cleaned", () => {
    const t = trackChanges({ author: "Ann" }); const e = mk("<p>keep drop</p>", [t]); t.setSuggesting(true);
    const d = at(e, "drop"); e.setSelection({ from: d, to: d + 4 }); e.insertText("new");
    const [add, rm] = [t.list().find((x) => x.type === "add")!, t.list().find((x) => x.type === "del")!]; expect(add.id).toBe(rm.id);
    expect(t.accept(add.id)).toBe(true); expect(e.getText()).toBe("keep new"); expect(t.list()).toEqual([]); expect(e.getHTML()).not.toMatch(/<ins|<del/);
    e.setSelection({ from: at(e, "new") + 3 }); e.insertText("er"); e.setSelection({ from: 1, to: 5 }); e.insertText("");   // a pure delete
    expect(t.rejectAll()).toBeGreaterThan(0); expect(e.getText()).toBe("keep new"); expect(t.list()).toEqual([]);
    e.insertText(" x"); expect(t.acceptAll()).toBe(1); expect(e.getText()).toContain("x");
  });
  it("round-trips through HTML, ignores structural edits (Enter) and read-only, and does not fight remote/skip transactions", () => {
    const t = trackChanges({ author: "Bob" }); const e = mk("<p>ab</p>", [t]); t.setSuggesting(true); e.setSelection({ from: 3 }); e.insertText("c");
    const h = e.getHTML(); const e2 = mk(h, [trackChanges()]); expect(e2.getHTML()).toBe(h);
    e.setSelection({ from: 2 }); e.view.dispatch(e.view.state.tr.split(2)); expect(e.doc.childCount).toBe(2);             // Enter: structural, applied directly
    const before = t.list().length; e.setReadOnly(true); e.insertText("z"); expect(t.list().length).toBe(before);   // read-only: the tracker never rewrites
  });
  it("review commands and mode toggle via executeCommand", () => {
    const t = trackChanges({ author: "Ann" }); const e = mk("<p>x</p>", [t]); e.executeCommand("suggestingMode"); expect(t.suggesting).toBe(true); e.setSelection({ from: 2 }); e.insertText("y");
    expect(e.executeCommand("acceptAllSuggestions")).toBe(true); expect(e.getText()).toBe("xy"); e.executeCommand("suggestingMode", false); expect(t.suggesting).toBe(false);
  });
});

describe("comments", () => {
  it("anchors a thread to the selection, replies, resolves, survives HTML round-trip, orphan on text deletion", () => {
    const c = comments(); const e = mk("<p>Please review this sentence carefully.</p>", [c]);
    e.setSelection({ from: at(e, "this sentence"), to: at(e, "this sentence") + 13 });
    expect(c.add("   ", "Ann")).toBeNull(); const th = c.add("Is this right?", "Ann")!; expect(th.anchor).toBe("this sentence");
    expect(e.getHTML()).toContain(`data-ue-comment="${th.id}"`); expect(e.view.dom.querySelector(`[data-thread="${th.id}"]`)).toBeTruthy();
    expect(c.reply(th.id, "Yes", "Bob")).toBe(true); expect(c.list()[0].messages.map((m) => m.author)).toEqual(["Ann", "Bob"]);
    expect(c.resolve(th.id)).toBe(true); expect(c.list({ includeResolved: false })).toHaveLength(0); c.resolve(th.id, false);
    expect(mk(e.getHTML(), [comments()]).getHTML()).toBe(e.getHTML());
    del(e, at(e, "this sentence"), at(e, "this sentence") + 13); const l = c.list(); expect(l).toHaveLength(1); expect(l[0].present).toBe(false);
    expect(c.remove(th.id)).toBe(true); expect(c.list()).toHaveLength(0);
  });
  it("ordering by position, empty selection and read-only refused, store subscription fires, clearFormatting keeps comments", () => {
    const store = createMemoryCommentStore(); const c = comments({ store }); const e = mk("<p>aaa bbb ccc</p>", [c]); let n = 0; c.onChange(() => n++);
    e.setSelection({ from: 1 }); expect(c.add("x", "A")).toBeNull();
    e.setSelection({ from: at(e, "ccc"), to: at(e, "ccc") + 3 }); c.add("third", "A"); e.setSelection({ from: at(e, "aaa"), to: at(e, "aaa") + 3 }); c.add("first", "A");
    expect(c.list().map((t) => t.anchor)).toEqual(["aaa", "ccc"]); expect(n).toBeGreaterThan(0);
    e.setSelection({ from: 1, to: e.doc.content.size - 1 }); e.executeCommand("clearFormatting"); expect(c.list().every((t) => t.present)).toBe(true);
    e.setReadOnly(true); e.setSelection({ from: 1, to: 4 }); expect(c.add("no", "A")).toBeNull(); expect(c.add("x".repeat(6000), "A")).toBeNull();
  });
});

describe("revisions", () => {
  it("snapshots, lists newest first, diffs word-by-word, restores as one undo step, snapshots before restoring", async () => {
    const r = revisions(); const e = mk("<p>The quick brown fox</p><p>Second paragraph</p>", [r]);
    const v1 = await r.snapshot("v1", "Ann"); e.setSelection({ from: at(e, "quick"), to: at(e, "quick") + 5 }); e.insertText("slow"); e.view.dispatch(e.view.state.tr.insert(e.doc.content.size, schema.nodes.paragraph.create(null, schema.text("Third"))));
    const d = await r.diff(v1.id); expect(d.html).toContain("<del>quick</del>"); expect(d.html).toContain("<ins>slow</ins>"); expect(d.added).toBeGreaterThanOrEqual(2); expect(d.removed).toBe(1);
    const changed = e.getHTML(); expect(await r.restore(v1.id)).toBe(true); expect(e.getText()).toBe("The quick brown fox\n\nSecond paragraph");
    const labels = (await r.list()).map((x) => x.label); expect(labels[0]).toBe("Before restore"); expect(labels).toContain("v1");
    e.undo(); expect(e.getHTML()).toBe(changed);
  });
  it("diff output is escaped, restore refused in read-only, unknown ids rejected, http store is read-only", async () => {
    const mkDoc = (t: string) => PMNode.fromJSON(schema, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }] });
    expect(diffDocs(mkDoc("a <b>x</b>"), mkDoc("a <i>x</i>")).html).not.toMatch(/<b>|<i>/);
    const r = revisions(); const e = mk("<p>x</p>", [r]); const v = await r.snapshot("s"); e.setReadOnly(true); expect(await r.restore(v.id)).toBe(false); e.setReadOnly(false);
    await expect(r.restore("nope")).rejects.toThrow(/No such revision/);
    const calls: string[] = []; const http = createHttpRevisionStore({ baseUrl: "https://srv.example/", docId: "d 1", headers: () => ({ authorization: "Bearer t" }), fetch: (async (u: string, init: any) => { calls.push(u + "|" + init.headers.authorization); return new Response(JSON.stringify(u.endsWith("revisions") ? { revisions: [{ revision: "1", updatedAt: "t1", updatedBy: "u" }, { revision: "2", updatedAt: "t2", updatedBy: "u" }] } : { content: { type: "doc", content: [{ type: "paragraph" }] } }), { status: 200 }); }) as any });
    expect((await http.list()).map((x) => x.id)).toEqual(["2", "1"]); await http.load("2"); expect(calls[1]).toContain("/api/documents/d%201/revisions/2"); expect(http.save).toBeUndefined();
    const ro = revisions({ store: http }); expect(ro.canSave).toBe(false); await expect(ro.snapshot("x")).rejects.toThrow(/read-only/);
  });
});

describe("track changes: one suggestion per run of typing", () => {
  it("consecutive typing and consecutive Backspace share one suggestion id", () => {
    const t = trackChanges({ author: "Ann" }); const e = mk("<p>abc def</p>", [t]); t.setSuggesting(true);
    e.setSelection({ from: 8 }); for (const ch of "xyz") e.insertText(ch);
    expect(t.list()).toHaveLength(1); expect(t.list()[0]).toMatchObject({ type: "add", text: "xyz" }); t.rejectAll();
    e.setSelection({ from: 4 }); del(e, 3, 4); e.setSelection({ from: 3 }); del(e, 2, 3);
    expect(t.list()).toHaveLength(1); expect(t.list()[0]).toMatchObject({ type: "del" }); expect(t.acceptAll()).toBe(1); expect(e.getText()).toBe("a def");
  });
});

import { exportDocx, exportMarkdown } from "@dev-usma-07/import-export";
import { toEmailHtml } from "@dev-usma-07/email";
import { htmlToDoc } from "@dev-usma-07/clipboard";
describe("review/extras content in exports (reported, never silently dropped)", () => {
  const html = `<p>a <ins data-ue-suggest="add" data-ue-id="s1" data-ue-author="A" data-ue-at="t">added</ins> <del data-ue-suggest="del" data-ue-id="s1" data-ue-author="A" data-ue-at="t">gone</del> <span data-ue-comment="c1">commented</span></p><ul><li data-ue-task="done">done item</li><li data-ue-task="todo">open item</li></ul><p><span data-ue-math="x^2" data-ue-display="0">x</span></p><video src="https://e.com/a.mp4" controls></video><div data-ue-gallery="1"></div>`;
  it("a suggestion <del> is parsed as a suggestion, not as ordinary strikethrough", () => {
    const doc = htmlToDoc(html); const types: string[] = []; doc.descendants((n) => { n.marks.forEach((m) => types.push(m.type.name + ":" + (m.attrs.type ?? ""))); }); expect(types).toContain("suggestion:del"); expect(types).toContain("suggestion:add"); expect(types).not.toContain("strike:");
  });
  it("DOCX: suggestions, comments, formulas, media are carried as text and each is reported", async () => {
    const r = await exportDocx(htmlToDoc(html), {}); const codes = r.report.issues.map((i: any) => i.code);
    for (const c of ["suggestions-flattened", "comments-not-exported", "math-as-text", "media-as-link"]) expect(codes).toContain(c);
    const { unzipSync, strFromU8 } = await import("fflate"); const xml = strFromU8(unzipSync(new Uint8Array(r.data as any))["word/document.xml"]);
    expect(xml).toContain("added"); expect(xml).toContain("gone"); expect(xml).toContain("x^2"); expect(xml).toContain("https://e.com/a.mp4"); expect(xml).toContain("☑"); expect(xml).toContain("☐");
  });
  it("Markdown: task state and formulas survive", () => {
    const md = (exportMarkdown(htmlToDoc(html)) as any).markdown as string; expect(md).toContain("- [x] done item"); expect(md).toContain("- [ ] open item"); expect(md).toContain("$x^2$");
  });
  it("Email: checklist glyphs are visible, comment anchors unwrapped, no editor-only attributes needed to read it", () => {
    const out = toEmailHtml(`<p><span data-ue-comment="c1">hi</span></p><ul><li data-ue-task="done"><p>ok</p></li><li data-ue-task="todo"><p>later</p></li></ul>`).html;
    expect(out).toContain("☑ ok"); expect(out).toContain("☐ later"); expect(out).not.toContain("data-ue-comment");
  });
});
