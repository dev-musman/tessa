/**
 * Excel number-format rendering for legacy .xls import: shows numbers "as the spreadsheet displayed them".
 * Covers General, 0/#/? patterns with grouping, decimals, percent, scientific, literals, currency, multi-section formats and the
 * common date/time tokens. Anything else (fractions, conditions, elapsed-time brackets with exotic units, locale-specific calendars)
 * returns null so the caller can fall back to the raw number and say so in the report.
 */

/** Built-in format ids (BIFF8) that are not stored in FORMAT records. */
export const BUILTIN_FORMATS: Record<number, string> = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  14: "m/d/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "m/d/yyyy h:mm",
  37: "#,##0 ;(#,##0)", 38: "#,##0 ;[Red](#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Strip quoted text / escapes / bracket groups so token tests only see real format characters. */
const bare = (f: string) => f.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, "");
export function isDateFormat(fmt: string): boolean {
  if (!fmt || /^general$/i.test(fmt)) return false;
  const first = splitSections(fmt)[0];
  const elapsed = /\[(h+|m+|s+)\]/i.test(first);
  return elapsed || /[ymdhs]/i.test(bare(first).replace(/e[+-]/gi, "").replace(/AM\/PM|A\/P/gi, "h"));
}

export function splitSections(fmt: string): string[] {
  const out: string[] = []; let cur = "", q = false, br = false;
  for (let i = 0; i < fmt.length; i++) {
    const c = fmt[i];
    if (c === "\\" ) { cur += c + (fmt[i + 1] ?? ""); i++; continue; }
    if (c === '"') q = !q; else if (!q && c === "[") br = true; else if (!q && c === "]") br = false;
    if (c === ";" && !q && !br) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}

export function general(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e11 || a < 1e-9) { const s = v.toExponential(5).replace(/\.?0+e/, "e"); return s.replace(/e([+-])(\d)$/, "E$10$2").replace(/e([+-])/, "E$1"); }
  return String(parseFloat(v.toPrecision(11)));
}

