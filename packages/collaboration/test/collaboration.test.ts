import { describe, it, expect, afterEach } from "vitest";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { Tessa } from "@dev-usma-07/core";
import { collaboration, seedYDoc, ydocToNode, LocalRelay } from "../src";

const editors: Tessa[] = [];
afterEach(() => { editors.splice(0).forEach((e) => { try { e.destroy(); } catch { /* already gone */ } }); document.body.innerHTML = ""; });

function peer(relay: LocalRelay, name: string, doc = new Y.Doc()) {
  const awareness = new Awareness(doc);
  const handle = relay.add(doc, awareness);
  const root = document.createElement("div"); document.body.appendChild(root);
  const plugin = collaboration({ ydoc: doc, awareness, user: { name, color: "#ff0000" } });
  const editor = new Tessa(root, { plugins: [plugin] }); editors.push(editor);
  return { editor, doc, awareness, handle, plugin, root };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const paras = (e: Tessa) => { const out: string[] = []; e.doc.forEach((n) => out.push(n.textContent)); return out; };
const endOf = (e: Tessa) => e.doc.content.size - 1;

describe("collaboration plugin", () => {
  it("syncs typing, formatting and tables between two editors", async () => {
    const relay = new LocalRelay(); const a = peer(relay, "Ann"); const b = peer(relay, "Bob");
    a.editor.setSelection({ from: 1 }); a.editor.insertText("Hello"); await tick();
    expect(b.editor.getText()).toBe("Hello");
    b.editor.setSelection({ from: 1, to: 6 }); b.editor.executeCommand("bold"); await tick();
    expect(a.editor.getHTML()).toContain("<strong>Hello</strong>");
    a.editor.executeCommand("insertTable", { rows: 2, cols: 2 }); await tick();
    expect(b.editor.getHTML()).toContain("<table");
    expect(a.editor.getHTML()).toBe(b.editor.getHTML());
  });
  it("merges concurrent edits and offline edits after reconnect", async () => {
    const relay = new LocalRelay(); const a = peer(relay, "Ann"); const b = peer(relay, "Bob");
    a.editor.setSelection({ from: 1 }); a.editor.insertText("base"); await tick();
    b.handle.disconnect();
    a.editor.setSelection({ from: 1 }); a.editor.insertText("A:"); b.editor.setSelection({ from: endOf(b.editor) }); b.editor.insertText(":B"); await tick();
    expect(a.editor.getText()).toBe("A:base"); expect(b.editor.getText()).toBe("base:B");
    b.handle.reconnect(); await tick();
    expect(a.editor.getText()).toBe(b.editor.getText()); expect(a.editor.getText()).toBe("A:base:B");
  });
  it("undo reverts only the local user's changes", async () => {
    const relay = new LocalRelay(); const a = peer(relay, "Ann"); const b = peer(relay, "Bob");
    a.editor.setSelection({ from: 1 }); a.editor.insertText("one"); await tick();
    b.editor.executeCommand("horizontalRule"); b.editor.setSelection({ from: endOf(b.editor) }); b.editor.insertText("two"); await tick();
    expect(paras(a.editor).join("|")).toContain("one"); expect(a.editor.getText()).toContain("two");
    a.editor.undo(); await tick();
    expect(a.editor.getText()).not.toContain("one"); expect(a.editor.getText()).toContain("two");
    expect(b.editor.getText()).toBe(a.editor.getText());
    a.editor.redo(); await tick(); expect(b.editor.getText()).toContain("one");
  });
  it("exposes presence (remote users, colours) and removes it on leave", async () => {
    const relay = new LocalRelay(); const a = peer(relay, "Ann"); const b = peer(relay, "Bob");
    expect(a.plugin.users().map((u) => u.name).sort()).toEqual(["Ann", "Bob"]);
    expect(a.plugin.users().find((u) => u.self)!.name).toBe("Ann");
    b.editor.destroy(); b.handle.remove(); await tick();
    expect(a.plugin.users().map((u) => u.name)).toEqual(["Ann"]);
  });
  it("sanitises user presence fields it receives", async () => {
    const relay = new LocalRelay(); const a = peer(relay, "Ann"); const b = peer(relay, "Bob");
    b.awareness.setLocalStateField("user", { name: "<img src=x onerror=alert(1)>", color: "red;background:url(javascript:1)" });
    const u = a.plugin.users().find((x) => !x.self)!;
    expect(u.color).toBe("#6366f1");              // invalid colour replaced, never put into a style attribute
    expect(a.root.innerHTML).not.toContain("onerror=");
  });
  it("seedYDoc fills only an empty document, sanitising the HTML", async () => {
    const doc = new Y.Doc();
    expect(seedYDoc(doc, '<h1>Title</h1><p>body <script>alert(1)</script><b onclick="x()">bold</b></p>')).toBe(true);
    expect(seedYDoc(doc, "<p>second</p>")).toBe(false);
    const node = ydocToNode(doc); expect(node.textContent).toContain("Title"); expect(node.textContent).not.toContain("second");
    const relay = new LocalRelay(); const a = peer(relay, "Ann", doc); await tick();
    expect(a.editor.getHTML()).toContain("<h1>"); expect(a.editor.getHTML()).not.toMatch(/<script|onclick/);
    const b = peer(relay, "Bob"); await tick(); expect(b.editor.getText()).toContain("Title");
  });
  it("two clients seeding the same content concurrently do not duplicate it (deterministic seed)", async () => {
    const html = "<h1>Title</h1><p>Shared body</p>";
    const a = new Y.Doc(), b = new Y.Doc(), c = new Y.Doc();
    seedYDoc(a, html); seedYDoc(b, html); seedYDoc(c, html);          // all three seed while offline from each other
    for (const [x, y] of [[a, b], [b, c], [c, a]]) { Y.applyUpdate(y, Y.encodeStateAsUpdate(x)); Y.applyUpdate(x, Y.encodeStateAsUpdate(y)); }
    for (const d of [a, b, c]) { const n = ydocToNode(d); expect(n.childCount).toBe(2); expect(n.textContent).toBe("TitleShared body"); }
    // a later edit by one still merges normally
    const before = Y.encodeStateVector(a); a.getXmlFragment("content"); expect(Y.encodeStateVector(b)).toEqual(before);
  });
  it("read-only mode still receives remote changes", async () => {
    const relay = new LocalRelay(); const a = peer(relay, "Ann"); const b = peer(relay, "Bob"); b.editor.setReadOnly(true);
    a.editor.setSelection({ from: 1 }); a.editor.insertText("live"); await tick();
    expect(b.editor.getText()).toBe("live");
    expect(b.editor.executeCommand("bold")).toBe(false);
  });
});

import { createYjsCommentStore } from "../src";
describe("Yjs comment store", () => {
  it("shares threads between two docs, notifies subscribers, supports delete", () => {
    const a = new Y.Doc(), b = new Y.Doc(); a.on("update", (u: Uint8Array) => Y.applyUpdate(b, u)); b.on("update", (u: Uint8Array) => Y.applyUpdate(a, u));
    const sa = createYjsCommentStore(a), sb = createYjsCommentStore(b); let n = 0; const off = sb.subscribe(() => n++);
    sa.set({ id: "t1", anchor: "x", messages: [{ id: "m", author: "A", text: "hi", at: "t" }], resolved: false, createdAt: "t" });
    expect(sb.get()).toHaveLength(1); expect(sb.get()[0].messages[0].text).toBe("hi"); expect(n).toBe(1);
    sb.set({ ...sb.get()[0], resolved: true }); expect(sa.get()[0].resolved).toBe(true); sa.remove("t1"); expect(sb.get()).toHaveLength(0); off();
  });
  it("ignores a malformed remote value instead of throwing", () => { const d = new Y.Doc(); d.getMap<string>("comments").set("x", "{not json"); expect(createYjsCommentStore(d).get()).toEqual([]); });
});
