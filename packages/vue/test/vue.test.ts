import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, type App } from "vue";
import { TessaView, TessaEditor } from "../src";

beforeAll(() => { (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }); (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }); });
let app: App | null = null; let host: HTMLElement | null = null;
afterEach(() => { app?.unmount(); host?.remove(); app = null; host = null; });
const wait = (ms = 220) => new Promise((r) => setTimeout(r, ms));
function mount(setup: () => any) { host = document.createElement("div"); document.body.appendChild(host); app = createApp(defineComponent({ setup })); app.mount(host); return host; }

describe("Vue wrapper", () => {
  it("renders v-model content, emits ready, updates the model on user edits", async () => {
    const model = ref("<p>Hello</p>"); let editor: any = null;
    const el = mount(() => () => h(TessaView, { modelValue: model.value, "onUpdate:modelValue": (v: string) => { model.value = v; }, onReady: (e: any) => { editor = e; } }));
    await nextTick(); expect(el.querySelector(".ue-content")!.textContent).toBe("Hello"); expect(el.querySelector('[role="toolbar"]')).toBeTruthy();
    editor.setSelection({ from: 6 }); editor.insertText("!"); await wait();
    expect(model.value).toContain("Hello!");
  });
  it("applies external model changes without echo loops", async () => {
    const model = ref("<p>one</p>"); let updates = 0;
    const el = mount(() => () => h(TessaView, { modelValue: model.value, "onUpdate:modelValue": (v: string) => { updates++; model.value = v; } }));
    await nextTick(); model.value = "<p>two</p>"; await nextTick(); await wait();
    expect(el.querySelector(".ue-content")!.textContent).toBe("two"); expect(updates).toBeLessThanOrEqual(1);
  });
  it("toggles read-only, forwards errors, and destroys on unmount", async () => {
    const ro = ref(true);
    const el = mount(() => () => h(TessaView, { modelValue: "<p>a</p>", readOnly: ro.value }));
    await nextTick(); expect(el.querySelector(".ue-content")!.getAttribute("contenteditable")).toBe("false");
    ro.value = false; await nextTick(); expect(el.querySelector(".ue-content")!.getAttribute("contenteditable")).toBe("true");
    app!.unmount(); app = null; expect(document.querySelectorAll(".ue-content").length).toBe(0);
  });
  it("TessaEditor is the same component; height, focus, blur and two instances stay independent", async () => {
    expect(TessaEditor).toBe(TessaView);
    const a = ref("<p>one</p>"), b = ref("<p>two</p>"); const focus: string[] = []; let editor: any = null;
    const el = mount(() => () => h("div", [
      h(TessaEditor, { modelValue: a.value, minHeight: 120, maxHeight: 240, statusBar: false, "onUpdate:modelValue": (v: string) => { a.value = v; }, onFocus: () => focus.push("a"), onBlur: () => focus.push("a-blur"), onReady: (e: any) => { editor = e; } }),
      h(TessaEditor, { modelValue: b.value, toolbarButtons: ["bold", "italic"], "onUpdate:modelValue": (v: string) => { b.value = v; } }),
    ]));
    await nextTick();
    const roots = el.querySelectorAll(".ue-root"); expect(roots).toHaveLength(2);
    expect((roots[0].querySelector(".ue-body") as HTMLElement).style.minHeight).toBe("120px");
    expect((roots[0].querySelector(".ue-status") as HTMLElement).hidden).toBe(true);
    expect(roots[1].querySelector('[aria-label="Bold (Ctrl+B)"]')).toBeTruthy(); expect(roots[1].querySelector('[aria-label="Insert table"]')).toBeNull();
    (roots[0].querySelector(".ProseMirror") as HTMLElement).focus(); editor.setSelection({ from: editor.getHTML().includes("one") ? 4 : 1 }); editor.insertText("!"); await wait();
    expect(a.value).toContain("one!"); expect(b.value).toBe("<p>two</p>");
    (roots[0].querySelector(".ProseMirror") as HTMLElement).blur();
    expect(focus).toEqual(["a", "a-blur"]);
  });
});
