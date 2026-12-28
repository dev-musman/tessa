import { describe, it, expect, afterEach } from "vitest";
import { createElement, StrictMode, createRef, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TessaView, type TessaHandle, type TessaViewProps } from "../src";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null; let host: HTMLElement | null = null;
afterEach(async () => { if (root) await act(async () => root!.unmount()); host?.remove(); root = null; host = null; });
async function mount(props: TessaViewProps, opts: { strict?: boolean; ref?: React.Ref<TessaHandle> } = {}) {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  const el = createElement(TessaView, { ...props, ref: opts.ref });
  await act(async () => root!.render(opts.strict ? createElement(StrictMode, null, el) : el));
  return host;
}
const wait = (ms = 220) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

describe("React wrapper", () => {
  it("renders initial content with a toolbar and reports ready", async () => {
    let ready: any = null; const h = await mount({ value: "<p>Hello <strong>world</strong></p>", onReady: (e) => { ready = e; } });
    expect(h.querySelector(".ue-content")!.innerHTML).toContain("<strong>world</strong>");
    expect(h.querySelector('[role="toolbar"]')).toBeTruthy(); expect(ready.getText()).toBe("Hello world");
  });
  it("calls onChange for user edits and exposes the editor through a ref", async () => {
    const changes: string[] = []; const ref = createRef<TessaHandle>();
    await mount({ defaultValue: "<p>x</p>", onChange: (html) => changes.push(html) }, { ref });
    await act(async () => { ref.current!.editor!.setSelection({ from: 2 }); ref.current!.editor!.insertText("Y"); }); await wait();
    expect(changes.at(-1)).toContain("xY");
  });
  it("is controlled: prop changes update the editor without echo loops", async () => {
    const changes: string[] = []; let current = "<p>one</p>";
    const h = await mount({ value: current, onChange: (html) => { changes.push(html); } });
    current = "<p>two</p>"; await act(async () => root!.render(createElement(TessaView, { value: current, onChange: (html) => changes.push(html) }))); await wait();
    expect(h.querySelector(".ue-content")!.textContent).toBe("two");
    expect(changes.length).toBeLessThanOrEqual(1);
    await act(async () => root!.render(createElement(TessaView, { value: current, onChange: (html) => changes.push(html) }))); await wait();
    expect(changes.length).toBeLessThanOrEqual(1);
  });
  it("toggles read-only", async () => {
    const h = await mount({ value: "<p>a</p>", readOnly: true }); expect(h.querySelector(".ue-content")!.getAttribute("contenteditable")).toBe("false");
    await act(async () => root!.render(createElement(TessaView, { value: "<p>a</p>", readOnly: false }))); expect(h.querySelector(".ue-content")!.getAttribute("contenteditable")).toBe("true");
  });
  it("survives StrictMode double-mount and cleans up completely on unmount", async () => {
    const h = await mount({ value: "<p>s</p>" }, { strict: true });
    expect(h.querySelectorAll(".ue-content").length).toBe(1);
    await act(async () => root!.unmount()); root = null;
    expect(document.querySelectorAll(".ue-content").length).toBe(0);
  });
  it("passes editor options through (placeholder, toolbar off)", async () => {
    const h = await mount({ placeholder: "Type here", toolbar: false }); expect(h.querySelector('[role="toolbar"]')).toBeNull();
    expect(h.querySelector("[data-placeholder]")?.getAttribute("data-placeholder")).toBe("Type here");
  });
});
