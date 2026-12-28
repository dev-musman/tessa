export type UploadKind = "image" | "attachment";
export type UploadResult = { assetId: string; url: string; name?: string; size?: number; mime?: string };
export type UploadContext = { signal: AbortSignal; onProgress: (fraction: number) => void; kind: UploadKind };
export type MediaAdapter = (file: File, ctx: UploadContext) => Promise<UploadResult>;

export class MediaError extends Error {
  constructor(public code: "TYPE_NOT_ALLOWED" | "TOO_LARGE" | "TOO_MANY" | "UPLOAD_FAILED" | "CANCELLED" | "UNSETTLED", message: string, public cause?: unknown) { super(message); this.name = "MediaError"; }
}
const abortErr = () => new MediaError("CANCELLED", "Upload cancelled");

/** Offline/self-contained adapter: embeds the file as a data URL (no server). Suitable for demos and small images only. */
export function createDataUrlAdapter(opts: { delayMs?: number; failWhen?: (file: File) => boolean } = {}): MediaAdapter {
  return (file, { signal, onProgress }) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortErr());
    const steps = opts.delayMs ? 5 : 1; let i = 0;
    const timer = setInterval(() => { i++; onProgress(Math.min(0.9, i / (steps + 1))); if (i >= steps) { clearInterval(timer); read(); } }, (opts.delayMs ?? 0) / steps || 0);
    signal.addEventListener("abort", () => { clearInterval(timer); reject(abortErr()); }, { once: true });
    const read = () => {
      if (opts.failWhen?.(file)) return reject(new MediaError("UPLOAD_FAILED", "Simulated upload failure"));
      const fr = new FileReader();
      fr.onload = () => { onProgress(1); resolve({ assetId: "local_" + Math.random().toString(36).slice(2, 10), url: String(fr.result), name: file.name, size: file.size, mime: file.type }); };
      fr.onerror = () => reject(new MediaError("UPLOAD_FAILED", "Could not read file"));
      fr.readAsDataURL(file);
    };
  });
}

function xhrSend(method: string, url: string, body: XMLHttpRequestBodyInit, headers: Record<string, string>, ctx: UploadContext, withCredentials = false): Promise<XMLHttpRequest> {
  return new Promise((resolve, reject) => {
    if (ctx.signal.aborted) return reject(abortErr());
    const x = new XMLHttpRequest();
    x.open(method, url); x.withCredentials = withCredentials;
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) ctx.onProgress(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? (ctx.onProgress(1), resolve(x)) : reject(new MediaError("UPLOAD_FAILED", `Upload failed with HTTP ${x.status}`)));
    x.onerror = () => reject(new MediaError("UPLOAD_FAILED", "Network error during upload"));
    ctx.signal.addEventListener("abort", () => { x.abort(); reject(abortErr()); }, { once: true });
    x.send(body);
  });
}

/** multipart/form-data POST to a host endpoint (e.g. the reference backend POST /api/editor/assets or any custom API). */
export function createXhrAdapter(o: { endpoint: string; fieldName?: string; headers?: () => Record<string, string> | Promise<Record<string, string>>; fields?: Record<string, string>; withCredentials?: boolean; parse?: (json: any, file: File) => UploadResult }): MediaAdapter {
  return async (file, ctx) => {
    const fd = new FormData(); for (const [k, v] of Object.entries(o.fields ?? {})) fd.append(k, v); fd.append(o.fieldName ?? "file", file, file.name);
    const x = await xhrSend("POST", o.endpoint, fd, await (o.headers?.() ?? {}), ctx, o.withCredentials);
    let json: any; try { json = JSON.parse(x.responseText); } catch (e) { throw new MediaError("UPLOAD_FAILED", "Upload response was not JSON", e); }
    const r = o.parse ? o.parse(json, file) : json;
    if (!r?.assetId || !r?.url) throw new MediaError("UPLOAD_FAILED", "Upload response missing assetId/url");
    return { name: file.name, size: file.size, mime: file.type, ...r };
  };
}

/** Direct-to-storage upload for S3 / MinIO / any presigned-PUT store. The host signs on its backend; credentials never reach the browser. */
export function createPresignedAdapter(o: { sign: (file: File) => Promise<{ uploadUrl: string; method?: string; headers?: Record<string, string>; assetId: string; url: string }> }): MediaAdapter {
  return async (file, ctx) => {
    const s = await o.sign(file);
    await xhrSend(s.method ?? "PUT", s.uploadUrl, file, { "Content-Type": file.type || "application/octet-stream", ...(s.headers ?? {}) }, ctx);
    return { assetId: s.assetId, url: s.url, name: file.name, size: file.size, mime: file.type };
  };
}
