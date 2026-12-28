# Architecture

```
clipboard event ─> @dev-usma-07/clipboard ──────────────────────────────┐
  capture → detect source → DOMParser (detached) → resolve <style> rules → Office/legacy translation
  → strip unsafe structure → image policy → table normalisation → inline canonicalisation
  → @dev-usma-07/sanitization (DOMPurify + CSS/URL policy) → FidelityReport
                                                                 ▼
@dev-usma-07/schema (ProseMirror schema, serialisable formatting attrs) ◄─ htmlToSlice
        ▲            ▲                    ▲
@dev-usma-07/formatting  @dev-usma-07/tables       @dev-usma-07/serialization (portable inline-style HTML, JSON envelope, TSV, migrations)
        └────────────┴────────┬───────────┘
                       @dev-usma-07/core  (Tessa: view, history, commands, plugins, events, save/dirty)
                              │
                       @dev-usma-07/ui    (toolbar, table bar, paste-options popup, status bar)  → apps/playground
```
Dependency direction is one-way (leaf: sanitization → schema → serialization/formatting/tables/clipboard → core → ui).

## ADRs
1. **ProseMirror engine.** Selection, IME, undo and browser quirks come for free; no `execCommand`.
2. **Formatting lives in schema attributes, not CSS classes.** Cell background, per-side borders, spans, column widths, paragraph spacing/indent/alignment, text colour/font/size are node/mark attrs and are serialised as inline styles, so saved HTML never depends on editor CSS.
3. **Canonicalise before sanitising, sanitise before parsing.** Office meaning (mso-list, mso-highlight, class rules) is extracted first; proprietary markup is removed only afterwards; nothing reaches the editor schema unsanitised.
4. **Fidelity report on every paste.** preserved / normalised / unsupported / unavailable / security-removed. Never silent.
5. **Spreadsheet formulas are metadata only** (`data-ue-formula`), taken from source attributes, never computed or invented.
6. **Authoritative content:** structured JSON (rich-text mode). HTML is derived. (HTML-fidelity/email modes are future work with their own authoritative HTML.)
7. **Each explicit command is its own undo step** (history closed before it); typing groups by 500 ms.
8. **Plugins:** `{name, version, dependencies, initialize(ctx)→cleanup}`; commands, shortcuts and PM plugins; dependency cycle/missing detection.
9. **Browser serialisation caveat:** ProseMirror writes `style` through `style.cssText`, so exported CSS is browser-normalised (`rgb()`, spacing). Values stay equivalent; the fidelity engine compares canonicalised values.

10. **Mentions are atomic inline nodes** carrying stable id/type/label/url/metadata/status; HTML export is a `span` with data attributes (default), an `<a>` when an authorised URL exists, or plain text. The editor emits insert/remove events (set difference by type+id) and never notifies anyone.
11. **Uploads never block typing but block saving.** Placeholders hold a `blob:` preview and a transient `uploadId`; on success the node is swapped to the durable URL + `assetId`. `save()` rejects with `UPLOADS_PENDING` while any placeholder remains.
12. **Packages:** `mentions`, `links` and `media` depend only on schema/sanitization; `core` wires them from the `mentions`/`links`/`media` options. UI renders from controller state (listbox, dialogs, image bar, upload strip).
13. **Base CSS is part of the UI package** (ProseMirror requires `white-space: pre-wrap`; without it browsers insert NBSPs). Hosts using core without `@dev-usma-07/ui` must load equivalent CSS.

14. **HTML and email modes use the sanitised HTML document as the source of truth, not ProseMirror.** Email markup (nested layout tables, MSO conditionals, VML, @media) cannot round-trip through a structured schema without loss. Content is a string; the live DOM of a sandboxed iframe is the working copy; export serialises it minus editor artefacts.
15. **Edits touch only what changed.** Source/setHTML apply a DOM patch (LCS morph) so unchanged nodes keep identity and the change is a single undo step; undo is MutationObserver-based and restores the same nodes.
16. **Islands:** only blocks with inline-only content are contenteditable; `beforeinput` is intercepted so the browser cannot restructure the document (no div/span soup, no pasted markup bypassing the pipeline); formatting runs through our own range commands.
17. **Email export is an inliner, not a renderer.** Inlineable rules are resolved into style attributes (important flags kept), the remainder (@media, :hover, @font-face) stays in one `<style>`; width/bgcolor/align mirrored to attributes for Outlook. Compatibility is reported by rule profiles and is explicit about being unverified.
18. **Package graph:** `sanitization` ← `clipboard` ← `html-fidelity` ← `email`/`source-editor`; `core` depends on `email` for `getEmailHTML` only.

## Phases 5–8 decisions
- **ADR: own DOCX reader, `docx` for writing.** mammoth discards colours, alignment and shading, which the fidelity contract forbids; a small reader on fflate + DOMParser keeps them and lets us produce a conversion report. Writing uses the `docx` library.
- **ADR: reports over silence.** Every import/export returns `ConversionReport` (code, severity, message, count); the UI shows it.
- **ADR: Yjs for collaboration.** CRDT merge handles offline edits; `@dev-usma-07/collab` is transport/room logic with no editor dependency; `@dev-usma-07/collaboration` is the ProseMirror binding. The core accepts a plugin that disables built-in history so per-user undo works; `dispatchTransaction` uses the view it is given because y-prosemirror dispatches during view construction.
- **ADR: backend is a library, not a product.** `startServer` embeds in the host; auth, storage and mail/AI transports are injected. Content is sniffed, never trusted by declared type.
- **ADR: wrappers are thin.** The custom element is the integration surface; React/Vue add controlled-value handling without echo loops.
- **ADR: i18n by English keys.** UI strings are their own keys; a DOM pass swaps text/attributes and remembers originals, so locale can change at runtime and missing keys fall back to English. Tests enforce catalogue completeness.
- **ADR: AI is a proposal engine.** The plugin never writes to the document without an accept; the target range is tracked through concurrent edits.

## Capability tranche
- `@dev-usma-07/extras` holds optional editor plugins (find, limits, painter, tasks, code, math, embeds, gallery) and the review set (`comments`, `trackChanges`, `revisions`, `permissions`, bundled by `review()`). Suggesting mode rewrites an eligible single-paragraph text edit inside `appendTransaction` (invert the original step, re-apply it as marked insertion/deletion) so it stays one history event and synchronous.
- Rooms can fan out across processes through `RoomBus` (publish/subscribe of opaque `update | awareness | sync-req` messages tagged with a node id); persistence stays per node and Yjs merges.
- Storage (`@dev-usma-07/server`): one `Storage` contract (documents with optimistic concurrency, blobs, rooms) implemented by memory, file, SQLite and S3-compatible adapters, all run through the same contract tests.
- Heavy libraries (docx, exceljs, pdf.js) load on demand; `scripts/build-packages.mjs` produces publishable per-package bundles.
