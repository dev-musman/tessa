import { describe, it, expect, afterEach } from "vitest";
import { Tessa } from "@dev-usma-07/core";
import { embedCards } from "../src";
import { detectEmbed } from "@dev-usma-07/schema";

const eds: Tessa[] = [];
function mk(html: string, opts: Parameters<typeof embedCards>[0] = {}) { const r = document.createElement("div"); document.body.appendChild(r); const e = new Tessa(r, { content: html, plugins: [embedCards(opts)] }); eds.push(e); return e; }
afterEach(() => { eds.splice(0).forEach((e) => e.destroy()); document.body.innerHTML = ""; });

describe("detectEmbed", () => {
  it("derives YouTube thumbnails from every common URL shape", () => {
    for (const u of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5", "https://youtu.be/dQw4w9WgXcQ", "https://m.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ"]) {
      const i = detectEmbed(u)!; expect(i.provider).toBe("youtube"); expect(i.thumbnail).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    }
  });
  it("recognises other providers without a thumbnail and falls back to a generic link card", () => {
    expect(detectEmbed("https://vimeo.com/76979871")!.provider).toBe("vimeo");
    expect(detectEmbed("https://www.loom.com/share/abc123")!.provider).toBe("loom");
    expect(detectEmbed("https://example.com/page")).toMatchObject({ provider: "link", title: "example.com", thumbnail: null });
  });
  it("rejects non-https, credentials, garbage and bad video ids", () => {
    for (const u of ["http://youtu.be/dQw4w9WgXcQ", "javascript:alert(1)", "not a url", "https://user:pw@example.com/", ""]) expect(detectEmbed(u)).toBeNull();
    expect(detectEmbed("https://youtube.com/watch?v=<script>")!.thumbnail).toBeNull();
  });
});

describe("embed card node", () => {
  it("inserts a card, outputs email-safe HTML (no iframe/script) and round-trips", () => {
    const e = mk("<p></p>"); expect(e.executeCommand("insertEmbed", { url: "https://youtu.be/dQw4w9WgXcQ" })).toBe(true);
    const h = e.getHTML(); expect(h).toContain("data-ue-embed=\"youtube\""); expect(h).toContain("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"); expect(h).toContain("https://youtu.be/dQw4w9WgXcQ");
    expect(h).not.toMatch(/iframe|<script|onerror/i);
    const e2 = mk(h); expect(e2.getHTML()).toBe(h);
  });
  it("refuses http / allow-list misses, and neutralises hostile pasted cards", () => {
    const e = mk("<p></p>", { allowedHosts: ["youtube.com", "youtu.be"] });
    expect(e.executeCommand("insertEmbed", { url: "http://youtu.be/dQw4w9WgXcQ" })).toBe(false); expect(e.executeCommand("insertEmbed", { url: "https://evil.example/x" })).toBe(false);
    e.insertHTML('<div data-ue-embed="x"><a href="javascript:alert(1)">x</a></div><div data-ue-embed="x" onclick="alert(1)"><a href="https://ok.example/a" onclick="bad()"><img src="javascript:alert(1)" onerror="bad()"></a></div>');
    const h = e.getHTML(); expect((h.match(/data-ue-embed/g) ?? []).length).toBe(1); expect(h).not.toMatch(/javascript|onclick|onerror|bad\(/);
  });
  it("plain text, undo and the optional resolver", async () => {
    const e = mk("<p></p>", { resolve: async () => ({ title: "Real title", thumbnail: "https://cdn.example/t.jpg" }) });
    e.executeCommand("insertEmbed", { url: "https://example.com/a" }); expect(e.getText()).toContain("https://example.com/a");
    await new Promise((r) => setTimeout(r, 10)); expect(e.getHTML()).toContain("Real title"); expect(e.getHTML()).toContain("https://cdn.example/t.jpg");
    const bad = mk("<p></p>", { resolve: async () => { throw new Error("down"); } }); bad.executeCommand("insertEmbed", { url: "https://example.com/b" }); await new Promise((r) => setTimeout(r, 10)); expect(bad.getHTML()).toContain("example.com");
  });
});
