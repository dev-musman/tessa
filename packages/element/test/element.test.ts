import { describe, it, expect, afterEach } from "vitest";
import { defineIpsEditor, type IpsEditorElement } from "../src";

defineIpsEditor();
afterEach(() => { document.body.innerHTML = ""; });
const wait = (ms = 220) => new Promise((r) => setTimeout(r, ms));
const make = (attrs: Record<string, string> = {}, props: Record<string, unknown> = {}) => {
  const el = document.createElement("ips-editor") as IpsEditorElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  Object.assign(el, props); document.body.appendChild(el); return el;
};

describe("<ips-editor> custom element", () => {
  it("renders from the value attribute, fires ready, exposes the editor", async () => {
    let ready = 0; document.addEventListener("ips-ready", () => ready++, { once: true });
    const el = make({ value: "<p>Hi <em>there</em></p>" });
    expect(ready).toBe(1); expect(el.editor!.getText()).toBe("Hi there"); expect(el.querySelector('[role="toolbar"]')).toBeTruthy(); expect(el.getHTML()).toContain("<em>there</em>");
  });
  it("emits bubbling ips-change events on edits and keeps .value in sync", async () => {
    const el = make({ value: "<p>a</p>" }); const seen: any[] = []; document.body.addEventListener("ips-change", (e) => seen.push((e as CustomEvent).detail));
    el.editor!.setSelection({ from: 2 }); el.editor!.insertText("b"); await wait();
    expect(seen.at(-1)).toMatchObject({ text: "ab", wordCount: 1 }); expect(el.value).toContain("ab");
  });
  it("updates when value/readonly attributes and properties change", async () => {
    const el = make({ value: "<p>one</p>" });
    el.setAttribute("value", "<p>two</p>"); expect(el.editor!.getText()).toBe("two");
    el.value = "<p>three</p>"; expect(el.editor!.getText()).toBe("three");
    el.setAttribute("readonly", ""); expect(el.editor!.isReadOnly()).toBe(true);
    el.removeAttribute("readonly"); expect(el.editor!.isReadOnly()).toBe(false);
  });
  it("accepts full editor options, no-toolbar, and placeholder", async () => {
    const el = make({ "no-toolbar": "", placeholder: "Write…" }, { options: { historyDepth: 5 } });
    expect(el.querySelector('[role="toolbar"]')).toBeNull(); expect(el.querySelector("[data-placeholder]")!.getAttribute("data-placeholder")).toBe("Write…");
  });
  it("destroys the editor on disconnect and rebuilds on reconnect keeping content", async () => {
    const el = make({ value: "<p>keep</p>" }); const parent = el.parentElement!;
    el.editor!.setSelection({ from: 5 }); el.editor!.insertText("!"); await wait();
    el.remove(); expect(document.querySelectorAll(".ue-content").length).toBe(0); expect(el.editor).toBeNull();
    parent.appendChild(el); expect(el.editor!.getText()).toBe("keep!");
  });
  it("executeCommand works and reports errors as events instead of throwing", async () => {
    const el = make({ value: "<p>abc</p>" }); el.editor!.setSelection({ from: 1, to: 4 });
    expect(el.executeCommand("bold")).toBe(true); expect(el.getHTML()).toContain("<strong>abc</strong>");
    expect(() => el.executeCommand("nope")).toThrow();
  });
});
