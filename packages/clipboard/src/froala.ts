import { detectEmbed } from "@dev-usma-07/schema";
import { parseStyle, stringifyStyle } from "@dev-usma-07/sanitization";
import { note, type Ctx } from "./canonicalize";

/**
 * Compatibility for HTML written by the Froala editor (and the app's legacy @mention markup), so existing content loads into Tessa
 * without losing meaning. Runs BEFORE class attributes are stripped, because Froala stores much of its formatting as `fr-*` classes
 * whose look came from its stylesheet:
 *  - image alignment (fr-fil/fr-fir/fr-dib) and captions (fr-img-caption)
 *  - iframe videos (fr-video) -> link cards (Tessa never keeps iframes; mail clients strip them too)
 *  - paragraph / inline style classes (fr-text-*, fr-class-*), emoticon images -> unicode, table classes
 *  - the "Powered by Froala" attribution paragraph (data-f-id="pbf") is dropped
 *  - <span class="mention" data-id> -> a real mention node
 */
const MARKERS = /(?:^|[\s"'])fr-[a-z]|data-f-id|(?:^|[\s"'])mention(?:[\s"']|$)|<iframe\b/i;
export const looksLikeFroala = (html: string) => MARKERS.test(html);

const has = (el: Element, c: string) => el.classList.contains(c);
function addStyle(el: Element, add: Record<string, string>) {
  const cur = parseStyle(el.getAttribute("style")); // what is already inline wins over a class, as it did in the browser
  const next: Record<string, string> = { ...add }; for (const [k, v] of Object.entries(cur)) next[k] = v;
  el.setAttribute("style", stringifyStyle(next));
}
const canonicalVideoUrl = (raw: string): string => {
  let u: URL; try { u = new URL(raw, "https://invalid.invalid"); } catch { return raw; }
  const h = u.hostname.replace(/^www\./, ""); const seg = u.pathname.split("/").filter(Boolean);
  if ((h === "youtube.com" || h === "youtube-nocookie.com") && seg[0] === "embed" && seg[1]) return `https://www.youtube.com/watch?v=${seg[1]}`;
  if (h === "player.vimeo.com" && seg[0] === "video" && seg[1]) return `https://vimeo.com/${seg[1]}`;
  return u.href;
};

