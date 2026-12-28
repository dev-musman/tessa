import { describe, it, expect, afterEach } from "vitest";
import { EditorUI, IMAGE_EDITOR_STRINGS } from "@dev-usma-07/ui";
import { createDataUrlAdapter } from "@dev-usma-07/media";
import { extras, review } from "@dev-usma-07/extras";
import { createTranslator, resolveLocale, BUILTIN_LOCALES, isRtl, type Catalogue } from "../src";

afterEach(() => { document.body.innerHTML = ""; });
const mk = (opts: Record<string, unknown> = {}) => { const host = document.createElement("div"); document.body.appendChild(host); return new EditorUI(host, { media: { upload: createDataUrlAdapter() }, mentions: { triggers: [{ character: "@", entityType: "u", search: async () => [] }] }, changeDebounceMs: 0, plugins: [...extras().plugins, ...review().plugins], ...opts }); };

describe("translator", () => {
  it("falls back to the English key, fills variables, applies plural rules per language", () => {
    const fr = resolveLocale("fr-CA"), ar = resolveLocale("ar"), en = resolveLocale("en"), xx = resolveLocale("zz");
    expect(fr.locale).toBe("fr-CA"); expect(fr.t("Cancel")).toBe("Annuler"); expect(fr.t("No such key")).toBe("No such key");
    expect(fr.t("Retry upload {name}", { name: "a.pdf" })).toBe("Réessayer le téléversement de a.pdf");
    expect(fr.plural("status.words", 0, {})).toBe("0 mot"); expect(fr.plural("status.words", 2, {})).toBe("2 mots");   // French treats 0 as singular
    expect(ar.plural("status.words", 2, {})).toBe("كلمتان"); expect(ar.plural("status.words", 5, {})).toBe("5 كلمات"); expect(ar.plural("status.words", 11, {})).toBe("11 كلمة");
    expect(en.plural("status.words", 1, { one: "{n} word", other: "{n} words" })).toBe("1 word");
    expect(xx.t("Cancel")).toBe("Cancel");
    expect(ar.dir).toBe("rtl"); expect(isRtl("he-IL")).toBe(true); expect(fr.dir).toBe("ltr");
  });
});

