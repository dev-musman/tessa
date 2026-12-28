import { FidelityDocument, htmlText } from "@dev-usma-07/html-fidelity";
/** Plain-text alternative: visible text, links rendered as "text (url)", images as alt text. */
export function toPlainTextAlternative(html: string): string {
  const doc = FidelityDocument.parse(html).doc;
  doc.querySelectorAll("a[href]").forEach((a) => { const h = a.getAttribute("href")!; const t = (a.textContent ?? "").trim(); if (/^(https?:|mailto:|tel:)/i.test(h) && t && t !== h && t !== h.replace(/^mailto:/, "")) a.appendChild(doc.createTextNode(` (${h})`)); });
  doc.querySelectorAll("img").forEach((i) => { const alt = i.getAttribute("alt"); if (alt) i.replaceWith(doc.createTextNode(`[${alt}]`)); else i.remove(); });
  doc.querySelectorAll("hr").forEach((h) => h.replaceWith(doc.createTextNode("\n----\n")));
  doc.querySelectorAll("[style*='display:none' i], [style*='display: none' i]").forEach((e) => e.remove());
  return htmlText(doc.body);
}