/** Excel serial -> {y,m,d,h,mi,s,ms,dow}. Honours the 1900 leap-year bug and the 1904 system. */
export function serialToParts(serial: number, date1904: boolean) {
  let days = Math.floor(serial); const frac = serial - days;
  let ms = Math.round(frac * 86400000); if (ms >= 86400000) { ms -= 86400000; days += 1; }
  let epoch: number;
  if (date1904) epoch = Date.UTC(1904, 0, 1);
  else epoch = days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const d = new Date(epoch + days * 86400000);
  const h = Math.floor(ms / 3600000), mi = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h, mi, s, ms: ms % 1000, dow: d.getUTCDay(), totalHours: Math.floor(serial * 24), totalMin: Math.floor(serial * 1440), totalSec: Math.floor(serial * 86400) };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function formatDate(serial: number, section: string, date1904: boolean): string | null {
  if (serial < 0 || serial > 2958465) return null;
  const p = serialToParts(serial, date1904);
  const ampm = /AM\/PM|A\/P/i.test(bare(section) + (section.match(/AM\/PM|A\/P/i)?.[0] ?? ""));
  let out = "", i = 0; const s = section; let prevHour = false;
  const toks: { t: string; v: string }[] = [];
  while (i < s.length) {
    const c = s[i], rest = s.slice(i);
    let m: RegExpMatchArray | null;
    if (c === '"') { const e = s.indexOf('"', i + 1); const lit = e < 0 ? s.slice(i + 1) : s.slice(i + 1, e); toks.push({ t: "lit", v: lit }); i = e < 0 ? s.length : e + 1; continue; }
    if (c === "\\") { toks.push({ t: "lit", v: s[i + 1] ?? "" }); i += 2; continue; }
    if (c === "_") { toks.push({ t: "lit", v: " " }); i += 2; continue; }
    if (c === "*") { i += 2; continue; }
    if ((m = rest.match(/^\[(h+|m+|s+)\]/i))) { toks.push({ t: "el" + m[1][0].toLowerCase(), v: m[1] }); i += m[0].length; continue; }
    if (c === "[") { const e = s.indexOf("]", i); const inner = s.slice(i + 1, e < 0 ? s.length : e); const cur = inner.match(/^\$([^-\]]*)/); if (cur && cur[1]) toks.push({ t: "lit", v: cur[1] }); i = e < 0 ? s.length : e + 1; continue; }
    if ((m = rest.match(/^(AM\/PM|A\/P)/i))) { toks.push({ t: "ampm", v: m[1] }); i += m[1].length; continue; }
    if ((m = rest.match(/^(y+|m+|d+|h+|s+)/i))) { toks.push({ t: m[1][0].toLowerCase(), v: m[1] }); i += m[1].length; continue; }
    if ((m = rest.match(/^\.0+/)) && toks.some((t) => t.t === "s")) { toks.push({ t: "frac", v: m[0] }); i += m[0].length; continue; }
    if (/[General]/.test(c) && /^General/i.test(rest)) return null;
    toks.push({ t: "lit", v: c }); i++;
  }
  // 'm'/'mm' are minutes when next to hours or seconds
  toks.forEach((t, k) => {
    if (t.t !== "m") return;
    const prev = [...toks.slice(0, k)].reverse().find((x) => x.t !== "lit"), next = toks.slice(k + 1).find((x) => x.t !== "lit");
    if (prev && (prev.t === "h" || prev.t === "elh") || next && (next.t === "s" || next.t === "els")) t.t = "min";
  });
  for (const t of toks) {
    switch (t.t) {
      case "lit": out += t.v; break;
      case "y": out += t.v.length <= 2 ? pad(p.y % 100) : pad(p.y, 4); break;
      case "m": out += t.v.length === 1 ? p.m : t.v.length === 2 ? pad(p.m) : t.v.length === 3 ? MONTHS[p.m - 1].slice(0, 3) : t.v.length === 5 ? MONTHS[p.m - 1][0] : MONTHS[p.m - 1]; break;
      case "d": out += t.v.length === 1 ? p.d : t.v.length === 2 ? pad(p.d) : t.v.length === 3 ? DAYS[p.dow].slice(0, 3) : DAYS[p.dow]; break;
      case "h": { const h = ampm ? (p.h % 12 === 0 ? 12 : p.h % 12) : p.h; out += t.v.length === 1 ? h : pad(h); prevHour = true; break; }
      case "min": out += t.v.length === 1 ? p.mi : pad(p.mi); break;
      case "s": out += t.v.length === 1 ? p.s : pad(p.s); break;
      case "elh": out += pad(p.totalHours, t.v.length); break;
      case "elm": out += pad(p.totalMin, t.v.length); break;
      case "els": out += pad(p.totalSec, t.v.length); break;
      case "ampm": out += /^A\/P$/i.test(t.v) ? (p.h < 12 ? "A" : "P") : p.h < 12 ? "AM" : "PM"; break;
      case "frac": out += (p.ms / 1000).toFixed(t.v.length - 1).slice(1); break;
    }
  }
  void prevHour; return out;
}

function literal(s: string): { text: string; pct: number } {
  let out = "", pct = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { const e = s.indexOf('"', i + 1); out += e < 0 ? s.slice(i + 1) : s.slice(i + 1, e); i = e < 0 ? s.length : e; }
    else if (c === "\\") { out += s[i + 1] ?? ""; i++; }
    else if (c === "_") { out += " "; i++; }
    else if (c === "*") { i++; }
    else if (c === "[") { const e = s.indexOf("]", i); const inner = s.slice(i + 1, e < 0 ? s.length : e); const cur = inner.match(/^\$([^-\]]*)/); if (cur && cur[1]) out += cur[1]; i = e < 0 ? s.length : e; }
    else if (c === "%") { out += "%"; pct++; }
    else out += c;
  }
  return { text: out, pct };
}