// Collect every user-facing string the English UI renders, so the catalogues cannot silently go stale.
const SKIP = new Set(["B", "I", "U", "S", "Tx", "RTL", "LTR", "@", "x²", "x₂", "⇤", "≡", "⇥", "☰", "⇠", "⇢", "―", "❝", "↶", "↷", "⟲", "⟳", "∅", "Image"].filter((s) => s !== "Image"));
async function uiStrings(ui: EditorUI): Promise<Set<string>> {
  const out = new Set<string>(); const root = (ui as any).el as HTMLElement;
  (ui as any).toggleTablePicker(root.querySelector('button[aria-label="Insert table"]')); (ui as any).toggleTablePanel(); (root.querySelector("button[aria-label=\"Apply cell colour\"]") as HTMLElement).click(); // lazily-built table UI, incl. the validation message
  for (const name of ["Text color", "Highlight color"]) { (root.querySelector(`button[aria-label="${name}"]`) as HTMLElement).click(); root.querySelectorAll(".ue-colors *").forEach((el) => { for (const a of ["title", "aria-label"]) { const v = el.getAttribute(a); if (v) out.add(v); } if (el.children.length === 0 && el.textContent) out.add(el.textContent); }); (ui as any).hideColorPop(); }
  for (const k of ["toggleFind", "toggleSource", "toggleReview"]) (ui as any)[k](); (ui as any).findUi?.hide(); (root.querySelectorAll("button[aria-haspopup=dialog]") as any).forEach((b: HTMLElement) => b.click());
  const rv = (ui as any).reviewUi; const ed = (ui as any).editor; ed.setHTML("<p>some text</p>"); ed.setSelection({ from: 1, to: 5 }); ed.getPlugin("comments").add("c", "me"); ed.getPlugin("revisions").snapshot("v"); ed.getPlugin("track-changes").setSuggesting(true); ed.setSelection({ from: 3 }); ed.insertText("zz");
  const seen = new Set<string>(); const scan = () => root.querySelectorAll(".ue-review-panel *").forEach((el) => { for (const a of ["title", "aria-label", "placeholder"]) { const v = el.getAttribute(a); if (v) seen.add(v); } if (el.children.length === 0 && el.textContent) seen.add(el.textContent); else if (el.tagName === "LABEL") { const t = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(""); if (t) seen.add(t); } });
  rv.open("comments"); scan(); ed.getPlugin("comments").resolve(ed.getPlugin("comments").list()[0].id); rv.refresh(); scan();
  for (const k of ["suggestions", "history"]) { rv.open(k); await new Promise((r) => setTimeout(r, 20)); scan(); }
  ed.setHTML("<p>other</p>"); ed.getPlugin("comments").remove(ed.getPlugin("comments").list()[0].id); ed.getPlugin("track-changes").rejectAll(); for (const k of ["comments", "suggestions"]) { rv.open(k); scan(); }
  await ed.getPlugin("revisions").snapshot("w"); rv.open("history"); await new Promise((r) => setTimeout(r, 20)); (rv.panel.querySelector("[data-rev] button") as HTMLElement).click(); await new Promise((r) => setTimeout(r, 20)); scan();
  seen.forEach((v) => out.add(v)); ed.setHTML('<p><a href="https://example.com">some</a></p>'); (ui as any).showLinkPopup("#a", 1); // the options shown when a link is clicked
  root.querySelectorAll("*").forEach((el) => {
    if (el.closest(".ue-body") || el.closest(".ue-status")) return;
    for (const a of ["title", "aria-label", "placeholder", "data-glyph"]) { const v = el.getAttribute(a); if (v) out.add(v); }
    if (el.children.length === 0 && el.textContent) { const parentSelect = el.tagName === "OPTION" ? (el.parentElement as HTMLSelectElement) : null; if (parentSelect && !/^(Style|Table|Border sides|Table width|Cell padding|Table style|Change case|Letter spacing|Line spacing|Code language)$/.test(parentSelect.getAttribute("aria-label") ?? "")) return; out.add(el.textContent); }
    else if (el.tagName === "LABEL") { const t = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(""); if (t) out.add(t); } // labels that wrap a checkbox
  });
  // transient dialogs (appended to <body>)
  (ui as any).openMathDialog(); (ui as any).openMediaDialog("video"); (ui as any).openMediaDialog("audio"); (ui as any).openEmbedDialog();
  document.querySelectorAll(".ue-dialog-back *").forEach((el) => { if (el.children.length === 0 && el.textContent) out.add(el.textContent); else if (el.tagName === "LABEL") { const t = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(""); if (t) out.add(t); } });
  document.querySelectorAll(".ue-dialog-back").forEach((d) => d.remove());
  IMAGE_EDITOR_STRINGS.forEach((k) => out.add(k)); // image editor modal: needs a real canvas, so its strings come from the module
  out.add(((ui as any).editor.view.dom as HTMLElement).getAttribute("aria-label")!); // the editing surface itself lives inside .ue-body
  return out;
}
const NOT_TEXT = (s: string) => SKIP.has(s) || /^(some|other|Anonymous|me|c|v|w|zz)$/.test(s) || /^(javascript|typescript|json|xml|css|python|sql|bash|java|csharp|go|yaml|markdown)$/.test(s) || /^#[A-Za-z0-9]+$/.test(s) || /^Insert \d+ × \d+ table$|^Cell colour #/.test(s) || /^[\d.]+(px|%)$/.test(s) || !/\p{L}{3,}/u.test(s) || /^\d+(pt|×\d+)$/.test(s) || /^(Arial|Calibri|Times New Roman|Georgia|Verdana|Courier New|Tahoma)$/.test(s) || /^\d+×\d+$/.test(s);

