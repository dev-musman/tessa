# Implementation status

Current package release: `@dev-usma-07/tessa@0.2.2`. Some rows below are historical notes from earlier phases. Prefer [README.md](README.md), [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md), and the latest test run when a row disagrees with the current package.

Statuses: Not started · In progress · Implemented · Tested · Verified (test evidence required) · Blocked.
Evidence (all green at time of writing): `pnpm test` — **351 unit/integration tests in 32 files** (jsdom; server tests run in Node with a real HTTP/WebSocket server and real headless Chromium), `pnpm test:e2e` — **26 Playwright tests** (Chromium), `pnpm typecheck`, `pnpm lint`, `pnpm build`.

| Area | Status | Evidence / note |
|---|---|---|
| Schema, versioned envelope, migrations hook | Tested | core + serialization tests |
| Sanitisation (tags/attrs/CSS/URL policy) | Tested | security unit + E2E scenario G |
| Source detection (Word, Excel, Docs, Sheets, Word Online, Excel Online, Outlook, Gmail, PowerPoint, LibreOffice, web, other editor, internal, plain text) | Implemented; Word/Excel/Docs/Sheets Tested | detection tests cover those four on **synthetic** fixtures only |
| Word normaliser (mso styles, nested mso-list → lists, shading, borders, merged cells) | Tested (synthetic) | |
| Excel / Sheets normaliser (colours, borders, widths, merges, values, formulas-as-metadata, TSV→table) | Tested (synthetic) | |
| Google Docs normaliser | Tested (synthetic) | |
| Paste modes: keep source, match destination, plain text, values only, as table, no links | Tested | formatting-only, as-image, sanitised-HTML-source **Not started** |
| Formatting commands (marks, colours, font, align, indent, spacing, direction, lists, headings, quote, code block, hr, link, case, clear) | Tested | |
| Format painter, char spacing UI, emoji/special-char pickers, checklists (task lists), case change UI | Tested | `@dev-usma-07/extras` unit tests + `tests/e2e/extras.spec.ts`. Custom list markers beyond list-style: Not started |
| Table engine (create, rows/cols, merge/split, header, borders per side, cell/row/table attrs, stripes, resize, Tab nav, integrity check) | Tested | E2E + unit |
| Table grid picker + properties panel (colour, borders, alignment, padding, width, stripes) | Tested | E2E `tableui.spec`; table presets, move row/column, per-column width and nested tables are Tested (`tables-extra.test.ts`); nested-table *UI* (no dedicated affordance) remains basic |
| Core: API subset, plugins, events, dirty/save/conflict, autosave, destroy | Tested | |
| UI: toolbar, table bar, paste popup, status bar, selection-preserving controls | Tested (basic) | not yet audited for WCAG 2.2 AA |
| Playground: editor, sample paste, diagnostics, HTML/JSON/mentions-assets inspector, mentions + upload demo (with fail-next toggle), save/reload, export | Implemented | 6 of 22 planned demos |
| Fidelity comparison engine | Implemented | property-level; no visual/screenshot comparison yet |
| **Phase 3** Mention engine: triggers @ # $ / and custom, async search, debounce, cancel/stale-result guard, pagination, loading/empty/error states, keyboard nav + ARIA listbox, atomic node (id/type/label/url/metadata), unique extraction, insert/remove events, renamed/deleted/inaccessible handling, email-portable export (span/link/text), slash-command actions | Tested | unit + core + E2E scenario D |
| Mention data sources for specific entity kinds (employees, tickets, …) | Implemented as host-configured callbacks | no built-in directory; playground uses a fake one |
| Links: validation/normalisation (web, email, tel, anchor, relative, host internal schemes), dialog (insert/edit/remove, title, new tab, Ctrl+K), autolink (URL/email on space), host link picker | Tested | link previews, anchors-from-headings, async validation UI **Not started** |
| Media: upload manager (queue, concurrency, progress, cancel, retry, restrictions, active-content block-list, unsafe-URL refusal), placeholder→durable URL swap, save blocked while unsettled, paste/drop files, data-URL / XHR multipart / presigned-PUT adapters | Tested (XHR adapter against a stub, not a real server; presigned adapter untested; **no real S3/MinIO test**) | |
| Images: align (incl. float wrap), width/height, alt, border, radius, resize handle (NodeView), replace, rotate/crop engine | Tested except rotate/crop, which is **Implemented, untested** (needs a real canvas; jsdom has none); crop has no UI | captions, galleries, compression UI, management dialog **Not started**; compression code **Implemented, untested** |
| Attachments (PDF/Office/zip/text/csv) | Tested | needs an adapter returning a durable https URL; offline data-URL adapter is image-only |
| Host integration callbacks: save adapter, upload adapter, mention search/resolve, link pick/validate, events | Implemented | |
| Video/audio embedding (https + host allow-list, no autoplay), image gallery block | Tested | extras unit tests + E2E; DOCX/Markdown export reports them. Text-wrap beyond float: Not started |
| HTML fidelity mode (`@dev-usma-07/html-fidelity`): sanitised-document model, `<style>`/@media/@font-face kept (https-only fonts), Outlook conditional comments + VML kept inert, doctype/head/body preserved, size/node/depth limits, import report | Tested | unit (XSS corpus, round trips) + E2E scenario C |
| Sandboxed editing surface (iframe `sandbox="allow-same-origin"`, CSP meta, remote images blocked by default, toggle rebuilds surface) | Tested | E2E security test: handlers/scripts/`javascript:` inert; tracker request refused by CSP |
| In-place editing (contenteditable "islands", beforeinput interception, paste via clipboard pipeline, bold/italic/underline/strike, colour, size, family, align, link/unlink, clear), DOM-mutation undo/redo | Tested (Chromium + jsdom) | only text blocks are editable; layout tables/structure are edited via source |
| Source editor (`@dev-usma-07/source-editor`): CodeMirror 6, parse5 diagnostics + sanitiser-policy diagnostics, format, split preview, apply via DOM patch | Tested | scenario J (unit + E2E): unrelated nodes keep identity, one undo step |
| Email export (`toEmailHtml`): CSS inlining (residual @media/:hover/@font-face kept), Outlook attribute mirroring, cid/data/url images, preheader, plain-text alternative, `getEmailHTML` on core | Tested | unit + core test; idempotent |
| Compatibility validator (Gmail, Gmail non-Google mobile, classic Outlook, New Outlook/OWA, Apple Mail, iOS Mail, Yahoo) | Implemented, rule-based | **static analysis only; never verified by rendering** — see EMAIL_COMPATIBILITY.md |
| EML import (postal-mime, cid images), bulletproof button (VML), preheader | Tested | synthetic EML fixture |
| Test email sending | Implemented as adapter + mandatory confirmation | no real backend; playground adapter always fails by design |
| Mode-switch loss report (`conversionReport`) | Tested at API level | playground shows it after applying source; no integrated rich-text↔html toggle in `@dev-usma-07/ui` yet |
| **Phase 5** DOCX export (`exportDocx`): headings, paragraph/run formatting, lists (numbered/bulleted, nesting, start), tables (merges, shading, per-side borders, widths, vAlign, header row), images (data URLs / host `resolveImage`), links (safe schemes), conversion report for everything flattened (mentions, attachments, …) | Tested | 21 import-export tests + browser E2E; **never opened in real Word** (no Word/LibreOffice in the build environment) — structure verified by re-reading with our own reader and by zip/XML inspection only |
| DOCX import (`importDocxToHtml`, own reader on fflate + DOMParser): style chain, docDefaults baseline, headings, numbering → lists, tables (gridSpan/vMerge/borders/shading), hyperlinks, fields, images → data URIs, tracked changes accepted (deletions dropped), report of charts/footnotes/comments/headers/text boxes/etc. | Tested (synthetic + round-trip) | no real-world Word corpus; legacy `.doc` **Not supported** |
| XLSX export/import (`exceljs`): table → sheet (named from preceding heading), merges, numbers from raw value, formulas, number formats, fills/borders/widths; import with displayed number formats, ISO dates, hidden rows/cols skipped, theme colours reported, cell cap | Tested (round-trip) | never opened in real Excel; charts/pivots/conditional formats reported as not imported; `.xls` **Not supported** |
| Markdown import/export, HTML/text import, content-based file-type detection | Tested | |
| PDF export: server renders in headless Chromium (JS disabled, all network aborted); client `printHtml` via sandboxed iframe | Tested (server: real Chromium, text extracted with pdfjs) | PDF *import* **Not started**; output is Chromium print layout, not Word pagination |
| Import safety: zip-bomb ratio/size/entry limits, DOCTYPE/ENTITY refused, imported HTML re-sanitised through the paste pipeline, no remote fetch, undoable as one step, document unchanged on failure | Tested | unit + E2E (hostile file) |
| **Phase 6** Collaboration: Yjs + y-prosemirror plugin (`@dev-usma-07/collaboration`), cursors/presence (colour validated), per-user undo, read-only peers, offline edit + reconnect merge; transport `@dev-usma-07/collab` (y-websocket-compatible framing, reconnect/backoff, token via sub-protocol, no retry on auth close codes) | Tested | unit (in-process relay) + real WebSocket server test + two-editor E2E page (`collab.html`) |
| Collab limits: frame/doc size, per-connection rate limit, join queueing during load, persistence via storage | Tested | |
| Collab not covered: comments/suggestions/track changes, permissions per block, multi-process room sharding, history/revision UI | Not started | seed race documented in KNOWN_LIMITATIONS |
| **Phase 7** Framework wrappers: `<ips-editor>` custom element (form-associated), React (`TessaView`), Vue 3 (`TessaView`) | Tested | React, Vue, and the custom element have unit tests. Angular is covered later in this file. |
| Backend (`@dev-usma-07/server`): documents API with optimistic concurrency (ETag/If-Match, 409/428), revisions, upload with content sniffing, asset serving (CSP/nosniff), PDF export, test-email (explicit confirm header), AI proxy hook, collab rooms, CORS allow-list, rate limiting, size limits; mandatory `authorize` hook | Tested | 22 tests (real HTTP + WebSocket); memory + file storage only; **no S3/MinIO adapter, no database adapter** |
| **Phase 8** i18n (`@dev-usma-07/i18n`): catalogues es/fr/de/ar, plurals, runtime locale switch, RTL | Tested | completeness/stale-key tests; **translations written by us and NOT reviewed by native speakers** |
| AI assistant (`@dev-usma-07/ai`): explicit per-request consent, selection-only payload, redaction hook, context opt-in, streaming, cancel/timeout, proposal → accept/reject (single undo step), target-moved tracking, output sanitised (scripts/handlers/js links/tracking images), HTTP adapter (your backend holds the key) | Tested | 12 tests with a fake provider; **never run against a real model** |
| Accessibility: toolbar roving tabindex + arrow/Home/End/Escape, editor `role=textbox` + name, glyph buttons named by localised title, axe-core WCAG 2.1 A/AA scans (playground, email page, table + dialog open) | Tested (automated) | axe finds ~30-50% of issues; **no screen-reader or manual keyboard audit; WCAG 2.2 AA not claimed** |
| Security hardening: fuzzing (fast-check) of sanitiser/pipeline, nesting-depth limit (100) with report, colspan/rowspan clamp + grid budget, size limits | Tested | fuzz found a stack overflow (deep nesting) and an OOM (huge colspan) — both fixed, regression tests added |
| Performance benchmarks | Measured (jsdom: model/pipeline only) | see TEST_PLAN; no browser layout/paint or real-device numbers |

