import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
import { findReplace, checkRegex, expandReplacement } from "../src";

const eds: Tessa[] = [];
function mk(html: string) { const r = document.createElement("div"); document.body.appendChild(r); const f = findReplace(); const e = new Tessa(r, { content: html, plugins: [f] }); eds.push(e); return { e, f }; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });

describe("find & replace — formatting is never changed by a replacement", () => {
  it("replaces text inside bold, links and coloured spans and leaves every other byte of the output alone", () => {
    const src = '<p>Hello <strong>world</strong> and <a href="https://example.com/">world</a> and <span style="color:#ff0000">World</span> end</p><ul><li>a <em>world</em></li></ul>';
    const { e, f } = mk(src); const before = e.getHTML();
    expect(f.find("world").count).toBe(4); expect(f.replaceAll("earth")).toBe(4);
    // identical markup, only the words differ (the replacement keeps the case of nothing unless asked)
    expect(e.getHTML()).toBe(before.replace(/world/gi, "earth"));
    expect(e.getHTML()).toContain("<strong>earth</strong>"); expect(e.getHTML()).toContain('<a href="https://example.com/">earth</a>'); expect(e.getHTML()).toContain("<em>earth</em>");
    expect(e.getHTML()).toMatch(/color:\s*rgb\(255, 0, 0\)[^>]*>earth</);
  });
  it("a match that spans formatting takes the formatting of its first character", () => {
    const { e, f } = mk("<p>say he<strong>llo</strong> there</p>"); f.find("hello"); expect(f.state().count).toBe(1); f.replace("bye");
    expect(e.getText()).toBe("say bye there"); expect(e.getHTML()).not.toContain("<strong>"); // 'h' was plain; no bold leaks onto, or is invented for, the replacement
    const b = mk("<p>say <strong>he</strong>llo there</p>"); b.f.find("hello"); b.f.replace("bye"); expect(b.e.getHTML()).toContain("<strong>bye</strong>");
  });
  it("replacing a link's text keeps the link; deleting with an empty replacement keeps the neighbours' formatting", () => {
    const { e, f } = mk('<p><strong>keep</strong> <a href="https://a.test/">click here</a> <em>tail</em></p>'); f.find("click here"); f.replace("go"); expect(e.getHTML()).toContain('<a href="https://a.test/">go</a>');
    f.find("go"); f.replace(""); expect(e.getHTML()).toContain("<strong>keep</strong>"); expect(e.getHTML()).toContain("<em>tail</em>");
  });
  it("the whole replace-all is one undo step and undo restores the original markup exactly", () => {
    const { e, f } = mk("<p>a <strong>b</strong> a</p><p>a</p>"); const before = e.getHTML();
    f.find("a"); f.replaceAll("zzz"); expect(e.getText()).toContain("zzz"); e.undo(); expect(e.getHTML()).toBe(before);
  });
  it("a replacement that contains the query does not loop or re-match itself", () => {
    const { e, f } = mk("<p>a a a</p>"); f.find("a"); f.replace("aa"); f.replace("aa"); f.replace("aa"); expect(e.getText()).toBe("aa aa aa");
  });
  it("line breaks in the replacement become real breaks, not literal characters", () => {
    const { e, f } = mk("<p>x SPLIT y</p>"); f.find("SPLIT"); f.replace("one\ntwo"); expect(e.getHTML()).toContain("one<br>two"); expect(e.getText()).not.toContain("\\n");
  });
  it("read-only editors are never changed", () => {
    const { e, f } = mk("<p>abc</p>"); f.find("b"); e.setReadOnly(true); expect(f.replace("X")).toBe(false); expect(f.replaceAll("X")).toBe(0); expect(e.getText()).toBe("abc");
  });
});

describe("find & replace — regular expressions", () => {
  it("matches patterns, supports capture groups and $& / $$ in the replacement", () => {
    const { e, f } = mk("<p>Smith, John and Doe, Jane</p>");
    expect(f.find("(\\w+), (\\w+)", { regex: true }).count).toBe(2); f.replaceAll("$2 $1"); expect(e.getText()).toBe("John Smith and Jane Doe");
    f.find("John", { regex: true }); f.replace("[$&] costs $$5"); expect(e.getText()).toBe("[John] costs $5 Smith and Jane Doe");
  });
  it("is case-insensitive unless asked, honours whole word, and ignores zero-length matches", () => {
    const { f } = mk("<p>Cat cat concat</p>"); expect(f.find("cat", { regex: true }).count).toBe(3); expect(f.find("cat", { regex: true, caseSensitive: true }).count).toBe(2);
    expect(f.find("cat", { regex: true, wholeWord: true }).count).toBe(2); expect(f.find("x*", { regex: true }).count).toBe(0);
  });
  it("invalid and dangerous patterns are rejected with a message, never executed", () => {
    const { f } = mk("<p>" + "a".repeat(40) + "!</p>");
    for (const bad of ["(", "[", "(a+)+$", "(.*)*x", "(a|b*)+c", "(\\w+\\s?)*$", "(a)\\1", "x".repeat(250)]) { const r = f.find(bad, { regex: true }); expect(r.count).toBe(0); expect(r.error, bad).toBeTruthy(); }
    expect(checkRegex("(abc)+")).toBeNull(); expect(checkRegex("\\d{3}-\\d{4}")).toBeNull(); expect(checkRegex("(?:foo|bar)+")).toBeNull();
  });
  it("the same dangerous query as plain text is just text", () => { const { f } = mk("<p>(a+)+$ here</p>"); expect(f.find("(a+)+$").count).toBe(1); });
  it("expandReplacement is literal for plain searches", () => { expect(expandReplacement("$1 $&", { from: 0, to: 1, text: "x" }, {})).toBe("$1 $&"); });
});

describe("find & replace — scope and case", () => {
  it("in-selection only touches the selection and the scope survives edits", () => {
    const { e, f } = mk("<p>foo one</p><p>foo two</p><p>foo three</p>");
    let second = -1; e.doc.descendants((n, p) => { if (n.isText && n.text!.includes("two")) second = p; });
    e.setSelection({ from: second - 5, to: second + 4 }); // "foo two" selected
    expect(f.find("foo", { inSelection: true }).count).toBe(1); expect(f.replaceAll("BAR")).toBe(1); expect(e.getText()).toBe("foo one\nBAR two\nfoo three".replace(/\n/g, e.getText().includes("\n\n") ? "\n\n" : "\n"));
    expect(f.state().inSelection).toBe(true);
  });
  it("in-selection with nothing selected finds nothing (instead of silently searching everything)", () => { const { f } = mk("<p>foo foo</p>"); expect(f.find("foo", { inSelection: true }).count).toBe(0); });
  it("preserve-case copies ALL CAPS, Capitalised and lower-case", () => {
    const { e, f } = mk("<p>color Color COLOR cOlOr</p>"); f.find("color", { preserveCase: true }); f.replaceAll("colour");
    expect(e.getText()).toBe("colour Colour COLOUR colour");
  });
});
