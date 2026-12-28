import { parse } from "parse5";
import { sanitizeFidelityHtml } from "@dev-usma-07/html-fidelity";

export type SourceDiagnostic = { from: number; to: number; severity: "error" | "warning" | "info"; code: string; message: string; source: "parser" | "policy" };
const SOFT = new Set(["missing-doctype", "non-void-html-element-start-tag-with-trailing-solidus"]);
const humanize = (c: string) => c.replace(/-/g, " ");

/** HTML parse errors (parse5, HTML spec error codes) plus policy findings: what the sanitiser would remove on apply. */
export function diagnose(html: string, opts: { policy?: boolean } = {}): SourceDiagnostic[] {
  const out: SourceDiagnostic[] = [];
  try {
    parse(html, { sourceCodeLocationInfo: true, onParseError: (e) => { out.push({ from: e.startOffset, to: Math.max(e.endOffset, e.startOffset + 1), severity: SOFT.has(e.code) ? "info" : "warning", code: e.code, message: humanize(e.code), source: "parser" }); } });
  } catch (e: any) { out.push({ from: 0, to: Math.min(1, html.length), severity: "error", code: "parse-failed", message: e?.message ?? "Parse failed", source: "parser" }); }
  if (opts.policy !== false) {
    try {
      const { report } = sanitizeFidelityHtml(html);
      const seen = new Set<string>();
      for (const r of report.removed) {
        const key = r.kind + r.name + (r.detail ?? ""); if (seen.has(key)) continue; seen.add(key);
        let at = -1;
        if (r.kind === "element") at = html.toLowerCase().indexOf("<" + r.name.toLowerCase());
        else if (r.kind === "attribute") at = html.toLowerCase().indexOf(r.name.toLowerCase() + "=");
        else if (r.kind === "url" && r.detail) at = html.indexOf(r.detail.slice(0, 30));
        else if (r.kind === "css") at = html.toLowerCase().indexOf(r.name.toLowerCase());
        const from = Math.max(0, at); out.push({ from, to: Math.min(html.length, from + Math.max(1, (r.kind === "element" ? r.name.length + 1 : r.name.length))), severity: "warning", code: `removed-${r.kind}`, message: `${r.kind} '${r.name}' will be removed (${r.reason})`, source: "policy" });
      }
      for (const u of report.remoteResources) { const at = html.indexOf(u); out.push({ from: Math.max(0, at), to: Math.max(0, at) + Math.min(u.length, 60), severity: "info", code: "remote-resource", message: "Remote resource: blocked in previews by default", source: "policy" }); }
    } catch (e: any) { out.push({ from: 0, to: Math.min(1, html.length), severity: "error", code: e?.code ?? "rejected", message: e?.message ?? "Document rejected", source: "policy" }); }
  }
  return out.sort((a, b) => a.from - b.from);
}