## Post-phase-8 capability tranche (groups 1–5)
| Area | Status | Evidence / note |
|---|---|---|
| Cross-browser E2E (Chromium, Firefox, WebKit) | Tested | **159 Playwright passes across Chromium/Firefox/WebKit**; Safari-only quirks found and fixed (Escape without button focus). Real Safari/Firefox on devices and mobile browsers: **not run** |
| `@dev-usma-07/extras`: find & replace (plain text), word/char limit, format painter, checklists, code highlighting (13 languages), math (KaTeX→MathML), video/audio, gallery | Tested | 36 extras tests (+ E2E) |
| Comments (threads, replies, resolve, orphan handling), suggesting mode (single-paragraph text edits; accept/reject one/all), version history (snapshot, word-level compare, restore as one undo step) | Tested | `review.test.ts`; UI Review panel E2E (`review.spec.ts`); Yjs-backed comment store tested between two docs |
| Role-based permissions in the editor (viewer / commenter / suggester / editor) | Tested | `permissions.test.ts`. Browser-side only; server enforces read vs write per connection (existing) |
| Multi-process rooms (pluggable `RoomBus`, sync-request catch-up, awareness relay) | Tested with in-memory bus | **Not run against Redis/NATS or multiple real processes** |
| Collaboration seeding race (deterministic seed) | Tested | two concurrent seeders do not duplicate |
| Storage adapters: SQLite (`node:sqlite`), S3-compatible (own SigV4, no SDK) | Tested | one contract suite over memory/file/SQLite/S3. S3 verified against an in-process fake S3 that re-computes every signature and against AWS's published SigV4 example; **not run against real S3/MinIO** |
| AI provider backends (Anthropic Messages, OpenAI-compatible) behind `/api/ai/complete` | Tested with mocked HTTP | **never called a real model**; key never leaves the server, errors never echo provider bodies |
| Imports: RTF (formatting, colours, fonts, tables, unicode), PDF (structure + bold/italic/links/lists/tables, pdf.js), legacy .doc and .xls (own OLE2/BIFF/WordDocument readers) | Tested | unit (real Apache POI files, 11 PDF layouts, fuzz) + E2E in 3 browsers; see KNOWN_LIMITATIONS for what is reported rather than imported |
| Angular wrapper `@dev-usma-07/angular` (standalone `<ips-editor>`, ngModel/reactive forms) | Tested | Angular 19 TestBed passes. `pnpm smoke:angular` runs a clean consumer `ng build --configuration production` and drives ngModel plus a reactive form in Chromium. |
| Bundle splitting (docx, exceljs, pdf.js, katex, highlight.js, yjs, prosemirror in lazy/vendor chunks) | Verified by build | editor entry ≈ 60 kB + shared chunks (was one 1.2 MB chunk) |
| Packaging (`pnpm build:packages`, tarball install smoke) + CI workflow | Package build/smoke Tested; CI file **not executed on GitHub** | `docs/PACKAGING.md` |
| Playground configuration sidebar + plugin switchboard (theme, role, toolbar, status bar, read-only, spell-check, word limit, per-plugin toggles; persisted) | Tested | `review.spec.ts` |
| SVG toolbar icon set, dark theme, mobile/touch toolbar (scrollable row, 36 px targets) | Tested | dark-mode contrast ≥ 7:1 asserted; screenshots saved to `artifacts/shots`. No real-device touch test |
| Export of new content | Tested | DOCX/Markdown/email: suggestions, comments, math, media, checklists are carried or **reported** (`review.test.ts`) |

