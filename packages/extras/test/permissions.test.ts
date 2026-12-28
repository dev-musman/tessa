import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
import { review, permissions } from "../src";

const eds: Tessa[] = [];
function mk(role: any) { const r = document.createElement("div"); document.body.appendChild(r); const rv = review({ author: "U" }); const p = permissions({ role }); const e = new Tessa(r, { content: "<p>hello world</p>", plugins: [...rv.plugins, p] }); eds.push(e); return { e, rv, p }; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });

describe("permissions", () => {
  it("viewer cannot change the document", () => { const { e } = mk("viewer"); e.setSelection({ from: 1 }); e.insertText("x"); expect(e.getText()).toBe("hello world"); });
  it("commenter can comment but not edit or format", () => {
    const { e, rv } = mk("commenter"); e.setSelection({ from: 1 }); e.insertText("x"); expect(e.getText()).toBe("hello world");
    e.setSelection({ from: 1, to: 6 }); e.executeCommand("bold"); expect(e.getHTML()).not.toContain("<strong");
    expect(rv.comments.add("nice", "U")).not.toBeNull(); expect(e.getHTML()).toContain("data-ue-comment"); expect(rv.comments.remove(rv.comments.list()[0].id)).toBe(true);
  });
  it("suggester text edits become suggestions; structural edits are refused", async () => {
    const { e, rv } = mk("suggester"); await Promise.resolve(); expect(rv.track.suggesting).toBe(true); e.setSelection({ from: 6 }); e.insertText("big ");
    expect(rv.track.list()[0]).toMatchObject({ type: "add", text: "big " }); e.view.dispatch(e.view.state.tr.split(3)); expect(e.doc.childCount).toBe(1);
  });
  it("editor is unrestricted and the role can be changed at runtime", () => {
    const { e, p } = mk("editor"); e.insertText("a"); expect(e.getText()).toContain("a"); p.setRole("viewer"); e.insertText("b"); expect(e.getText()).not.toContain("b");
    expect(e.executeCommand("setRole", "bogus")).toBe(false); expect(e.executeCommand("setRole", "editor")).toBe(true); e.insertText("c"); expect(e.getText()).toContain("c");
  });
});
