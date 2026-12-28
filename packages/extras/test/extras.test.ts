import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
import { extras, findReplace, wordLimit, formatPainter, tasks, codeHighlight, math, embeds, highlightRanges, renderMath, checkEmbedUrl, resolveLanguage } from "../src";

const eds: Tessa[] = [];
function mk(html: string, plugins: any[]) { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html, plugins }); eds.push(e); return e; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });
const at = (e: Tessa, text: string) => { let p = -1; e.doc.descendants((n, pos) => { if (n.isText && p < 0 && n.text!.includes(text)) p = pos + n.text!.indexOf(text); }); return p; };

describe("find & replace", () => {
  it("finds across blocks and marks, navigates, wraps, case/whole-word options", () => {
    const f = findReplace(); const e = mk("<p>Cat cat <strong>CAT</strong> concat</p><p>the cat sat</p>", [f]);
    expect(f.find("cat").count).toBe(5); expect(f.find("cat", { caseSensitive: true }).count).toBe(3); expect(f.find("cat", { wholeWord: true }).count).toBe(4);
    f.find("cat"); expect(e.getSelectedText().toLowerCase()).toBe("cat"); const first = e.getSelection().from; for (let i = 0; i < 5; i++) f.next(); expect(e.getSelection().from).toBe(first); // wraps
    const cur = f.state().current; f.prev(); expect(f.state().current).toBe((cur + 4) % 5);
    expect(e.view.dom.querySelectorAll(".ue-find").length).toBe(5); expect(e.view.dom.querySelectorAll(".ue-find-current").length).toBe(1);
    f.clear(); expect(e.view.dom.querySelectorAll(".ue-find").length).toBe(0);
  });
  it("replace and replace-all keep surrounding formatting and are single undo steps", () => {
    const f = findReplace(); const e = mk("<p>a <strong>old</strong> b old c</p>", [f]); const before = e.getHTML();
    f.find("old"); expect(f.replace("new")).toBe(true); expect(e.getText()).toBe("a new b old c"); expect(e.getHTML()).toContain("<strong>new</strong>");
    expect(f.replaceAll("X")).toBe(1); expect(e.getText()).toBe("a new b X c");
    f.find("a"); f.replaceAll("Z"); e.undo(); expect(e.getText()).toBe("a new b X c"); e.undo(); e.undo(); expect(e.getHTML()).toBe(before);
  });
  it("respects read-only, ignores empty/huge queries, updates matches as the document changes", () => {
    const f = findReplace(); const e = mk("<p>one two one</p>", [f]);
    expect(f.find("").count).toBe(0); expect(f.find("x".repeat(600)).count).toBe(0);
    f.find("one"); e.setSelection({ from: 1 }); e.insertText("one "); expect(f.state().count).toBe(3);
    e.setReadOnly(true); expect(f.replace("z")).toBe(false); expect(f.replaceAll("z")).toBe(0);
  });
  it("special characters in the query are literal (no regex)", () => { const f = findReplace(); mk("<p>a.b a*b (x)</p>", [f]); expect(f.find(".").count).toBe(1); expect(f.find("*").count).toBe(1); expect(f.find("(x)").count).toBe(1); });
});

describe("word/char limit", () => {
  it("refuses typing and paste beyond the limit but allows shrinking", () => {
    let hits = 0; const e = mk("<p>one two three</p>", [wordLimit({ maxWords: 4, onLimit: () => hits++ })]);
    e.setSelection({ from: e.doc.content.size - 1 }); e.insertText(" four"); expect(e.getText()).toBe("one two three four");
    e.insertText(" five"); expect(e.getText()).toBe("one two three four"); expect(hits).toBe(1);
    e.insertHTML("<p>six seven eight</p>"); expect(e.getText()).not.toContain("six"); e.setSelection({ from: 1, to: 4 }); e.insertText(""); expect(e.getWordCount()).toBe(3);
  });
  it("character limit and counts", () => { const p = wordLimit({ maxChars: 5 }); const e = mk("<p>abcd</p>", [p]); e.setSelection({ from: 5 }); e.insertText("ef"); expect(e.getText()).toBe("abcd"); e.insertText("e"); expect(p.counts()).toEqual({ words: 1, chars: 5 }); });
});

