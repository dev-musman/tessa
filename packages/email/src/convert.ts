import { HtmlEditor } from "@dev-usma-07/html-fidelity";

export type ConversionLoss = { feature: string; before: number; after: number };
export type ConversionReport = { lossy: boolean; lost: ConversionLoss[]; gained: ConversionLoss[]; summary: string };

const IGNORE = /^(tag:(html|head|body|tbody|meta|title)|attr:(data-ue|contenteditable|spellcheck))/;
/** Compare feature inventories (tags, attributes, CSS properties, <style> blocks, conditional comments) of two HTML strings. Used to tell the user what a mode switch would lose BEFORE it happens. */
export function conversionReport(beforeHtml: string, afterHtml: string): ConversionReport {
  const a = HtmlEditor.inventoryOf(beforeHtml), b = HtmlEditor.inventoryOf(afterHtml);
  const lost: ConversionLoss[] = [], gained: ConversionLoss[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (IGNORE.test(k)) continue; const x = a[k] ?? 0, y = b[k] ?? 0;
    if (y < x) lost.push({ feature: k, before: x, after: y }); else if (y > x) gained.push({ feature: k, before: x, after: y });
  }
  lost.sort((p, q) => (q.before - q.after) - (p.before - p.after));
  const important = lost.filter((l) => /^(style-block|conditional-comment|css:|tag:(table|td|tr|img)|attr:(bgcolor|width|align))/.test(l.feature));
  return { lossy: lost.length > 0, lost, gained, summary: lost.length ? `${lost.length} feature(s) would be reduced or removed${important.length ? `, including ${important.slice(0, 4).map((l) => l.feature).join(", ")}` : ""}.` : "No features would be lost." };
}
