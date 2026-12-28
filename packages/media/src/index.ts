import { Plugin, PluginKey, NodeSelection, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView, type NodeView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { schema, imageDomAttrs } from "@dev-usma-07/schema";
import { isSafeUrl } from "@dev-usma-07/sanitization";
import { MediaError, type MediaAdapter, type UploadKind, type UploadResult } from "./adapters";
import { compressImage, transformImage, type CompressOptions, type ImageTransform } from "./images";
export * from "./adapters";
export * from "./images";
export * from "./image-edit";

export type MediaConfig = {
  upload: MediaAdapter;
  allowedImageTypes?: string[]; allowedFileTypes?: string[];
  maxImageBytes?: number; maxFileBytes?: number; maxFilesPerAction?: number;
  compress?: CompressOptions | false;
  concurrency?: number;
};
const DEFAULT_IMG = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const DEFAULT_FILES = ["application/pdf", "application/zip", "text/plain", "text/csv", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"];
const EXT_MIME: Record<string, string> = { pdf: "application/pdf", zip: "application/zip", txt: "text/plain", csv: "text/csv", doc: "application/msword", docx: DEFAULT_FILES[5], xls: "application/vnd.ms-excel", xlsx: DEFAULT_FILES[7], ppt: "application/vnd.ms-powerpoint", pptx: DEFAULT_FILES[9] };
/** Never accepted, whatever the host configures: active content and executables. */
const NEVER = /\.(svg|svgz|html?|xhtml|js|mjs|exe|msi|bat|cmd|com|scr|sh|ps1|jar|vbs|hta|dll)$/i;
const NEVER_MIME = /^(image\/svg|text\/html|application\/(x-msdownload|javascript|x-sh|xhtml))/i;

export type UploadTask = {
  id: string; kind: UploadKind; name: string; size: number; status: "queued" | "uploading" | "done" | "error" | "cancelled";
  progress: number; error: MediaError | null; previewUrl: string | null; result: UploadResult | null;
};
type Internal = UploadTask & { file: File; ac: AbortController | null };

export const mediaKey = new PluginKey("ue-media");

export class MediaController {
  private tasks = new Map<string, Internal>();
  private listeners = new Set<(t: UploadTask) => void>();
  private idle: (() => void)[] = [];
  /** Host/core hook: called for every rejected file. */
  reportRejected: (e: MediaError) => void = () => {};
  version = 0; private seq = 0; private running = 0; private queue: string[] = [];
  constructor(readonly cfg: MediaConfig, private getView: () => EditorView | null) {}

  subscribe(fn: (t: UploadTask) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  getTask(id: string): UploadTask | undefined { return this.tasks.get(id); }
  getTasks(): UploadTask[] { return [...this.tasks.values()].map(publicTask); }
  private emit(t: Internal) {
    this.version++;
    const v = this.getView(); if (v && !(v as any).isDestroyed) v.dispatch(v.state.tr.setMeta(mediaKey, "refresh").setMeta("addToHistory", false));
    this.listeners.forEach((l) => l(publicTask(t)));
    if (!this.hasActive()) this.idle.splice(0).forEach((r) => r());
  }
  private hasActive() { return [...this.tasks.values()].some((t) => t.status === "queued" || t.status === "uploading"); }
  /** Uploads still running, failed, or whose nodes still hold temporary URLs: the document must not be saved. */
  hasUnsettled(): boolean {
    const v = this.getView(); if (!v) return false;
    let bad = false; v.state.doc.descendants((n) => { if ((n.attrs.uploadId != null) || (n.type.name === "image" && /^blob:/.test(n.attrs.src))) bad = true; return !bad; });
    return bad;
  }
  whenIdle(): Promise<void> { return this.hasActive() ? new Promise((r) => this.idle.push(r)) : Promise.resolve(); }

  validate(file: File, kind: UploadKind): MediaError | null {
    const c = this.cfg;
    if (NEVER.test(file.name) || NEVER_MIME.test(file.type)) return new MediaError("TYPE_NOT_ALLOWED", `${file.name}: this file type is never allowed (active content or executable)`);
    const mime = file.type || EXT_MIME[file.name.split(".").pop()?.toLowerCase() ?? ""] || "";
    const allowed = kind === "image" ? c.allowedImageTypes ?? DEFAULT_IMG : c.allowedFileTypes ?? DEFAULT_FILES;
    if (!allowed.includes(mime)) return new MediaError("TYPE_NOT_ALLOWED", `${file.name}: type "${mime || "unknown"}" is not allowed`);
    const max = kind === "image" ? c.maxImageBytes ?? 10 * 1048576 : c.maxFileBytes ?? 25 * 1048576;
    if (file.size > max) return new MediaError("TOO_LARGE", `${file.name}: ${(file.size / 1048576).toFixed(1)} MB exceeds the ${(max / 1048576).toFixed(0)} MB limit`);
    return null;
  }
  classify(file: File): UploadKind { return (DEFAULT_IMG.concat(this.cfg.allowedImageTypes ?? [])).includes(file.type) ? "image" : "attachment"; }

  /** Insert files at `pos` (or the selection). Returns accepted tasks and rejections; rejections are never silent. */
  insertFiles(files: File[], pos?: number, forceKind?: UploadKind): { tasks: UploadTask[]; rejected: MediaError[] } {
    const v = this.getView(); const rejected: MediaError[] = []; const tasks: UploadTask[] = [];
    if (!v) return { tasks, rejected };
    const max = this.cfg.maxFilesPerAction ?? 20;
    files.forEach((file) => {
      if (tasks.length >= max) return rejected.push(new MediaError("TOO_MANY", `${file.name}: only ${max} files can be added at once`));
      const kind = forceKind ?? this.classify(file); const err = this.validate(file, kind);
      if (err) return rejected.push(err);
      tasks.push(publicTask(this.start(file, kind, pos)));
    });
    return { tasks, rejected };
  }
  private start(file: File, kind: UploadKind, pos?: number, replaceAt?: number): Internal {
    const v = this.getView()!; const id = `up_${Date.now().toString(36)}_${++this.seq}`;
    const previewUrl = kind === "image" ? URL.createObjectURL(file) : null;
    const t: Internal = { id, kind, name: file.name, size: file.size, status: "queued", progress: 0, error: null, previewUrl, result: null, file, ac: null };
    this.tasks.set(id, t);
    const node = kind === "image" ? schema.nodes.image.create({ src: previewUrl, alt: file.name, uploadId: id }) : schema.nodes.attachment.create({ name: file.name, size: file.size, mime: file.type || null, uploadId: id });
    let tr = v.state.tr;
    if (replaceAt != null) {
      const old = tr.doc.nodeAt(replaceAt)!; tr = tr.setNodeMarkup(replaceAt, undefined, { ...old.attrs, src: previewUrl, uploadId: id, assetId: null });
    } else {
      const at = pos ?? v.state.selection.to;
      if (kind === "image") tr = tr.insert(at, node);
      else { const $a = tr.doc.resolve(at); const after = $a.depth ? $a.after($a.depth > 0 ? 1 : 0) : at; tr = tr.insert(Math.min(after, tr.doc.content.size), node); }
    }
    v.dispatch(tr.scrollIntoView());
    this.queue.push(id); this.pump(); this.emit(t);
    return t;
  }
  private pump() {
    const lim = this.cfg.concurrency ?? 3;
    while (this.running < lim && this.queue.length) { const id = this.queue.shift()!; const t = this.tasks.get(id); if (t && t.status === "queued") void this.run(t); }
  }
  private async run(t: Internal) {
    this.running++; t.status = "uploading"; t.error = null; t.progress = 0; t.ac = new AbortController(); this.emit(t);
    try {
      let file = t.file;
      if (t.kind === "image" && this.cfg.compress !== false) { try { file = await compressImage(file, this.cfg.compress || {}); t.file = file; } catch { /* keep original */ } }
      if (t.ac.signal.aborted) throw new MediaError("CANCELLED", "Upload cancelled");
      const r = await this.cfg.upload(file, { signal: t.ac.signal, kind: t.kind, onProgress: (p) => { t.progress = Math.max(0, Math.min(1, p)); this.emit(t); } });
      if (!r || !r.assetId || !r.url) throw new MediaError("UPLOAD_FAILED", "Upload adapter returned no assetId/url");
      if (t.kind === "image" ? !isSafeUrl(r.url, "image") : !isSafeUrl(r.url, "link")) throw new MediaError("UPLOAD_FAILED", "Upload adapter returned an unsafe URL");
      if (t.ac.signal.aborted) throw new MediaError("CANCELLED", "Upload cancelled");
      t.result = r; t.status = "done"; t.progress = 1; this.finalize(t);
    } catch (e) {
      if (e instanceof MediaError && e.code === "CANCELLED" || t.ac?.signal.aborted) { t.status = "cancelled"; this.removeNodes(t.id); }
      else { t.status = "error"; t.error = e instanceof MediaError ? e : new MediaError("UPLOAD_FAILED", e instanceof Error ? e.message : "Upload failed", e); }
    } finally { this.running--; t.ac = null; this.emit(t); this.pump(); }
  }
  private mapNodes(id: string, fn: (n: PMNode, pos: number, tr: Transaction) => void) {
    const v = this.getView(); if (!v) return; const tr = v.state.tr; const hits: [PMNode, number][] = [];
    v.state.doc.descendants((n, pos) => { if (n.attrs.uploadId === id) hits.push([n, pos]); });
    const sel = v.state.selection; const keep = sel instanceof NodeSelection && hits.some(([, p]) => p === sel.from) ? sel.from : -1;
    for (const [n, pos] of hits.reverse()) fn(n, pos, tr);
    if (tr.docChanged) { if (keep >= 0 && tr.doc.nodeAt(keep)?.type.name === "image") tr.setSelection(NodeSelection.create(tr.doc, keep)); v.dispatch(tr.setMeta("addToHistory", false)); }
  }
  private finalize(t: Internal) {
    const r = t.result!;
    this.mapNodes(t.id, (n, pos, tr) => {
      if (n.type.name === "image") tr.setNodeMarkup(pos, undefined, { ...n.attrs, src: r.url, assetId: r.assetId, uploadId: null });
      else tr.setNodeMarkup(pos, undefined, { ...n.attrs, url: r.url, assetId: r.assetId, name: r.name ?? n.attrs.name, size: r.size ?? n.attrs.size, mime: r.mime ?? n.attrs.mime, uploadId: null });
    });
    if (t.previewUrl) URL.revokeObjectURL(t.previewUrl);
    t.previewUrl = null;
  }
  private removeNodes(id: string) { this.mapNodes(id, (n, pos, tr) => { tr.delete(pos, pos + n.nodeSize); }); const t = this.tasks.get(id); if (t?.previewUrl) { URL.revokeObjectURL(t.previewUrl); t.previewUrl = null; } }

  cancel(id: string) { const t = this.tasks.get(id); if (!t) return; if (t.status === "uploading") t.ac?.abort(); else if (t.status === "queued" || t.status === "error") { t.status = "cancelled"; this.removeNodes(id); this.emit(t); } }
  retry(id: string) { const t = this.tasks.get(id); if (!t || t.status !== "error") return false; t.status = "queued"; this.queue.push(id); this.pump(); this.emit(t); return true; }
  /** Release blob URLs and abort everything (editor destroy). */
  dispose() { this.tasks.forEach((t) => { t.ac?.abort(); if (t.previewUrl) URL.revokeObjectURL(t.previewUrl); }); this.tasks.clear(); this.listeners.clear(); this.queue = []; }

  insertImageUrl(url: string, alt = ""): boolean {
    const v = this.getView(); if (!v || !isSafeUrl(url, "image")) return false;
    v.dispatch(v.state.tr.replaceSelectionWith(schema.nodes.image.create({ src: url, alt })).scrollIntoView()); return true;
  }
  selectedImage(): { pos: number; node: PMNode } | null {
    const s = this.getView()?.state.selection; return s instanceof NodeSelection && s.node.type.name === "image" ? { pos: s.from, node: s.node } : null;
  }
  setImageAttrs(attrs: Record<string, any>): boolean {
    const v = this.getView(); const sel = this.selectedImage(); if (!v || !sel) return false;
    const allowed = ["alt", "title", "width", "height", "align", "border", "radius"]; const next: Record<string, any> = {};
    for (const k of allowed) if (k in attrs) next[k] = attrs[k] === "" ? null : attrs[k];
    if (next.align && !["left", "center", "right"].includes(next.align)) return false;
    const tr = v.state.tr.setNodeMarkup(sel.pos, undefined, { ...sel.node.attrs, ...next });
    v.dispatch(tr.setSelection(NodeSelection.create(tr.doc, sel.pos))); return true; // keep the image selected so the property bar stays open
  }
  /** Rotate/crop the selected image by re-encoding it and uploading as a replacement (the original asset is untouched). */
  async transformSelected(t: ImageTransform): Promise<void> {
    const sel = this.selectedImage(); if (!sel) throw new MediaError("UPLOAD_FAILED", "No image selected");
    const res = await fetch(sel.node.attrs.src); if (!res.ok) throw new MediaError("UPLOAD_FAILED", "Could not read the image (cross-origin or unavailable)");
    const file = await transformImage(await res.blob(), t, sel.node.attrs.alt || "image.png");
    this.start(file, "image", undefined, sel.pos);
  }
  /** The selected image's bytes, for the image editor (needs the image URL to be readable: same-origin, data:/blob:, or CORS-enabled). */
  async readSelected(): Promise<{ blob: Blob; name: string }> {
    const sel = this.selectedImage(); if (!sel) throw new MediaError("UPLOAD_FAILED", "No image selected");
    let res: Response; try { res = await fetch(sel.node.attrs.src); } catch (e) { throw new MediaError("UPLOAD_FAILED", "Could not read the image (cross-origin or unavailable)", e); }
    if (!res.ok) throw new MediaError("UPLOAD_FAILED", "Could not read the image (cross-origin or unavailable)");
    return { blob: await res.blob(), name: sel.node.attrs.alt || "image.png" };
  }
  /** Replace the selected image with a new file. */
  replaceSelected(file: File): MediaError | null {
    const sel = this.selectedImage(); if (!sel) return new MediaError("UPLOAD_FAILED", "No image selected");
    const err = this.validate(file, "image"); if (err) return err;
    this.start(file, "image", undefined, sel.pos); return null;
  }
}
const publicTask = (t: Internal): UploadTask => ({ id: t.id, kind: t.kind, name: t.name, size: t.size, status: t.status, progress: t.progress, error: t.error, previewUrl: t.previewUrl, result: t.result });

/** Image NodeView: renders via the shared exporter attrs, adds a resize handle when selected. */
class ImageView implements NodeView {
  dom: HTMLElement; img: HTMLImageElement; handle: HTMLElement;
  constructor(private node: PMNode, private view: EditorView, private getPos: () => number | undefined) {
    this.dom = document.createElement("span"); this.dom.className = "ue-img"; this.dom.style.cssText = "position:relative;display:inline-block;line-height:0;max-width:100%";
    this.img = document.createElement("img"); this.dom.appendChild(this.img);
    this.handle = document.createElement("span"); this.handle.className = "ue-img-handle"; this.handle.setAttribute("aria-hidden", "true");
    this.handle.style.cssText = "display:none;position:absolute;right:-4px;bottom:-4px;width:10px;height:10px;background:#2563eb;border:1px solid #fff;cursor:nwse-resize;touch-action:none";
    this.dom.appendChild(this.handle); this.render();
    this.handle.addEventListener("pointerdown", (e) => this.startResize(e));
  }
  private render() {
    const a = imageDomAttrs(this.node.attrs);
    for (const k of Array.from(this.img.attributes)) this.img.removeAttribute(k.name);
    for (const [k, v] of Object.entries(a)) this.img.setAttribute(k, v);
    // alignment/float belongs to the wrapper in the editor; the image itself fills it
    const wrap = this.dom.style; wrap.float = ({ left: "left", right: "right" } as any)[this.node.attrs.align] ?? ""; wrap.display = this.node.attrs.align === "center" ? "block" : "inline-block";
    wrap.margin = this.node.attrs.align === "center" ? "0 auto" : this.node.attrs.align === "left" ? "0 1em .5em 0" : this.node.attrs.align === "right" ? "0 0 .5em 1em" : "";
    if (this.node.attrs.align === "center") wrap.width = this.img.style.width || "";
    this.img.style.float = ""; this.img.style.margin = ""; this.img.style.display = "block";
    this.img.draggable = false;
    if (this.node.attrs.uploadId) this.dom.setAttribute("data-uploading", "1"); else this.dom.removeAttribute("data-uploading");
  }
  private startResize(e: PointerEvent) {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX, startY = e.clientY, w0 = this.img.getBoundingClientRect().width || this.img.width, h0 = this.img.getBoundingClientRect().height || this.img.height;
    this.handle.setPointerCapture?.(e.pointerId);
    let w = w0, h = h0; let free = e.shiftKey;
    const move = (ev: PointerEvent) => { free = ev.shiftKey; w = Math.max(24, w0 + ev.clientX - startX); h = free ? Math.max(24, h0 + ev.clientY - startY) : h0 * (w / w0); this.img.style.width = w + "px"; this.img.style.height = free ? h + "px" : "auto"; };
    const up = () => {
      this.handle.removeEventListener("pointermove", move); this.handle.removeEventListener("pointerup", up);
      const pos = this.getPos(); if (pos == null) return;
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, width: Math.round(w) + "px", height: free ? Math.round(h) + "px" : null }));
    };
    this.handle.addEventListener("pointermove", move); this.handle.addEventListener("pointerup", up);
  }
  update(node: PMNode) { if (node.type !== this.node.type) return false; this.node = node; this.render(); return true; }
  selectNode() { this.dom.classList.add("ue-selected"); this.handle.style.display = "block"; this.dom.style.outline = "2px solid #2563eb"; }
  deselectNode() { this.dom.classList.remove("ue-selected"); this.handle.style.display = "none"; this.dom.style.outline = ""; }
  stopEvent(e: Event) { return e.target === this.handle; }
  ignoreMutation() { return true; }
}

