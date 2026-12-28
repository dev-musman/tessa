import { describe, it, expect, vi, beforeEach } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "@dev-usma-07/schema";
import { MentionController, createMentionPlugin, detectTrigger, makeMentionNode, type MentionsConfig, type MentionEntity } from "../src";

const people: MentionEntity[] = [
  { id: "usr_1", type: "employee", label: "John Smith", username: "jsmith", department: "Finance" },
  { id: "usr_2", type: "employee", label: "Jane Doe", username: "jdoe" },
];
let view: EditorView; let ctl: MentionController; let search: ReturnType<typeof vi.fn>;
function setup(text = "") {
  document.body.innerHTML = "<div id=e></div>";
  search = vi.fn(async (q: string) => people.filter((p) => p.label.toLowerCase().includes(q.toLowerCase())));
  const cfg: MentionsConfig = { triggers: [{ character: "@", entityType: "employee", search: search as any, debounceMs: 0 }, { character: "#", entityType: "ticket", search: async () => [{ id: "T1", type: "ticket", label: "T-1" }], debounceMs: 0 }] };
  ctl = new MentionController(cfg, () => view);
  const doc = schema.node("doc", null, [schema.node("paragraph", null, text ? [schema.text(text)] : [])]);
  view = new EditorView(document.getElementById("e")!, { state: EditorState.create({ doc, plugins: [createMentionPlugin(cfg, ctl)] }) });
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
}
const type = (s: string) => view.dispatch(view.state.tr.insertText(s));
const tick = () => new Promise((r) => setTimeout(r, 10));
beforeEach(() => { (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }); (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }); });

describe("mentions", () => {
  it("detects trigger only at word start", () => {
    setup("mail me at a@b"); expect(detectTrigger(view.state, [{ character: "@", entityType: "x", search: () => [] }])).toBeNull();
    setup("hi @jo"); expect(detectTrigger(view.state, [{ character: "@", entityType: "x", search: () => [] }])?.query).toBe("jo");
  });
  it("searches, selects and inserts an atomic mention with stable id", async () => {
    setup("Ping "); type("@jo"); await tick();
    expect(ctl.getState().open).toBe(true); expect(ctl.getState().items.map((i) => i.id)).toEqual(["usr_1"]);
    ctl.select();
    const m: any[] = []; view.state.doc.descendants((n) => { if (n.type.name === "mention") m.push(n.attrs); });
    expect(m).toHaveLength(1); expect(m[0]).toMatchObject({ id: "usr_1", entityType: "employee", label: "John Smith", trigger: "@" });
    expect(m[0].metadata).toMatchObject({ username: "jsmith", department: "Finance" });
    expect(view.state.doc.textContent).toBe("Ping @John Smith "); expect(ctl.getState().open).toBe(false);
  });
  it("keyboard navigation and Escape dismissal persists until trigger changes", async () => {
    setup(); type("@j"); await tick();
    const key = (k: string) => view.someProp("handleKeyDown", (f) => f(view, new KeyboardEvent("keydown", { key: k })));
    expect(ctl.getState().items.length).toBe(2); key("ArrowDown"); expect(ctl.getState().selected).toBe(1);
    key("Escape"); expect(ctl.getState().open).toBe(false); type("o"); await tick(); expect(ctl.getState().open).toBe(false);
  });
  it("ignores stale results (race) and surfaces errors/empty state", async () => {
    setup();
    let resolveFirst: (v: MentionEntity[]) => void = () => {};
    search.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
    type("@a"); await tick(); type("l"); await tick(); // second query "al" -> no results
    resolveFirst(people); await tick();
    expect(ctl.getState().items).toEqual([]); expect(ctl.getState().searched).toBe(true);
    search.mockRejectedValueOnce(new Error("boom")); type("x"); await tick(); expect(ctl.getState().error).toBe("boom");
  });
  it("paginates", async () => {
    setup();
    const cfg: MentionsConfig = { triggers: [{ character: "@", entityType: "e", debounceMs: 0, search: async (_q, c) => (c.cursor ? { items: [{ id: "3", type: "e", label: "C" }] } : { items: [{ id: "1", type: "e", label: "A" }, { id: "2", type: "e", label: "B" }], nextCursor: "n" }) }] };
    ctl = new MentionController(cfg, () => view);
    view.updateState(EditorState.create({ doc: view.state.doc, plugins: [createMentionPlugin(cfg, ctl)] }));
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc))); type("@"); await tick();
    expect(ctl.getState().hasMore).toBe(true); ctl.loadMore(); await tick(); expect(ctl.getState().items.map((i) => i.id)).toEqual(["1", "2", "3"]); expect(ctl.getState().hasMore).toBe(false);
  });
  it("drops unsafe mention URLs", () => {
    expect(makeMentionNode({ id: "1", type: "x", label: "L", url: "javascript:alert(1)" }, "@").attrs.url).toBeNull();
    expect(makeMentionNode({ id: "1", type: "x", label: "L", url: "https://ok.test/u/1" }, "@").attrs.url).toBe("https://ok.test/u/1");
  });
});
