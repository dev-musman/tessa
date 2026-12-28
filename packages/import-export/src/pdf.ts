import { ConversionError } from "./common";

export type PdfExporterOptions = {
  /** Endpoint of a service that renders HTML to PDF (see @dev-usma-07/server POST /api/export/pdf). */
  endpoint: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  fetch?: typeof fetch;
  /** PDF page options passed through to the service. */
  options?: { format?: "A4" | "Letter"; landscape?: boolean; margin?: string; printBackground?: boolean };
  timeoutMs?: number;
};

/** Sends the document HTML to a host-configured endpoint. Nothing leaves the browser unless the host configures this and calls it. */
export function createPdfExporter(cfg: PdfExporterOptions) {
  return async function exportPdf(html: string, extra?: PdfExporterOptions["options"]): Promise<ArrayBuffer> {
    const f = cfg.fetch ?? fetch;
    const headers = typeof cfg.headers === "function" ? await cfg.headers() : cfg.headers ?? {};
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 60_000);
    try {
      const res = await f(cfg.endpoint, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ html, options: { ...cfg.options, ...extra } }), signal: ctl.signal });
      if (!res.ok) throw new ConversionError("UNSUPPORTED", `PDF service responded ${res.status}`);
      const ct = res.headers.get("content-type") ?? "";
      if (!/application\/pdf/i.test(ct)) throw new ConversionError("INVALID_FILE", "PDF service returned a non-PDF response");
      return await res.arrayBuffer();
    } finally { clearTimeout(timer); }
  };
}

/**
 * Browser print route (no server): opens the browser's print dialog for a sandboxed copy of the document, from which the user can "Save as PDF".
 * Scripts are disabled in the frame. Output depends on the browser's print engine; this is not a programmatic PDF generator.
 */
export function printHtml(html: string, doc: Document = document): () => void {
  const frame = doc.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'">`;
  frame.srcdoc = html.replace(/<head([^>]*)>/i, `<head$1>${csp}`).replace(/^(?!.*<head)/i, csp);
  doc.body.appendChild(frame);
  frame.onload = () => { try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } finally { setTimeout(() => frame.remove(), 60_000); } };
  return () => frame.remove();
}
