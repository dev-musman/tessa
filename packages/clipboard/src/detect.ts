import type { ClipboardPayload, SourceId } from "./types";

export type Detection = { source: SourceId; confidence: number; evidence: string[] };

/** Heuristic source detection from metadata, namespaces, classes and structure. Heuristics are evidence-based, never certain. */
export function detectSource(p: ClipboardPayload): Detection {
  const h = p.html ?? "";
  if (!h.trim()) return { source: p.text ? "plain-text" : "unknown", confidence: p.text ? 0.9 : 0, evidence: [] };
  const ev: string[] = [];
  const t = (re: RegExp, label: string) => (re.test(h) ? (ev.push(label), true) : false);
  const hit = (source: SourceId, confidence: number): Detection => ({ source, confidence, evidence: ev });

  if (t(/data-ue-clipboard|data-ue-doc/i, "ue-marker")) return hit("internal", 0.99);
  if (t(/<google-sheets-html-origin|data-sheets-(value|root|formula)/i, "google-sheets-markers")) return hit("google-sheets", 0.98);
  if (t(/id=["']docs-internal-guid-|data-docs-delta/i, "docs-internal-guid")) return hit("google-docs", 0.98);
  if (t(/urn:schemas-microsoft-com:office:excel|ProgId["']?\s+content=["']?Excel|content=["']?Microsoft Excel/i, "excel-namespace")) return hit("excel-desktop", 0.97);
  if (t(/urn:schemas-microsoft-com:office:powerpoint|ProgId["']?\s+content=["']?PowerPoint/i, "powerpoint-namespace")) return hit("powerpoint", 0.95);
  if (t(/class=["'][^"']*(?:OutlineElement|TextRun|NormalTextRun|EOP)\b|data-ccp-props|data-contrast=/i, "word-online-classes")) return hit("word-online", 0.8);
  if (t(/class=["'][^"']*\bewa-|data-ewa|class=["'][^"']*\bewrch-/i, "excel-online-classes")) return hit("excel-online", 0.6);
  if (t(/OutlookMessageHeader|divRplyFwdMsg|id=["']?(?:x_)?Signature|_MailOriginal|class=["']?x_MsoNormal/i, "outlook-markers")) return hit("outlook", 0.8);
  if (t(/class=["']?gmail_(?:quote|default|signature|attr)|data-smartmail=["']gmail/i, "gmail-markers")) return hit("gmail", 0.85);
  if (t(/urn:schemas-microsoft-com:office:word|ProgId["']?\s+content=["']?Word|content=["']?Microsoft Word|class=["']?Mso[A-Z]|mso-list:|<o:p>/i, "word-namespace")) return hit("word-desktop", 0.93);
  if (t(/content=["']?LibreOffice|sdval=|sdnum=|class=["']?western/i, "libreoffice-markers")) return hit("libreoffice", 0.85);
  if (t(/class=["'][^"']*\b(?:ql-|ProseMirror|fr-|cke_)|data-cke-|data-slate-|data-mce-|data-pm-slice/i, "editor-markers")) return hit("other-editor", 0.6);
  if (/<meta\s+charset|<html|<a\s+href|<article|<div|<span|<p[\s>]/i.test(h)) return { source: "website", confidence: 0.4, evidence: ["generic-html"] };
  return { source: "unknown", confidence: 0.2, evidence: [] };
}