describe("format painter", () => {
  it("copies character formatting and applies it to the next selection, once", () => {
    const p = formatPainter(); const e = mk('<p><strong><em>fancy</em></strong> plain target</p>', [p]);
    e.setSelection({ from: at(e, "fancy") + 1 }); e.executeCommand("formatPainter"); expect(p.armed).toBe(true);
    const t = at(e, " plain target") + 1; e.setSelection({ from: t, to: t + 5 });
    return Promise.resolve().then(() => { expect(p.armed).toBe(false); expect(e.getHTML()).toMatch(/<strong><em>plain<\/em><\/strong>/); e.setSelection({ from: t + 6, to: t + 12 }); expect(e.getHTML()).toContain(" target"); expect(e.getHTML()).not.toMatch(/<strong><em>\s*target/); });
  });
  it("does not copy links; cancel disarms", () => {
    const p = formatPainter(); const e = mk('<p><a href="https://a.example/">link</a> text</p>', [p]);
    e.setSelection({ from: at(e, "link") + 1 }); e.executeCommand("formatPainter"); const t = at(e, " text") + 1; e.setSelection({ from: t, to: t + 4 });
    return Promise.resolve().then(() => { expect(e.getHTML()).not.toMatch(/<a [^>]*>\s*text/); p.arm(); p.cancel(); expect(p.armed).toBe(false); });
  });
});

describe("checklists", () => {
  it("turns paragraphs/items into tasks, toggles, round-trips through HTML, toggles off", () => {
    const e = mk("<p>alpha</p><p>beta</p>", [tasks()]);
    e.setSelection({ from: 1, to: e.doc.content.size - 1 }); e.executeCommand("taskList");
    let h = e.getHTML(); expect((h.match(/data-ue-task="todo"/g) ?? []).length).toBe(2); expect(h).toMatch(/list-style:\s*none/);
    e.setSelection({ from: 3 }); e.executeCommand("toggleTask"); h = e.getHTML(); expect(h).toContain('data-ue-task="done"'); expect((h.match(/data-ue-task="todo"/g) ?? []).length).toBe(1);
    const e2 = mk(h, [tasks()]); expect(e2.getHTML()).toBe(h);
    const box = e.view.dom.querySelector("input[type=checkbox]") as HTMLInputElement; expect(box.checked).toBe(true);
    box.checked = false; box.dispatchEvent(new Event("change")); expect(e.getHTML()).not.toContain("done");
    e.setSelection({ from: 1, to: e.doc.content.size - 1 }); e.executeCommand("taskList"); expect(e.getHTML()).not.toContain("data-ue-task");
  });
  it("converts an existing bullet list and does nothing to read-only checkboxes", () => {
    const e = mk("<ul><li><p>x</p></li><li><p>y</p></li></ul>", [tasks()]); e.setSelection({ from: 3 }); e.executeCommand("taskList"); expect(e.getHTML()).toContain("data-ue-task=\"todo\"");
    e.setReadOnly(true); const box = e.view.dom.querySelector("input[type=checkbox]") as HTMLInputElement; box.checked = true; box.dispatchEvent(new Event("change")); expect(e.getHTML()).not.toContain("done");
  });
});

describe("code highlighting", () => {
  it("tokenises known languages and ignores unknown ones", () => {
    expect(resolveLanguage("JS")).toBe("javascript"); expect(resolveLanguage("klingon")).toBeNull();
    const r = highlightRanges("const a = 'x'; // hi", "js"); expect(r.some((x) => /keyword/.test(x.cls))).toBe(true); expect(r.some((x) => /string/.test(x.cls))).toBe(true); expect(r.some((x) => /comment/.test(x.cls))).toBe(true);
    expect(highlightRanges("x", "klingon")).toEqual([]);
  });
  it("highlights in the view only; the export keeps plain code + data-language; codeLanguage command validates", () => {
    const e = mk("<pre>let a = 1</pre>", [codeHighlight()]); e.setSelection({ from: 3 });
    expect(e.executeCommand("codeLanguage", "klingon")).toBe(false); expect(e.executeCommand("codeLanguage", "ts")).toBe(true);
    expect(e.view.dom.querySelector(".hljs-keyword")?.textContent).toBe("let"); expect(e.getHTML()).toContain('data-language="typescript"'); expect(e.getHTML()).not.toContain("hljs");
    e.executeCommand("codeLanguage", null); expect(e.view.dom.querySelector(".hljs-keyword")).toBeNull();
    expect(mk(e.getHTML(), [codeHighlight()]).getHTML()).toBe(e.getHTML());
  });
});

