export type PluralForms = Partial<Record<"zero" | "one" | "two" | "few" | "many" | "other", string>>;
export type Catalogue = {
  locale: string; dir?: "ltr" | "rtl";
  /** Keys are the English source strings used by the UI; a missing key falls back to English. */
  strings: Record<string, string>;
  /** Plural messages; keys are message ids. `{n}` is replaced. */
  plurals?: Record<string, PluralForms>;
};
export type Translator = {
  locale: string; dir: "ltr" | "rtl";
  t(key: string, vars?: Record<string, string | number>): string;
  has(key: string): boolean;
  plural(id: string, n: number, fallback: PluralForms): string;
};

const fill = (s: string, vars?: Record<string, string | number>) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
const RTL = new Set(["ar", "he", "fa", "ur"]);
export const isRtl = (locale: string) => RTL.has(locale.toLowerCase().split("-")[0]);

export function createTranslator(cat: Catalogue | null, locale = cat?.locale ?? "en"): Translator {
  const strings = cat?.strings ?? {};
  const dir = cat?.dir ?? (isRtl(locale) ? "rtl" : "ltr");
  const rules = (() => { try { return new Intl.PluralRules(locale); } catch { return new Intl.PluralRules("en"); } })();
  return {
    locale, dir,
    has: (k) => Object.prototype.hasOwnProperty.call(strings, k),
    t: (k, vars) => fill(Object.prototype.hasOwnProperty.call(strings, k) ? strings[k] : k, vars),
    plural(id, n, fallback) {
      const forms = cat?.plurals?.[id] ?? fallback;
      return fill(forms[rules.select(n)] ?? forms.other ?? fallback.other ?? String(n), { n });
    },
  };
}

const ORIG = "data-i18n-orig";
const ATTRS = ["title", "aria-label", "placeholder", "data-glyph"] as const;
/**
 * Translate a DOM subtree built with English strings: title/aria-label/placeholder attributes and leaf text (including <option>).
 * The English original is remembered on the element, so calling again with another translator (locale switch) works.
 */
export function localizeTree(root: Element, tr: Translator, skip: (el: Element) => boolean = () => false) {
  const all: Element[] = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const el of all) {
    if (skip(el)) continue;
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const key = `${ORIG}-${a}`;
      let orig = el.getAttribute(key);
      if (orig === null) { if (!tr.has(el.getAttribute(a)!)) continue; orig = el.getAttribute(a)!; el.setAttribute(key, orig); }
      el.setAttribute(a, tr.t(orig));
    }
    if (el.children.length === 0 && el.textContent && !/^(STYLE|SCRIPT|TEXTAREA)$/.test(el.tagName)) {
      let orig = el.getAttribute(ORIG);
      if (orig === null) { if (!tr.has(el.textContent)) continue; orig = el.textContent; el.setAttribute(ORIG, orig); }
      el.textContent = tr.t(orig);
    }
  }
  if (root instanceof HTMLElement) root.setAttribute("dir", tr.dir);
}

export { es } from "./es"; export { fr } from "./fr"; export { de } from "./de"; export { ar } from "./ar";
import { es } from "./es"; import { fr } from "./fr"; import { de } from "./de"; import { ar } from "./ar";
export const BUILTIN_LOCALES: Record<string, Catalogue> = { es, fr, de, ar };
/** Resolve "fr-CA" -> fr, unknown -> English (null catalogue). */
export function resolveLocale(locale: string | Catalogue | undefined): Translator {
  if (!locale || locale === "en") return createTranslator(null, "en");
  if (typeof locale !== "string") return createTranslator(locale);
  const base = locale.toLowerCase().split("-")[0];
  return BUILTIN_LOCALES[base] ? createTranslator(BUILTIN_LOCALES[base], locale) : createTranslator(null, locale);
}
