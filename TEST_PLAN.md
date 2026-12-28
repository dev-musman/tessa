# Test plan
Automated: Vitest (jsdom) for sanitisation, clipboard pipeline, formatting, tables, core, persistence; Playwright (Chromium) for the release-gate slice, Word paste, malicious paste, TSV, paste options, toolbar state.
Run: `pnpm test`, `pnpm test:e2e`, `pnpm typecheck`, `pnpm lint`.

Phase 3: mentions (scenario D), uploads incl. failure/retry/cancel, paste of image files, rejection, image property bar, link dialog/autolink — Vitest + Playwright (`tests/e2e/phase3.spec.ts`).

Spec scenarios: D covered · A partial (synthetic Word) · B partial (synthetic Excel/Sheets) · D–F not started or manual · E covered (merge, bg, borders, widths, add row, undo/redo, save/reload) · G covered · I not started · J not started (no source editor).

## Manual checks added in Phase 3
- Drag the resize handle on a selected image (default: width only; hold Shift for free resize).
- Drag-drop an image file from the desktop into the editor.
- Rotate left/right on an uploaded image, using an image URL that allows CORS.
- Run a real upload through `createXhrAdapter` / `createPresignedAdapter` against your storage.
- Screen-reader pass over the mention list and link dialog.

## Manual interoperability checklist (native clipboards cannot be automated)
1. Copy a styled table from desktop Excel → paste in playground → check diagnostics source, colours, borders, merged cells, widths.
2. Same from Google Sheets.
3. Copy headings/lists/tables from Word and Google Docs → compare, note anything in "unsupported".
4. Edit, press Save, Reload; copy the editor content into Word, Outlook, Google Docs and confirm supported formatting.
5. Capture the real clipboard HTML (DevTools) and add it to `fixtures/` with the app version, replacing synthetic ones.

## Phase 4
- Vitest: sanitiser corpus (XSS in tags, attrs, CSS, conditional comments, doctype), size limits, scopeCss, patchDocument (node identity), DomHistory, commands, HtmlEditor (detached), email export/validator/button/EML/send guard, source diagnostics/format, core `getEmailHTML`, `conversionReport`.
- Playwright (`tests/e2e/phase4.spec.ts`): scenario C (type into one sentence of an imported complex email; exported HTML differs only by that text; undo restores byte-identical), toolbar bold, scenario J (source style edit → unrelated nodes keep identity → undo), sandbox/CSP security, export + send confirmation.
- Spec scenarios now: C covered · H partial (export + static validator; no real clients) · J covered.
- Manual: send exports to real Gmail/Outlook/Apple Mail accounts; open real Outlook-authored and Mailchimp-authored mail in the playground (email.html) and note the import report; screen-reader pass over the source editor.

## Phases 5–8
Automated: `packages/import-export/test` (21), `collab/test` (9), `collaboration/test` (7), `server/test` (22; real HTTP/WebSocket/Chromium), `element|react|vue/test` (6/6/3), `i18n/test` (7), `ai/test` (12), `core/test/hardening` (fuzz + limits, 7), `core/test/perf` (3), E2E `phase5to8.spec` (5) and `a11y.spec` (5).

Benchmarks (jsdom on the dev machine, single run, indicative only — model/pipeline cost, no layout/paint):
| Scenario | Result |
|---|---|
| setHTML 2,000 formatted paragraphs / getHTML | ~1.5 s / ~0.15 s |
| keystroke in a 2,000-paragraph doc | ~0.4 ms |
| setHTML 10,000-cell styled table / getHTML | ~3.5 s / ~0.4 s |
| insertHTML 5,000-cell spreadsheet paste | ~1.5 s |
| 20,000-deep nesting bomb | ~0.05 s (flattened) |
| 5 MB single paragraph | ~4–5 s |

Manual checklist still required before any claim of real-world fidelity: open exported DOCX/XLSX in Word/Excel/LibreOffice/Google Docs; screen-reader pass (NVDA, VoiceOver); RTL visual review with a native speaker; real-model AI trial; two real browsers on two machines against `@dev-usma-07/server`; paste from real Word/Excel/Outlook/Gmail captures.

## Capability tranche
Automated: `extras/test` (36), `collab/test` (+2 bus), `collaboration/test` (+2), `server/test/storage` (16: contract × 4 stores + SigV4 + pagination), `server/test/ai-providers` (3), `import-export/test/legacy-import` (8 incl. fuzz), `angular/test` (3). E2E (Playwright × Chromium/Firefox/WebKit): `extras`, `review` (comments, suggesting, history, config sidebar, dark theme, mobile), `legacy-import`, plus all earlier specs → **132 passes**.
Still manual / not possible here: real Word/Excel/LibreOffice/Google Docs opening of exported files; real clipboard captures from desktop Office; email-client rendering (Outlook, Gmail, Apple Mail); a real AI model; real multi-machine / Redis-backed collaboration; real S3/MinIO; NVDA/JAWS/VoiceOver; native-speaker review of es/fr/de/ar; real-device iOS/Android Safari/Chrome (touch, virtual keyboard, IME); real-Chrome-on-device performance profiling; Angular AOT/ng-packagr build; running `.github/workflows/ci.yml` on GitHub.

Automated additions: `extras/test/find-advanced.test.ts` (15), `import-export/test/legacy-office.test.ts` (20, real POI files), `import-export/test/pdf-rich.test.ts` (11), E2E `office-legacy.spec.ts` (9 × 3 browsers).
Manual (cannot be automated here): open the same files in real Word/Excel and compare visually; try documents saved by current Office as .doc/.xls; try real multi-column/tabular PDFs; screen-reader check of the find panel's new options.
