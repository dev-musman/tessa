import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "../src";
import { embedCards } from "../../extras/src";

const eds: Tessa[] = [];
/** Loads through the `content` option (what a saved record does on mount). */
function load(html: string) { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html, plugins: [embedCards()] }); eds.push(e); return e; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });

describe("content written by Froala loads into Tessa without losing meaning", () => {
  it("image alignment classes become Tessa alignment; width is kept", () => {
    const h = load('<p><img src="https://x.example/a.png" style="width: 300px;" class="fr-fic fr-dib fr-fil"></p><p><img src="https://x.example/b.png" class="fr-fic fr-fir fr-dii"></p><p><img src="https://x.example/c.png" class="fr-fic fr-dib"></p>').getHTML();
    expect(h).toMatch(/a\.png" data-ue-align="left"[^>]*width: 300px/); expect(h).toMatch(/b\.png" data-ue-align="right"/); expect(h).toMatch(/c\.png" data-ue-align="center"/);
  });
  it("image captions survive as text under the image", () => {
    const h = load('<p><span class="fr-img-caption fr-fic fr-dib" style="width: 300px;"><span class="fr-img-wrap"><img src="https://x.example/a.png"><span class="fr-inner">My caption</span></span></span></p>').getHTML();
    expect(h).toContain("My caption"); expect(h).toMatch(/<img[^>]*width: 300px/); expect(h).not.toContain("fr-");
  });
  it("YouTube / Vimeo iframes become link cards; other https iframes too; unsafe frames are removed", () => {
    const yt = load('<p><span class="fr-video fr-dvb"><iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" width="640" height="360" allowfullscreen></iframe></span></p>').getHTML();
    expect(yt).toContain('data-ue-embed="youtube"'); expect(yt).toContain("https://www.youtube.com/watch?v=dQw4w9WgXcQ"); expect(yt).toContain("i.ytimg.com/vi/dQw4w9WgXcQ"); expect(yt).not.toMatch(/iframe|<p><\/p>/);
    const vm = load('<p><span class="fr-video"><iframe src="https://player.vimeo.com/video/76979871"></iframe></span></p>').getHTML(); expect(vm).toContain('data-ue-embed="vimeo"'); expect(vm).toContain("https://vimeo.com/76979871");
    const other = load('<p><iframe src="https://maps.example/embed?q=1"></iframe></p>').getHTML(); expect(other).toContain("maps.example"); expect(other).not.toContain("<iframe");
    const bad = load('<p>x</p><p><span class="fr-video"><iframe src="javascript:alert(1)"></iframe></span></p><p><iframe src="http://insecure.example/"></iframe></p>').getHTML(); expect(bad).not.toMatch(/iframe|javascript|insecure|data-ue-embed/);
  });
  it("drops the 'Powered by Froala' paragraph, keeps the rest", () => {
    const h = load('<p>Hello</p><p data-f-id="pbf" style="text-align: center;">Powered by <a href="https://www.froala.com/wysiwyg-editor?pb=1">Froala Editor</a></p>').getHTML();
    expect(h).toBe("<p>Hello</p>");
  });
  it("paragraph / inline style classes and emoticon images map to real formatting", () => {
    const h = load('<p class="fr-text-gray fr-text-spaced fr-text-uppercase">p</p><p><span class="fr-class-highlighted">hi</span> <span class="fr-class-code">c</span> <span class="fr-emoticon fr-emoticon-img" style="background: url(https://cdn.example/emojione/svg/1f600.svg)">&nbsp;</span></p>').getHTML();
    expect(h).toMatch(/color: rgb\(170, 170, 170\)/); expect(h).toMatch(/letter-spacing: 1px/); expect(h).toMatch(/text-transform: uppercase/); expect(h).toMatch(/background-color: rgb\(255, 255, 0\)[^>]*>hi/); expect(h).toContain("😀"); expect(h).not.toContain("&nbsp;</span>");
  });
  it("Froala table classes keep their borders; ordinary Froala formatting is untouched", () => {
    const t = load('<table class="fr-dashed-borders fr-alternate-rows" style="width: 100%;"><tbody><tr><td>1</td></tr><tr><td>2</td></tr></tbody></table>').getHTML();
    expect(t).toMatch(/1px dashed/); expect(t).toMatch(/background-color: rgb\(245, 245, 245\)/);
    const h = load('<p style="text-align: center; margin-left: 30px;"><span style="font-family: Arial, Helvetica, sans-serif; font-size: 18px; color: rgb(184, 49, 47);">s</span> H<sub>2</sub>O <strike>x</strike></p><ol style="list-style-type: lower-alpha;"><li>a</li></ol><hr><blockquote><p>q</p></blockquote>').getHTML();
    expect(h).toContain("text-align: center"); expect(h).toContain("font-size: 18px"); expect(h).toContain("<sub>2</sub>"); expect(h).toContain("lower-alpha"); expect(h).toContain("<hr>"); expect(h).toContain("<blockquote");
  });
  it("native video is not left in an empty paragraph", () => { expect(load('<p><video class="fr-draggable" controls src="https://x.example/v.mp4"></video></p>').getHTML()).toMatch(/^<video /); });
  it("old @mention spans become real mentions (and survive a round trip)", () => {
    const e = load('<p>Hi <span class="text-link mention" data-id="64f0">Sara Khan</span> please</p>');
    expect(e.getMentions()).toEqual([expect.objectContaining({ id: "64f0", label: "Sara Khan" })]);
    const again = load(e.getHTML()); expect(again.getMentions().length).toBe(1);
  });
  it("images aligned by float or auto margins (any editor) are recognised", () => {
    const h = load('<p><img src="https://x.example/a.png" style="float: right"></p><p><img src="https://x.example/b.png" style="display:block;margin:5px auto"></p>').getHTML();
    expect(h).toMatch(/a\.png" data-ue-align="right"/); expect(h).toMatch(/b\.png" data-ue-align="center"/);
  });
  it("hostile markup is still neutralised on the initial-content path", () => {
    const h = load('<p onclick="x()">a<script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">l</a></p>').getHTML();
    expect(h).not.toMatch(/script|onclick|onerror|javascript/i);
  });
});
