/** Spreadsheet cell helpers shared by XLSX and CSV: what a displayed text means as a value, and how Excel theme colours resolve. */
import { formatWithExcel } from "./legacy/numfmt";

/** Infer a number format from the text a spreadsheet displayed, so exported numbers keep looking the same. */
export function inferNumFmt(text: string, raw: number): string | null {
  const t = text.trim();
  const dec = (s: string) => (s.includes(".") ? s.split(".")[1].replace(/\D.*$/, "").length : 0);
  const zeros = (n: number) => (n ? "." + "0".repeat(n) : "");
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(-?)([$€£¥])\s?[\d,]+(\.\d+)?$/))) return `"${m[2]}"#,##0${zeros(dec(t))}`;
  if (/%$/.test(t)) return `0${zeros(dec(t))}%`;
  if (/^-?[\d]{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return `#,##0${zeros(dec(t))}`;
  if (/^-?\d+\.\d+$/.test(t) && String(raw) !== t) return `0${zeros(dec(t))}`;
  return null;
}

export type CellValue = { value: string | number | Date | null; numFmt: string | null; /** The text no longer matches the stored raw value: a person changed it. */ edited: boolean };

const clean = (n: number) => parseFloat(n.toPrecision(15));
/**
 * The value Excel would store if this text were typed into a cell. Identifiers are deliberately left as text:
 * leading zeros ("007"), more than 15 digits (card numbers) and "+92…" phone numbers would all be damaged as numbers.
 */
export function typedValue(text: string): Omit<CellValue, "edited"> {
  const t = text.trim();
  if (!t) return { value: null, numFmt: null };
  const m = t.match(/^(-?)([$€£¥]?)\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)$/);
  if (m && !(m[2] && m[5])) {
    const int = m[3].replace(/,/g, ""), digits = int + (m[4] ?? "").slice(1);
    if (!/^0\d/.test(int) && digits.replace(/^0+/, "").length <= 15) {
      const n = Number(m[1] + int + (m[4] ?? "")); const value = m[5] ? clean(n / 100) : n;
      return { value, numFmt: inferNumFmt(t, value) };
    }
  }
  const d = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (d) { const v = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])); if (+d[1] >= 1901 && v.toISOString().slice(0, 10) === t) return { value: v, numFmt: "yyyy-mm-dd" }; }
  return { value: text, numFmt: null };
}

/** Formats tried, in order, to explain how a raw number came to be displayed as some text (dates and accounting styles). */
const DISPLAY_FORMATS = [
  "yyyy-mm-dd", "m/d/yyyy", "mm/dd/yyyy", "dd/mm/yyyy", "d/m/yyyy", "m/d/yy", "mm-dd-yy", "dd.mm.yyyy", "dd-mm-yyyy", "d-mmm-yy", "dd-mmm-yy", "d-mmm-yyyy", "dd-mmm-yyyy", "d mmm yyyy", "d mmmm yyyy", "mmm d, yyyy", "mmmm d, yyyy", "d-mmm", "mmm-yy", "mmm yyyy", "mmmm yyyy",
  "h:mm", "hh:mm", "h:mm:ss", "h:mm AM/PM", "h:mm:ss AM/PM", "m/d/yyyy h:mm", "m/d/yy h:mm", "yyyy-mm-dd hh:mm", "yyyy-mm-dd h:mm", "yyyy-mm-dd hh:mm:ss", "dd/mm/yyyy hh:mm", "[h]:mm:ss", "[h]:mm",
  "#,##0;(#,##0)", "#,##0.00;(#,##0.00)", '"$"#,##0;("$"#,##0)', '"$"#,##0.00;("$"#,##0.00)', "0.00E+00",
];

/** Could `text` be a (rounded, formatted) rendering of `raw`? Accepts either decimal separator. */
function shows(text: string, raw: number): boolean {
  const runs = text.match(/\d[\d.,\u00a0\u202f' ]*(?:e[+-]?\d+)?/gi); if (!runs || runs.length !== 1) return false;
  const run = runs[0].replace(/[\s\u00a0\u202f']/g, "").replace(/[.,]$/, "");
  const negative = /^[^\d]*[-\u2212(]/.test(text); if (raw < 0 !== negative && Math.abs(raw) > 0.5) return false;
  const pct = /%/.test(text) ? 100 : 1;
  for (const s of [run.replace(/,/g, ""), run.replace(/\./g, "").replace(",", ".")]) {
    const v = Number(s); if (!Number.isFinite(v)) continue;
    const e = s.match(/e([+-]?\d+)$/i); const dp = (s.replace(/e.*$/i, "").split(".")[1] ?? "").length - (e ? Number(e[1]) : 0);
    if (Math.abs(v - Math.abs(raw) * pct) <= 0.5 * Math.pow(10, -dp) + Math.abs(raw) * pct * 1e-9) return true;
  }
  return false;
}

/** Decide what to write for a cell: the precise stored value while the text still shows it, otherwise what the person typed. */
export function resolveCell(text: string, stored: string | null | undefined): CellValue {
  if (stored == null || stored === "") return { ...typedValue(text), edited: false };
  const raw = Number(stored);
  if (!Number.isFinite(raw)) return stored === text ? { value: text, numFmt: null, edited: false } : { ...typedValue(text), edited: true };
  const t = text.trim();
  if (t === String(raw)) return { value: raw, numFmt: null, edited: false };
  for (const f of DISPLAY_FORMATS) if ((raw < 0 || !f.includes(";")) && formatWithExcel(raw, f) === t) return { value: raw, numFmt: f, edited: false };
  if (shows(t, raw)) return { value: raw, numFmt: inferNumFmt(t, raw), edited: false };
  return { ...typedValue(text), edited: true };
}

// ---- theme colours ----------------------------------------------------------------------------------------------

const OFFICE = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47", "0563C1", "954F72"];
/** Theme palette in the order cell styles index it (light 1, dark 1, light 2, dark 2, accents 1–6, link, visited link). */
export function themePalette(xml: string | undefined): string[] {
  if (!xml) return OFFICE;
  return ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"].map((k, i) => {
    const body = xml.match(new RegExp(`<a:${k}>([\\s\\S]*?)</a:${k}>`))?.[1] ?? "";
    return (body.match(/(?:lastClr|srgbClr val)="([0-9a-f]{6})"/i)?.[1] ?? OFFICE[i]).toUpperCase();
  });
}

/** Excel's tint: moves HSL luminance towards white (positive) or black (negative). */
function tinted(hex: string, tint: number): string {
  if (!tint) return hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min; let l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = l - c / 2;
  const rgb = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return rgb.map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** "RRGGBB" for an ExcelJS colour, or null when it cannot be resolved (legacy indexed colours). */
export function resolveColor(c: { argb?: string; theme?: number; tint?: number } | undefined, palette: string[]): string | null {
  if (!c) return null;
  if (c.argb && /^[0-9a-f]{6,8}$/i.test(c.argb)) return c.argb.slice(-6).toUpperCase();
  if (c.theme != null && palette[c.theme]) return tinted(palette[c.theme], c.tint ?? 0);
  return null;
}
