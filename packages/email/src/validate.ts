import { FidelityDocument } from "@dev-usma-07/html-fidelity";
import { parseCss, parseStyle, type CssNode } from "@dev-usma-07/sanitization";
import { ALL_PROFILES, type ProfileId } from "./profiles";

export type Severity = "error" | "warning" | "info";
export type CompatIssue = { profile: ProfileId | "all"; severity: Severity; code: string; message: string; detail?: string };

const GMAIL_PROPS = /^(position|top|right|bottom|left|z-index|flex(-[a-z]+)?|grid(-[a-z-]+)?|justify-content|align-items|align-content|gap|row-gap|column-gap|background-attachment|box-shadow|color-scheme|list-style-image|transform(-[a-z]+)?|transition(-[a-z]+)?|--[\w-]+)$/;
const WORD_PROPS = /^(position|top|right|bottom|left|z-index|flex(-[a-z]+)?|grid(-[a-z-]+)?|gap|max-width|min-width|max-height|border-radius|box-shadow|opacity|transform(-[a-z]+)?|transition(-[a-z]+)?|animation(-[a-z]+)?|object-fit|--[\w-]+)$/;
const MODERN_COLOR = /\b(?:rgba?|hsla?)\(\s*[\d.]+%?\s+[\d.]+|\b(?:oklch|oklab|lab|lch|hwb|color|color-mix)\(/i;

type Decl = { prop: string; value: string; where: "inline" | "style-block"; tag?: string };

function declsOf(nodes: CssNode[], out: Decl[], issues: CompatIssue[]) {
  for (const n of nodes) {
    if (n.type === "rule") {
      for (const [k, v] of Object.entries(n.decl)) out.push({ prop: k, value: v, where: "style-block" });
      if (/:(is|where)\(|:not\([^)]*,/i.test(n.selector)) issues.push({ profile: "gmail-web", severity: "error", code: "gmail-selector-discards-block", message: "Selector uses :is()/:where()/:not(a,b); Gmail discards the entire <style> block.", detail: n.selector.slice(0, 80) });
    } else {
      if (n.name === "media") {
        if (/\bnot\b/i.test(n.prelude) || /[<>]=?/.test(n.prelude)) issues.push({ profile: "gmail-web", severity: "error", code: "gmail-media-syntax", message: "@media uses 'not' or range syntax; Gmail discards the entire <style> block.", detail: n.prelude });
        if (n.children) declsOf(n.children, out, issues);
      } else if (n.name === "font-face") issues.push({ profile: "gmail-web", severity: "warning", code: "gmail-font-face", message: "@font-face is removed by Gmail; fallback fonts are used.", detail: n.decl?.["font-family"] });
      else if (n.name === "import") issues.push({ profile: "gmail-web", severity: "error", code: "gmail-import", message: "@import is removed by Gmail." });
    }
  }
}

export type ValidateOptions = { profiles?: ProfileId[]; maxWidth?: number };
export type ValidationReport = { issues: CompatIssue[]; bytes: number; styleChars: number; remoteImages: string[]; profiles: ProfileId[] };

/** Static compatibility analysis. It does NOT render anything: results are rule-based findings, not proof of how a client displays the message. */
export function validateEmail(html: string, opts: ValidateOptions = {}): ValidationReport {
  const profiles = opts.profiles ?? ALL_PROFILES; const doc = FidelityDocument.parse(html).doc; const issues: CompatIssue[] = [];
  const add = (i: CompatIssue) => { if (i.profile === "all" || profiles.includes(i.profile)) issues.push(i); };
  const decls: Decl[] = []; const tmp: CompatIssue[] = [];
  let styleChars = 0;
  doc.querySelectorAll("style").forEach((s) => {
    const t = s.textContent ?? ""; styleChars += t.length; declsOf(parseCss(t), decls, tmp);
    if (s.closest("body")) add({ profile: "gmail-web", severity: "error", code: "gmail-style-in-body", message: "<style> inside <body> is removed by Gmail; only <head> styles are kept." });
  });
  tmp.forEach(add);
  if (styleChars > 16384) add({ profile: "gmail-web", severity: "error", code: "gmail-style-limit", message: `Combined <style> size is ${styleChars} characters; Gmail's documented limit is 16,384 (later blocks are dropped).` });
  doc.querySelectorAll("[style]").forEach((el) => { for (const [k, v] of Object.entries(parseStyle(el.getAttribute("style")))) decls.push({ prop: k, value: v, where: "inline", tag: el.tagName.toLowerCase() }); });
  const seen = new Set<string>();
  for (const d of decls) {
    const key = d.prop + "|" + d.where; const val = d.value.replace(/\s*!important\s*$/i, "");
    const once = (code: string, p: ProfileId, sev: Severity, msg: string) => { const k = code + p + key; if (!seen.has(k)) { seen.add(k); add({ profile: p, severity: sev, code, message: msg, detail: `${d.prop}: ${val}` }); } };
    if (GMAIL_PROPS.test(d.prop)) once("gmail-unsupported-property", "gmail-web", "warning", `Gmail removes '${d.prop}'.`);
    if (d.prop === "display" && /^(flex|grid|inline-flex|inline-grid)$/.test(val)) once("gmail-unsupported-display", "gmail-web", "warning", `Gmail does not support display:${val}.`);
    if (MODERN_COLOR.test(val)) once("gmail-modern-color", "gmail-web", d.where === "style-block" ? "error" : "warning", "Space-separated/modern color functions are unsupported in Gmail (in a <style> block they discard the whole block).");
    if (WORD_PROPS.test(d.prop)) once("outlook-unsupported-property", "outlook-classic", "warning", `Outlook (Word engine) is documented to ignore '${d.prop}'.`);
    if ((d.prop === "background-image" || (d.prop === "background" && /url\(/i.test(val))) && d.tag && !/^(table|td|th|body)$/.test(d.tag)) once("outlook-background-image", "outlook-classic", "warning", "CSS background images on this element need a VML fallback in Outlook.");
    if (d.prop === "display" && /^(flex|grid)$/.test(val)) once("outlook-unsupported-display", "outlook-classic", "warning", `Outlook (Word engine) does not support display:${val}.`);
  }
  if (tmp.length === 0 && doc.querySelector("style") && !doc.querySelector("[style]")) add({ profile: "gmail-mobile-non-google", severity: "warning", code: "gmail-nongoogle-style-removed", message: "In the Gmail app with non-Google accounts, <style> and @media are removed; styles must be inline." });
  else if (doc.querySelector("style")) add({ profile: "gmail-mobile-non-google", severity: "info", code: "gmail-nongoogle-style-removed", message: "In the Gmail app with non-Google accounts, <style> and @media are removed; only inline styles survive (responsive rules will not apply)." });
  if (doc.querySelector("style") && /@media/i.test(Array.from(doc.querySelectorAll("style")).map((s) => s.textContent).join(""))) add({ profile: "outlook-classic", severity: "info", code: "outlook-media-queries", message: "Outlook (Word engine) ignores @media queries; the desktop layout is shown." });
  // universal checks
  const remote: string[] = [];
  doc.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (/^https?:/i.test(src)) remote.push(src);
    if (!src || (!/^(https?:|cid:|data:)/i.test(src))) add({ profile: "all", severity: "error", code: "relative-image-url", message: "Image URL is not absolute; it will not load in a mail client.", detail: src.slice(0, 80) });
    if (!img.hasAttribute("alt")) add({ profile: "all", severity: "warning", code: "image-missing-alt", message: "Image has no alt attribute (images are blocked by default in many clients).", detail: src.slice(0, 80) });
    if (!img.getAttribute("width") && !/width\s*:/.test(img.getAttribute("style") ?? "")) add({ profile: "outlook-classic", severity: "warning", code: "image-missing-width", message: "Image has no explicit width; Outlook may render it at natural size.", detail: src.slice(0, 60) });
    if (/^data:/i.test(src)) add({ profile: "gmail-web", severity: "warning", code: "data-uri-image", message: "data: images are not displayed by Gmail and several other clients; use hosted or cid: images." });
  });
  doc.querySelectorAll("a[href]").forEach((a) => { const h = a.getAttribute("href")!; if (/^(?!https?:|mailto:|tel:|#)/i.test(h)) add({ profile: "all", severity: "error", code: "relative-link", message: "Link is not absolute; it will not resolve in a mail client.", detail: h.slice(0, 80) }); });
  const w = opts.maxWidth ?? 700;
  doc.querySelectorAll("table[width]").forEach((t) => { const n = parseInt(t.getAttribute("width")!, 10); if (!t.getAttribute("width")!.includes("%") && n > w) add({ profile: "all", severity: "warning", code: "layout-too-wide", message: `Fixed table width ${n}px exceeds ${w}px; it may overflow preview panes and mobile.` }); });
  if (doc.querySelector("table:not([role])") && !doc.querySelector("table[role=presentation]")) add({ profile: "all", severity: "info", code: "layout-table-role", message: "Layout tables should carry role=\"presentation\" for screen readers." });
  if (!doc.querySelector("meta[charset], meta[http-equiv=content-type i]")) add({ profile: "all", severity: "info", code: "missing-charset", message: "No charset declaration; non-ASCII characters may be misread." });
  if (remote.length) add({ profile: "all", severity: "info", code: "remote-images", message: `${remote.length} remote image(s): many clients block them until the recipient allows images.` });
  doc.querySelectorAll("img").forEach((img) => { const wd = img.getAttribute("width"), ht = img.getAttribute("height"); if (wd === "1" && ht === "1") add({ profile: "all", severity: "info", code: "tracking-pixel", message: "1x1 image looks like a tracking pixel.", detail: (img.getAttribute("src") ?? "").slice(0, 80) }); });
  return { issues, bytes: new TextEncoder().encode(html).length, styleChars, remoteImages: [...new Set(remote)], profiles };
}
