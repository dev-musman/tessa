import { describe, it, expect } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "@dev-usma-07/schema";
import { checkLink, setLinkCommand, createAutolinkPlugin, linkRangeAt } from "../src";

describe("checkLink", () => {
  it.each([
    ["https://a.test/x?y=1", "https://a.test/x?y=1", "web"], ["example.com/path", "https://example.com/path", "web"], ["www.a.test", "https://www.a.test", "web"],
    ["bob@x.org", "mailto:bob@x.org", "email"], ["+1 (555) 123-4567", "tel:+15551234567", "tel"], ["#section-2", "#section-2", "anchor"], ["/docs/a", "/docs/a", "relative"],
  ])("%s", (i, href, kind) => expect(checkLink(i)).toEqual({ ok: true, href, kind }));
  it.each(["javascript:alert(1)", " JaVa\nScRiPt:alert(1)", "data:text/html,<script>", "vbscript:x", "file:///etc/passwd", "crm:1", "", "not a url"])("rejects %j", (i) => expect(checkLink(i).ok).toBe(false));
  it("allows host internal schemes only when configured", () => { expect(checkLink("crm:cust/1", { internalSchemes: ["crm"] })).toMatchObject({ ok: true, kind: "internal" }); });
});
const mk = (text: string, plugins: any[] = []) => { document.body.innerHTML = "<div id=e></div>";
  const v = new EditorView(document.getElementById("e")!, { state: EditorState.create({ doc: schema.node("doc", null, [schema.node("paragraph", null, [schema.text(text)])]), plugins }) });
  return v; };
describe("link commands", () => {
  it("sets, edits (cursor inside) and replaces text", () => {
    const v = mk("go here now"); v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 4, 8)));
    setLinkCommand({ href: "example.com", target: "_blank" })(v.state, v.dispatch);
    expect(v.state.doc.rangeHasMark(4, 8, schema.marks.link)).toBe(true);
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 6)));
    expect(linkRangeAt(v.state)).toMatchObject({ from: 4, to: 8 });
    setLinkCommand({ href: "https://b.test", text: "there" })(v.state, v.dispatch);
    expect(v.state.doc.textContent).toBe("go there now");
  });
  it("refuses unsafe hrefs", () => { const v = mk("abc"); v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 1, 3))); expect(setLinkCommand({ href: "javascript:alert(1)" })(v.state)).toBe(false); });
});
describe("autolink", () => {
  it("links a URL after typing space but not plain words", () => {
    const v = mk("see https://a.test/x.", [createAutolinkPlugin({})]); v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc)));
    v.dispatch(v.state.tr.insertText(" "));
    let href: string | null = null; v.state.doc.descendants((n) => { const m = schema.marks.link.isInSet(n.marks); if (m) href = m.attrs.href; });
    expect(href).toBe("https://a.test/x");
    const w = mk("hello", [createAutolinkPlugin({})]); w.dispatch(w.state.tr.setSelection(TextSelection.atEnd(w.state.doc))); w.dispatch(w.state.tr.insertText(" "));
    expect(w.state.doc.rangeHasMark(0, 6, schema.marks.link)).toBe(false);
  });
});
