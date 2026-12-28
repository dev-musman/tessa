export type PdfOptions = { format?: "A4" | "Letter" | "Legal" | "A3" | "A5"; landscape?: boolean; margin?: string; printBackground?: boolean };
export type PdfRenderer = { render(html: string, opts: PdfOptions): Promise<Uint8Array>; close(): Promise<void> };

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`;
const MARGIN = /^\d{1,3}(\.\d+)?(mm|cm|in|px)$/;

/**
 * Renders HTML to PDF with headless Chromium (playwright-core; needs a Chromium install).
 * The page is hostile-input-safe by construction: JavaScript disabled, every network request aborted (only data: URLs work),
 * a CSP meta is prepended, and each render uses a fresh incognito context that is closed afterwards.
 */
export function createChromiumPdfRenderer(opts: { timeoutMs?: number; maxConcurrent?: number; executablePath?: string } = {}): PdfRenderer {
  let browserP: Promise<any> | null = null;
  let active = 0; const waiters: (() => void)[] = [];
  const max = opts.maxConcurrent ?? 2;
  const acquire = async () => { if (active >= max) await new Promise<void>((r) => waiters.push(r)); active++; };
  const release = () => { active--; waiters.shift()?.(); };
  const browser = () => (browserP ??= import("playwright-core").then((pw) => pw.chromium.launch({ headless: true, executablePath: opts.executablePath })));
  return {
    async render(html, o) {
      const margin = o.margin && MARGIN.test(o.margin) ? o.margin : "15mm";
      await acquire();
      let ctx: any;
      try {
        const b = await browser();
        ctx = await b.newContext({ javaScriptEnabled: false, acceptDownloads: false, serviceWorkers: "block" });
        await ctx.route("**/*", (route: any) => route.abort());
        const page = await ctx.newPage();
        const doc = /<head[\s>]/i.test(html) ? html.replace(/<head([^>]*)>/i, `<head$1>${CSP}`) : `<!DOCTYPE html><html><head>${CSP}<meta charset="utf-8"></head><body>${html}</body></html>`;
        await page.setContent(doc, { waitUntil: "load", timeout: opts.timeoutMs ?? 30_000 });
        const pdf: Uint8Array = await page.pdf({ format: o.format ?? "A4", landscape: !!o.landscape, printBackground: o.printBackground !== false, margin: { top: margin, right: margin, bottom: margin, left: margin }, timeout: opts.timeoutMs ?? 30_000 });
        return new Uint8Array(pdf);
      } finally { try { await ctx?.close(); } catch { /* ignore */ } release(); }
    },
    async close() { if (browserP) { const b = await browserP.catch(() => null); await b?.close(); browserP = null; } },
  };
}