describe("math", () => {
  it("renders valid LaTeX to MathML, rejects invalid/oversize, never trusts \\href", () => {
    expect(renderMath("\\frac{a}{b}").html).toContain("<math"); expect(renderMath("\\frac{").error).toBeTruthy(); expect(renderMath("x".repeat(2001)).error).toMatch(/longer/);
    expect(renderMath("\\href{javascript:alert(1)}{x}").html).not.toMatch(/href=|<a /);
  });
  it("insert/edit commands, node view, portable export and reload", () => {
    const e = mk("<p>E = </p>", [math()]); e.setSelection({ from: 5 });
    expect(e.executeCommand("insertMath", { latex: "\\frac{" })).toBe(false); expect(e.executeCommand("insertMath", { latex: "mc^2" })).toBe(true);
    expect(e.view.dom.querySelector("math")).toBeTruthy(); const h = e.getHTML(); expect(h).toContain('data-ue-math="mc^2"'); expect(h).toContain("\\(mc^2\\)");
    expect(mk(h, [math()]).getHTML()).toBe(h);
  });
});

describe("embeds", () => {
  it("accepts https only, honours host allow-list, blocks credentials", () => {
    expect(checkEmbedUrl("https://cdn.example.com/v.mp4").ok).toBe(true); expect(checkEmbedUrl("http://x/v.mp4").ok).toBe(false); expect(checkEmbedUrl("javascript:alert(1)").ok).toBe(false); expect(checkEmbedUrl("https://u:p@x.com/v.mp4").ok).toBe(false); expect(checkEmbedUrl("nope").ok).toBe(false);
    expect(checkEmbedUrl("https://evil.com/v.mp4", { allowedHosts: ["*.example.com"] }).ok).toBe(false); expect(checkEmbedUrl("https://a.example.com/v.mp4", { allowedHosts: ["*.example.com"] }).ok).toBe(true);
  });
  it("inserts video/audio with preload=none and no autoplay; pasted remote video is neutralised to the same shape; http is dropped", () => {
    const e = mk("<p></p>", [embeds()]); expect(e.executeCommand("insertVideo", { src: "http://x/v.mp4" })).toBe(false); expect(e.executeCommand("insertVideo", { src: "https://cdn.example.com/v.mp4", title: "Demo" })).toBe(true); expect(e.executeCommand("insertAudio", { src: "https://cdn.example.com/a.mp3" })).toBe(true);
    const h = e.getHTML(); expect(h).toMatch(/<video[^>]*preload="none"/); expect(h).toMatch(/<audio[^>]*preload="none"/); expect(h).not.toMatch(/autoplay|poster/);
    const e2 = mk("<p></p>", [embeds()]); e2.insertHTML('<video src="https://x.example/v.mp4" autoplay onplay="alert(1)" poster="https://tracker.example/p.png"></video><video src="http://insecure.example/v.mp4"></video><video src="javascript:alert(1)"></video>');
    const h2 = e2.getHTML(); expect((h2.match(/<video/g) ?? []).length).toBe(1); expect(h2).not.toMatch(/autoplay|onplay|poster|tracker|insecure|javascript/);
  });
});

describe("bundle", () => { it("extras() wires every plugin and they coexist", () => { const x = extras({ limit: { maxWords: 1000 } }); const e = mk("<p>hello world</p>", x.plugins); x.find.find("world"); expect(x.find.state().count).toBe(1); expect(e.executeCommand("taskList")).toBe(true); }); });

describe("gallery", () => {
  it("turns an images-only paragraph into a gallery row and back; refuses mixed text; round-trips", async () => {
    const { gallery } = await import("../src");
    const PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const e = mk(`<p><img src="${PX}"> <img src="${PX}"> <img src="${PX}"></p><p>text <img src="${PX}"></p>`, [gallery()]); e.setSelection({ from: 2 });
    expect(e.executeCommand("toggleGallery")).toBe(true); const h = e.getHTML(); expect(h).toContain("data-ue-gallery"); expect((h.match(/<img/g) ?? []).length).toBe(4);
    expect(mk(h, [gallery()]).getHTML()).toBe(h);
    e.setSelection({ from: 2 }); expect(e.executeCommand("toggleGallery")).toBe(true); expect(e.getHTML()).not.toContain("data-ue-gallery");
    let p = -1; e.doc.descendants((n, pos) => { if (n.isText && n.text!.startsWith("text") && p < 0) p = pos + 1; }); e.setSelection({ from: p }); expect(e.executeCommand("toggleGallery")).toBe(false);
  });
});