export function translateFroala(root: Element, ctx: Ctx) {
  const doc = root.ownerDocument as Document;

  // "Powered by Froala" attribution
  root.querySelectorAll('[data-f-id="pbf"]').forEach((e) => e.remove());

  // legacy @mention spans written by this app: <span class="text-link mention" data-id="…">Name</span>
  root.querySelectorAll("span.mention[data-id]").forEach((e) => {
    const id = e.getAttribute("data-id"); const label = (e.textContent ?? "").trim().replace(/^@/, ""); if (!id || !label) return;
    e.setAttribute("data-mention-id", id); e.setAttribute("data-mention-type", "entity"); e.setAttribute("data-mention-trigger", "@"); e.removeAttribute("data-id"); e.textContent = "@" + label;
    note(ctx.notes, "mentions", "Existing @mentions kept as mentions");
  });

  // iframe videos / embeds -> link cards
  root.querySelectorAll("iframe[src]").forEach((f) => {
    const info = detectEmbed(canonicalVideoUrl(f.getAttribute("src") ?? ""));
    const wrap = f.closest("span.fr-video, span.fr-embedly, .fr-jiv") ?? f;
    if (!info) { note(ctx.unsupported, "iframe", "An embedded frame without a secure (https) address was removed"); wrap.remove(); return; }
    const card = doc.createElement("div"); card.setAttribute("data-ue-embed", info.provider); card.setAttribute("data-name", info.title);
    const a = doc.createElement("a"); a.setAttribute("href", info.url); card.appendChild(a);
    if (info.thumbnail) { const i = doc.createElement("img"); i.setAttribute("src", info.thumbnail); a.appendChild(i); }
    const parent = wrap.parentElement; wrap.replaceWith(card);
    if (parent && parent.tagName === "P" && parent.childNodes.length === 1) parent.replaceWith(card); // do not leave an empty paragraph around the card
    note(ctx.notes, "embeds", "Embedded videos converted to link cards (thumbnail + link)");
  });

  // native <video>/<audio> sit inside a paragraph in Froala; lift them out so no empty paragraph is left behind
  root.querySelectorAll("p > video, p > audio").forEach((m) => { const p = m.parentElement!; if (p.childNodes.length === 1) p.replaceWith(m); });

  // image captions: keep the image, put the caption on its own line under it
  root.querySelectorAll("span.fr-img-caption").forEach((cap) => {
    const img = cap.querySelector("img"); if (!img) return;
    const text = (cap.querySelector(".fr-inner")?.textContent ?? "").trim();
    for (const c of ["fr-fil", "fr-fir", "fr-dib", "fr-dii"]) if (has(cap, c) && !img.classList.contains("fr-fil") && !img.classList.contains("fr-fir") && !img.classList.contains("fr-dib")) img.classList.add(c);
    const w = parseStyle(cap.getAttribute("style"))["width"]; if (w && !parseStyle(img.getAttribute("style"))["width"]) addStyle(img, { width: w });
    const parts: Node[] = [img];
    if (text) { const br = doc.createElement("br"); const s = doc.createElement("span"); s.setAttribute("style", "font-size: 12px; color: #667085"); s.textContent = text; parts.push(br, s); }
    cap.replaceWith(...parts); note(ctx.notes, "image-captions", "Image captions kept as a line of text under the image");
  });

  // image alignment / look
  root.querySelectorAll("img").forEach((img) => {
    if (has(img, "fr-fil")) img.setAttribute("data-ue-align", "left");
    else if (has(img, "fr-fir")) img.setAttribute("data-ue-align", "right");
    else if (has(img, "fr-dib")) img.setAttribute("data-ue-align", "center");
    if (has(img, "fr-rounded")) addStyle(img, { "border-radius": "100%" });
    if (has(img, "fr-bordered")) addStyle(img, { border: "1px solid #cccccc" });
  });

  // paragraph styles
  root.querySelectorAll("[class*='fr-']").forEach((el) => {
    if (has(el, "fr-text-gray")) addStyle(el, { color: "#aaaaaa" });
    if (has(el, "fr-text-bordered")) addStyle(el, { "border-top": "solid 1px #222222", "border-bottom": "solid 1px #222222", padding: "10px 0" });
    if (has(el, "fr-text-spaced")) addStyle(el, { "letter-spacing": "1px" });
    if (has(el, "fr-text-uppercase")) addStyle(el, { "text-transform": "uppercase" });
    // inline styles
    if (has(el, "fr-class-highlighted")) addStyle(el, { "background-color": "#ffff00" });
    if (has(el, "fr-class-code")) addStyle(el, { "background-color": "#cccccc", "font-family": '"Courier New", Courier, monospace', padding: "2px" });
    if (has(el, "fr-class-transparency")) addStyle(el, { opacity: "0.5" });
  });

  // emoticons: the image-based ones encode the code point in the file name
  root.querySelectorAll("span.fr-emoticon, span.fr-emoji").forEach((e) => {
    const t = (e.textContent ?? "").replace(/\u00a0/g, "").trim(); if (t) { e.replaceWith(doc.createTextNode(t)); return; }
    const m = /([0-9a-f]{4,6}(?:-[0-9a-f]{4,6})*)\.(?:svg|png)/i.exec(e.getAttribute("style") ?? "");
    let ch = ""; if (m) { try { ch = String.fromCodePoint(...m[1].split("-").map((h) => parseInt(h, 16))); } catch { ch = ""; } }
    e.replaceWith(doc.createTextNode(ch));
  });

  // tables
  root.querySelectorAll("table").forEach((tb) => {
    const cells = Array.from(tb.querySelectorAll("td,th"));
    if (has(tb, "fr-dashed-borders")) cells.forEach((c) => addStyle(c, { border: "1px dashed #cccccc" }));
    if (has(tb, "fr-alternate-rows")) Array.from(tb.querySelectorAll("tr")).forEach((tr, i) => { if (i % 2 === 1) Array.from(tr.children).forEach((c) => addStyle(c, { "background-color": "#f5f5f5" })); });
  });
}
