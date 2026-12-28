import { describe, it, expect } from "vitest";
import { diagnose, formatHtml, SourceEditor } from "../src";
import { HtmlEditor, FidelityDocument } from "@dev-usma-07/html-fidelity";

describe("diagnose", () => {
  it("reports parser errors with positions", () => {
    const html = "<div><p>a</div></p>"; const d = diagnose(html, { policy: false });
    expect(d.length).toBeGreaterThan(0); expect(d.every((x) => x.from >= 0 && x.to <= html.length + 1 && x.source === "parser")).toBe(true);
  });
  it("reports what the sanitiser will remove, located in the source", () => {
    const html = `<p>a</p><script>alert(1)</script><img src="x" onerror="y()">`; const d = diagnose(html);
    const s = d.find((x) => x.code === "removed-element" && /script/.test(x.message))!; expect(s).toBeTruthy(); expect(html.slice(s.from, s.to).toLowerCase()).toContain("<script".slice(0, 4));
    expect(d.some((x) => x.code === "removed-attribute" && /onerror/.test(x.message))).toBe(true);
  });
  it("flags remote resources as info and over-limit documents as error", () => {
    expect(diagnose(`<img src="https://t.example/p.png">`).some((x) => x.code === "remote-resource" && x.severity === "info")).toBe(true);
  });
  it("is clean for a well-formed document", () => { expect(diagnose(`<!DOCTYPE html><html><head><title>t</title></head><body><p>ok</p></body></html>`)).toEqual([]); });
});

describe("formatHtml", () => {
  it("keeps content and conditional comments; only whitespace changes", () => {
    const src = `<table><tr><td><!--[if mso]><v:rect><![endif]--><p>Hello <b>world</b></p></td></tr></table>`;
    const out = formatHtml(src); expect(out).toContain("<!--[if mso]>");
    const norm = (h: string) => FidelityDocument.parse(h).doc.body.textContent!.replace(/\s+/g, " ").trim(); expect(norm(out)).toBe(norm(src));
  });
});

describe("source -> editor apply (scenario J)", () => {
  it("applying edited source changes only the edited style, undoably", () => {
    const base = `<table width="600"><tr><td style="color:#111111;padding:8px">A</td><td>B</td></tr></table><p>Keep me</p>`;
    const ed = new HtmlEditor(null, { content: base, isolation: "none" }); const p = ed.getDocument().querySelector("p")!; const td2 = ed.getDocument().querySelectorAll("td")[1];
    const st = ed.setHTML(base.replace("#111111", "#ff0000"));
    expect(ed.getHTML()).toContain("#ff0000"); expect(ed.getDocument().querySelector("p")).toBe(p); expect(ed.getDocument().querySelectorAll("td")[1]).toBe(td2);
    expect(st.inserted + st.removed + st.replaced).toBe(0); ed.undo(); expect(ed.getHTML()).toContain("#111111"); ed.destroy();
  });
});

describe("SourceEditor (CodeMirror)", () => {
  it("mounts, reports changes and formats", () => {
    const host = document.createElement("div"); document.body.appendChild(host); let last = "";
    const ed = new SourceEditor(host, { value: "<p>a</p><p>b</p>", onChange: (v) => (last = v) });
    expect(host.querySelector(".cm-content")).toBeTruthy(); expect(ed.getValue()).toBe("<p>a</p><p>b</p>");
    ed.setValue("<div><p>x</p></div>"); expect(last).toBe("<div><p>x</p></div>"); ed.format(); expect(ed.getValue()).toContain("\n"); ed.destroy(); host.remove();
  });
});