## Find/replace, PDF, legacy Office tranche
| Item | Status | Evidence |
|---|---|---|
| Find & replace: regex (guarded), capture groups ($1, $&, $$), in-selection, preserve case, line breaks in replacement, next-after-replace, replacement keeps formatting | Tested | `extras/test/find-advanced.test.ts` (15), E2E panel tests ×3 browsers |
| Legacy .xls import | Tested | `import-export/test/legacy-office.test.ts` on real POI files; 344/369 corpus files import, rest rejected cleanly |
| Legacy .doc import | Tested | same suite; 117/138 corpus files import |
| Hostile-file robustness (byte flips, truncation, hostile link target) | Tested | seeded fuzz: only `ConversionError`; no hangs |
| "Formatting does not change" on re-import | Tested | every legacy fixture and a PDF re-imported: byte-identical portable HTML |
| PDF import: bold/italic, links, lists, tables, columns, alignment, headings, images reported | Tested | `pdf-rich.test.ts` (11) with generated PDFs |
| PDF view | Tested (Chromium/Firefox/WebKit) | E2E: canvases rendered with ink, 2 pages, closes, removed on next import |
| NOT verified | — | files from current Word/Excel/LibreOffice saved as .doc/.xls beyond the POI samples; real-world scanned/complex PDFs; screen-reader use of the PDF view |
