/** Convert CSS length to pixels (96dpi). Returns null for unsupported/relative units. */
export function toPx(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = v.trim().match(/^(-?[\d.]+)(px|pt|pc|in|cm|mm)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  switch ((m[2] ?? "px").toLowerCase()) {
    case "px": return n; case "pt": return (n * 4) / 3; case "pc": return n * 16; case "in": return n * 96;
    case "cm": return (n * 96) / 2.54; case "mm": return (n * 96) / 25.4;
  }
  return null;
}