describe("catalogue completeness", () => {
  it("every English UI string has a translation in every built-in locale", async () => {
    const ui = mk(); const strings = [...(await uiStrings(ui))].filter((s) => !NOT_TEXT(s));
    expect(strings.length).toBeGreaterThan(50);
    for (const [code, cat] of Object.entries(BUILTIN_LOCALES)) {
      const tr = createTranslator(cat); const missing = strings.filter((s) => !tr.has(s));
      expect({ code, missing }).toEqual({ code, missing: [] });
    }
    ui.destroy();
  });
  it("catalogues contain no keys the UI no longer produces (dynamic message ids are exempt)", async () => {
    const ui = mk(); const seen = await uiStrings(ui);
    const dynamic = /\{|^(added|deleted|Version history is unavailable|No saved versions)$|^(Put the cursor in a paragraph|That move is not possible|Width must be)|^(That formula|That media URL|That link|Not a valid URL|Only https|URLs with credentials|Place the cursor|Applied\.|Edit formula|Save)|^(Pattern is too long|Back-references are not supported|Nested repetition is not supported|Invalid pattern|Select text first)$|^Heading \d$|Font \(mixed\)|Size \(mixed\)|^(Retry|Remove|Cancel|Suggestions|Loading…|Load more|Searching…|No matches|Alternative text|Paste options|Keep source|Match destination|Paste |Unsaved|All changes|Insert image from URL|Image URL|Edit link|Insert link|URL, email|Title \(tooltip\)|Open in new tab|Apply|Remove link|Select some|That image|Insert$|Text$|Normal$)/;
    for (const [code, cat] of Object.entries(BUILTIN_LOCALES)) {
      const stale = Object.keys(cat.strings).filter((k) => !seen.has(k) && !dynamic.test(k));
      expect({ code, stale }).toEqual({ code, stale: [] });
    }
    ui.destroy();
  });
});

describe("EditorUI localisation", () => {
  it("translates chrome, status bar and dialogs; never touches document content", async () => {
    const ui = mk({ locale: "es", content: "<p>Table Undo (Ctrl+Z) Cancel</p>" });
    const root = (ui as any).el as HTMLElement;
    expect(root.querySelector('[aria-label="Deshacer (Ctrl+Z)"]')).toBeTruthy();
    expect(root.querySelector('[role="toolbar"]')!.getAttribute("aria-label")).toBe("Formato");
    expect(root.querySelector(".ue-status")!.textContent).toMatch(/5 palabras · \d+ caracteres · 1 min de lectura · Todos los cambios guardados$/);
    expect(root.querySelector(".ue-content")!.textContent).toBe("Table Undo (Ctrl+Z) Cancel");     // user content is untouched
    ui.openLinkDialog();
    const dlg = document.querySelector(".ue-dialog")!; expect(dlg.querySelector("h3")!.textContent).toBe("Insertar enlace");
    expect([...dlg.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Cancelar", "Aplicar"]);
    expect(dlg.querySelector("label")!.textContent).toBe("URL, correo o teléfono");
    ui.destroy();
  });
  it("switches language at runtime and returns to the exact English originals", () => {
    const ui = mk(); const root = (ui as any).el as HTMLElement; const before = root.innerHTML;
    ui.setLocale("de"); expect(root.querySelector('[title="Fett (Strg+B)"]')).toBeTruthy(); expect(ui.locale).toBe("de");
    ui.setLocale("fr"); expect(root.querySelector('[title="Gras (Ctrl+B)"]')).toBeTruthy(); expect(root.querySelector('[title="Fett (Strg+B)"]')).toBeNull();
    ui.setLocale("en");
    const strip = (h: string) => h.replace(/ data-i18n-[a-z-]+="[^"]*"| dir="ltr"/g, "").replace(/<div class="ue-status"[^>]*>.*?<\/div>/, "");
    expect(strip(root.innerHTML)).toBe(strip(before));
    ui.destroy();
  });
  it("flips the interface for right-to-left locales", () => {
    const ui = mk({ locale: "ar" }); const root = (ui as any).el as HTMLElement;
    expect(root.getAttribute("dir")).toBe("rtl"); expect(ui.editor.view.dom.getAttribute("dir")).toBe("rtl");
    expect(root.querySelector('[title="غامق (Ctrl+B)"]')).toBeTruthy();
    ui.setLocale("en"); expect(root.getAttribute("dir")).toBe("ltr"); ui.destroy();
  });
  it("accepts a custom catalogue and falls back per missing key", () => {
    const cat: Catalogue = { locale: "xx", strings: { "Bold (Ctrl+B)": "Boldly" } };
    const ui = mk({ locale: cat }); const root = (ui as any).el as HTMLElement;
    expect(root.querySelector('[title="Boldly"]')).toBeTruthy(); expect(root.querySelector('[title="Italic (Ctrl+I)"]')).toBeTruthy(); ui.destroy();
  });
});