function formatNumeric(v: number, section: string, negativeAuto: boolean): string | null {
  // find the placeholder run (digits, '.', ',' and 'E+/-' scientific marker) outside quotes
  let q = false, first = -1, last = -1;
  for (let i = 0; i < section.length; i++) {
    const c = section[i];
    if (c === '"') q = !q; else if (!q && c === "\\") { i++; continue; } else if (!q && c === "[") { const e = section.indexOf("]", i); i = e < 0 ? section.length : e; continue; } else if (!q && c === "_") { i++; continue; }
    else if (!q && /[0#?]/.test(c)) { if (first < 0) first = i; last = i; }
  }
  if (first < 0) { // no placeholders: a constant (e.g. "Yes") or just text
    if (/[/]/.test(bare(section)) && /\?/.test(section)) return null;
    return literal(section).text;
  }
  // include '.', ',' and scientific part that touch the run
  let end = last + 1; const sci = section.slice(end).match(/^E[+-]0+/i); if (sci) end += sci[0].length;
  const core = section.slice(first, end);
  if (/[?]\s*\/\s*[?\d]/.test(section.slice(first)) && !/E/i.test(core)) return null; // fractions
  const pre = literal(section.slice(0, first)), post = literal(section.slice(end));
  const pct = pre.pct + post.pct;
  const num = Math.abs(v) * Math.pow(100, pct);
  let body: string;
  const sciM = core.match(/^([#0?,.]*)E([+-])(0+)$/i);
  if (sciM) {
    const mant = sciM[1], decs = (mant.split(".")[1] ?? "").replace(/[^0#?]/g, "").length, expDigits = sciM[3].length;
    const intDigits = Math.max(1, (mant.split(".")[0] ?? "").replace(/[^0#?]/g, "").length);
    let exp = num === 0 ? 0 : Math.floor(Math.log10(num)); if (intDigits > 1) exp = Math.floor(exp / intDigits) * intDigits;
    const m = num / Math.pow(10, exp); let ms = m.toFixed(decs); if (parseFloat(ms) >= Math.pow(10, intDigits)) { exp += intDigits; ms = (num / Math.pow(10, exp)).toFixed(decs); }
    body = ms + "E" + (exp < 0 ? "-" : sciM[2] === "+" ? "+" : "") + pad(Math.abs(exp), expDigits);
  } else {
    const [ipat, dpat = ""] = core.split(".");
    const grouping = /,/.test(ipat); const minInt = (ipat.match(/0/g) ?? []).length;
    const nDec = dpat.replace(/[^0#?]/g, "").length, minDec = (dpat.match(/0/g) ?? []).length;
    const s = num.toFixed(Math.min(nDec, 20));
    let [ip, dp = ""] = s.split("."); while (dp.length > minDec && dp.endsWith("0")) dp = dp.slice(0, -1);
    if (minInt === 0 && ip === "0") ip = ""; // "#.00" shows .50, not 0.50
    if (ip.length < minInt) ip = ip.padStart(minInt, "0");
    if (grouping) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    body = ip + (dp ? "." + dp : "");
  }
  const neg = negativeAuto && v < 0 && Math.round(num * 1e9) !== 0;
  return (neg ? "-" : "") + pre.text + body + post.text;
}

/** Render a cell number with an Excel format string. Returns null when the format is not supported (caller shows the raw number). */
export function formatWithExcel(v: number, fmt: string, date1904 = false): string | null {
  if (!fmt || /^general$/i.test(fmt)) return general(v);
  const sections = splitSections(fmt);
  let idx = 0, useAbs = false;
  if (v < 0 && sections.length >= 2) { idx = 1; useAbs = true; } else if (v === 0 && sections.length >= 3) idx = 2;
  const sec = sections[idx] ?? sections[0];
  if (/\[[<>=]/.test(sec)) return null; // conditional sections
  if (/^\s*@\s*$/.test(bare(sec))) return null; // text format: caller keeps the text
  const x = useAbs ? Math.abs(v) : v;
  if (isDateFormat(sec)) return formatDate(x, sec, date1904);
  if (/^general$/i.test(sec.replace(/\[[^\]]*\]/g, "").trim())) return general(x);
  return formatNumeric(x, sec, true);
}
