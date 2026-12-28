/** Tiny PDF writer for tests: standard Helvetica regular/bold/italic/bold-italic, positioned text runs, link annotations and an optional inline image. */
export type PdfRun = { text: string; font?: "R" | "B" | "I" | "BI" };
export type PdfLine = { x?: number; y: number; size?: number; runs: PdfRun[] | string };
export type PdfPage = { lines: PdfLine[]; links?: { rect: [number, number, number, number]; url: string }[]; image?: boolean };

const FONT = { R: "F1", B: "F2", I: "F3", BI: "F4" } as const;
const lit = (s: string) => "(" + s.replace(/[()\\]/g, "\\$&") + ")";

export function makePdf(pages: PdfPage[]): Uint8Array {
  const objs: string[] = []; const kids: number[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"; objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";
  objs[5] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>"; objs[6] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique >>";
  let n = 7;
  for (const pg of pages) {
    const body = pg.lines.map((l) => {
      const runs = typeof l.runs === "string" ? [{ text: l.runs }] : l.runs; const size = l.size ?? 12;
      return `BT ${l.x ?? 72} ${l.y} Td ` + runs.map((r) => `/${FONT[(r as PdfRun).font ?? "R"]} ${size} Tf ${lit(r.text)} Tj`).join(" ") + " ET";
    }).join("\n") + (pg.image ? "\nq 80 0 0 80 72 400 cm\nBI /W 1 /H 1 /CS /G /BPC 8 ID \u0080 EI\nQ" : "");
    const c = n++, p = n++; const annots: number[] = [];
    for (const lk of pg.links ?? []) { const a = n++; objs[a] = `<< /Type /Annot /Subtype /Link /Rect [${lk.rect.join(" ")}] /Border [0 0 0] /A << /S /URI /URI ${lit(lk.url)} >> >>`; annots.push(a); }
    objs[c] = `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
    objs[p] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${c} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >>${annots.length ? ` /Annots [${annots.map((a) => a + " 0 R").join(" ")}]` : ""} >>`; kids.push(p);
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n"; const offs: number[] = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length; out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff; return bytes;
}
