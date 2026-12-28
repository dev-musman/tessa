import { describe, it, expect, beforeEach, vi } from "vitest";
import { EditorState, NodeSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "@dev-usma-07/schema";
import { MediaController, createMediaPlugin, createDataUrlAdapter, createXhrAdapter, MediaError, type MediaAdapter } from "../src";

let view: EditorView; let ctl: MediaController;
const file = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type });
function setup(upload: MediaAdapter, extra: any = {}) {
  document.body.innerHTML = "<div id=e></div>";
  ctl = new MediaController({ upload, compress: false, ...extra }, () => view);
  view = new EditorView(document.getElementById("e")!, { state: EditorState.create({ doc: schema.node("doc", null, [schema.node("paragraph", null, [schema.text("x")])]), plugins: [createMediaPlugin(ctl)] }) });
}
const imgs = () => { const o: any[] = []; view.state.doc.descendants((n) => { if (n.type.name === "image") o.push(n.attrs); }); return o; };
beforeEach(() => {
  (Range.prototype as any).getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }); (Range.prototype as any).getBoundingClientRect ??= () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
  URL.createObjectURL = vi.fn(() => "blob:test/" + Math.random()); URL.revokeObjectURL = vi.fn();
});

describe("upload manager", () => {
  it("inserts a preview, then swaps to the durable url + asset id", async () => {
    setup(async (f, c) => { c.onProgress(0.5); return { assetId: "a1", url: "https://cdn.test/a1.png" }; });
    const { tasks } = ctl.insertFiles([file("a.png", "image/png")]);
    expect(imgs()[0].src).toMatch(/^blob:/); expect(imgs()[0].uploadId).toBe(tasks[0].id); expect(ctl.hasUnsettled()).toBe(true);
    await ctl.whenIdle();
    expect(imgs()[0]).toMatchObject({ src: "https://cdn.test/a1.png", assetId: "a1", uploadId: null }); expect(ctl.hasUnsettled()).toBe(false); expect(URL.revokeObjectURL).toHaveBeenCalled();
  });
  it("rejects disallowed, oversized, active-content and excess files without silence", () => {
    setup(async () => ({ assetId: "x", url: "https://x.test/x" }), { maxImageBytes: 100, maxFilesPerAction: 2 });
    const r = ctl.insertFiles([file("big.png", "image/png", 500), file("x.svg", "image/svg+xml"), file("run.exe", "application/octet-stream"), file("ok.png", "image/png"), file("ok2.png", "image/png"), file("ok3.png", "image/png")]);
    expect(r.rejected.map((e) => e.code)).toEqual(["TOO_LARGE", "TYPE_NOT_ALLOWED", "TYPE_NOT_ALLOWED", "TOO_MANY"]); expect(r.tasks).toHaveLength(2);
    setup(async () => ({ assetId: "x", url: "https://x.test/x" }), { allowedFileTypes: ["text/html", "application/pdf"] });
    expect(ctl.insertFiles([file("p.html", "text/html")], undefined, "attachment").rejected[0].code).toBe("TYPE_NOT_ALLOWED"); // never allowed even if configured
  });
  it("failed upload keeps placeholder, blocks save, then retry succeeds", async () => {
    let n = 0; setup(async () => { if (n++ === 0) throw new MediaError("UPLOAD_FAILED", "nope"); return { assetId: "r1", url: "https://cdn.test/r1.png" }; });
    const { tasks } = ctl.insertFiles([file("a.png", "image/png")]); await ctl.whenIdle();
    expect(ctl.getTask(tasks[0].id)).toMatchObject({ status: "error" }); expect(ctl.hasUnsettled()).toBe(true);
    expect(ctl.retry(tasks[0].id)).toBe(true); await ctl.whenIdle();
    expect(imgs()[0].assetId).toBe("r1"); expect(ctl.hasUnsettled()).toBe(false);
  });
  it("cancel aborts the adapter and removes the placeholder", async () => {
    let aborted = false; setup((_f, c) => new Promise((_r, rej) => { c.signal.addEventListener("abort", () => { aborted = true; rej(new MediaError("CANCELLED", "c")); }); }));
    const { tasks } = ctl.insertFiles([file("a.png", "image/png")]); await Promise.resolve(); await Promise.resolve();
    ctl.cancel(tasks[0].id); await ctl.whenIdle(); expect(aborted).toBe(true); expect(imgs()).toHaveLength(0); expect(ctl.getTask(tasks[0].id)?.status).toBe("cancelled");
  });
  it("refuses adapters that return unsafe urls", async () => {
    setup(async () => ({ assetId: "x", url: "javascript:alert(1)" })); const { tasks } = ctl.insertFiles([file("a.png", "image/png")]); await ctl.whenIdle();
    expect(ctl.getTask(tasks[0].id)?.status).toBe("error");
  });
  it("attachments become attachment nodes with metadata", async () => {
    setup(async () => ({ assetId: "asset_9", url: "https://cdn.test/r.pdf" })); ctl.insertFiles([file("r.pdf", "application/pdf", 2048)]); await ctl.whenIdle();
    let a: any = null; view.state.doc.descendants((n) => { if (n.type.name === "attachment") a = n.attrs; });
    expect(a).toMatchObject({ name: "r.pdf", size: 2048, mime: "application/pdf", uploadId: null }); expect(a.assetId).toBe("asset_9"); expect(a.url).toBe("https://cdn.test/r.pdf");
    // data: URLs are not valid link targets, so the offline adapter is image-only
    setup(createDataUrlAdapter()); const t = ctl.insertFiles([file("r.pdf", "application/pdf")]).tasks[0]; await ctl.whenIdle(); expect(ctl.getTask(t.id)?.status).toBe("error");
  });
  it("image attributes: align, size, alt via selection; invalid align refused; insertImageUrl vets scheme", async () => {
    setup(async () => ({ assetId: "a", url: "https://cdn.test/a.png" })); ctl.insertFiles([file("a.png", "image/png")]); await ctl.whenIdle();
    let pos = -1; view.state.doc.descendants((n, p) => { if (n.type.name === "image") pos = p; });
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    expect(ctl.setImageAttrs({ align: "center", width: "200px", alt: "Logo", radius: "4px" })).toBe(true); expect(imgs()[0]).toMatchObject({ align: "center", width: "200px", alt: "Logo", radius: "4px" });
    expect(ctl.setImageAttrs({ align: "diagonal" })).toBe(false);
    expect(ctl.insertImageUrl("javascript:alert(1)")).toBe(false); expect(ctl.insertImageUrl("https://ok.test/i.png", "i")).toBe(true);
  });
});

describe("xhr adapter", () => {
  it("reports progress, parses response, supports abort", async () => {
    class FakeXHR { static last: FakeXHR; upload: any = {}; status = 200; responseText = JSON.stringify({ assetId: "s1", url: "https://s.test/s1.png" }); onload: any; onerror: any; aborted = false;
      open() { FakeXHR.last = this; } setRequestHeader() {} send() { setTimeout(() => { this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }); this.onload(); }, 0); } abort() { this.aborted = true; } }
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    const prog: number[] = []; const ad = createXhrAdapter({ endpoint: "/api/editor/assets" });
    const r = await ad(file("a.png", "image/png"), { signal: new AbortController().signal, onProgress: (p) => prog.push(p), kind: "image" });
    expect(r.assetId).toBe("s1"); expect(prog).toEqual([0.5, 1]);
    const ac = new AbortController(); const p = ad(file("a.png", "image/png"), { signal: ac.signal, onProgress: () => {}, kind: "image" }); ac.abort();
    await expect(p).rejects.toMatchObject({ code: "CANCELLED" }); vi.unstubAllGlobals();
  });
});