export function createMediaPlugin(controller: MediaController) {
  let memo: { doc: PMNode; version: number; set: DecorationSet } | null = null;
  const files = (dt: DataTransfer | null) => Array.from(dt?.files ?? []);
  return new Plugin({
    key: mediaKey,
    props: {
      nodeViews: { image: (node, view, getPos) => new ImageView(node, view, getPos) },
      decorations(state) {
        if (memo && memo.doc === state.doc && memo.version === controller.version) return memo.set;
        const ds: Decoration[] = [];
        state.doc.descendants((n, pos) => {
          const id = n.attrs.uploadId; if (id == null) return;
          const t = controller.getTask(id); const st = t?.status ?? "queued";
          ds.push(Decoration.node(pos, pos + n.nodeSize, { class: `ue-upload ue-upload-${st}`, "data-upload-id": id, "data-upload-status": st, style: `--ue-progress:${Math.round((t?.progress ?? 0) * 100)}%`, "aria-busy": st === "uploading" ? "true" : "false" }));
        });
        const set = DecorationSet.create(state.doc, ds); memo = { doc: state.doc, version: controller.version, set }; return set;
      },
      handlePaste(view, event) {
        const fs = files(event.clipboardData); const hasHtml = !!event.clipboardData?.getData("text/html"); const hasText = !!event.clipboardData?.getData("text/plain");
        if (!fs.length || hasHtml || hasText) return false;
        const { rejected } = controller.insertFiles(fs); rejected.forEach((r) => controller.reportRejected(r)); event.preventDefault(); void view; return true;
      },
      handleDrop(view, event) {
        const fs = files((event as DragEvent).dataTransfer); if (!fs.length) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        const { rejected } = controller.insertFiles(fs, at); rejected.forEach((r) => controller.reportRejected(r)); event.preventDefault(); return true;
      },
    },
  });
}
