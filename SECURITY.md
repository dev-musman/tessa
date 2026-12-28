# Security model (current)
- Clipboard/HTML is parsed with `DOMParser` into a **detached** document (scripts never run), stripped of script/style/iframe/object/embed/form/svg/math/comments, then sanitised by DOMPurify with explicit tag and attribute allowlists.
- CSS: property allowlist; values containing `url(`, `expression(`, `javascript:`, `@import`, `behavior`, `-moz-binding`, escapes, comments are rejected; vendor/mso props are dropped and counted.
- URLs: links allow http(s)/mailto/tel/#/relative; images allow http(s)/blob/relative or base64 raster `data:` only.
- Every removal is returned in `FidelityReport.securityRemoved` (never silent).
- Nothing is sent externally; no remote CSS/fonts/assets are fetched. Raw clipboard data is not persisted (playground stores only the saved document).
- Tested: scripts, event handlers, `javascript:` links, `url()`/`expression`/`behavior` CSS, iframe, svg (unit + E2E).
- Phase 3: link hrefs normalised and restricted (http/https/mailto/tel/#/relative + host-declared schemes); mention URLs vetted before storing and again on export; upload adapters must return http(s)/blob-free durable URLs (checked); file types allow-listed, SVG/HTML/executables always rejected; `blob:` URLs cannot be saved; all new node attributes pass the sanitiser allow-list on paste.
- Not yet done: upload size is checked client-side only (the host backend must enforce limits), antivirus/content sniffing, SSRF/ZIP limits on the (not yet built) backend, ZIP/OOXML/XXE limits (no file import yet), size/depth/time limits for paste, CSP guidance, isolated rendering for full HTML documents, dependency audit, formal threat review.

## Phase 4 (HTML / email modes)
- Authoritative document is the **sanitised** HTML: DOMPurify (whole-document) + CSS AST policy (`@import`/`@keyframes` dropped, `@font-face` https/data-font only, unsafe selectors dropped) + URL policy; `<base>`, meta refresh, `<link>`, scripts, forms, svg removed.
- Conditional comments are never passed through raw: they are replaced by placeholders before parsing, their content is tokenised against an allowlist (tags incl. VML/Office prefixes, filtered attributes, `-->` escaped), then restored as Comment nodes.
- Rendering surface is an `<iframe sandbox="allow-same-origin">` (no scripts/forms/popups/top navigation) with a CSP meta (`default-src none`; images only data:/blob: unless the host allows remote). Tested: event handlers, `<script>`, `javascript:` links and a tracking image do not execute/fetch.
- Limits: 5 MB, 250k nodes, depth 256 (configurable); EML parse capped at 25 MB, inline images at 5 MB.
- Test sending needs an adapter **and** a confirmation callback returning `true`; the SDK never sends on its own. Recipients validated (max 10).
- Source editor diagnostics tell the author what the sanitiser will remove before applying.
- Residual risk: same-origin sandbox lets the editor script access the iframe document by design; the content is inert but not isolated from the host's JS. Parser differentials between this sanitiser and a mail client are not eliminated; sanitised output should still be treated as untrusted by the receiving side.

## Phases 5–8 additions
- **Imports are untrusted input**: DOCX/XLSX are parsed by our own code with entry-count, uncompressed-size and compression-ratio limits (zip bombs), DOCTYPE/ENTITY refused (XXE/billion-laughs), no remote fetches (images only from embedded data or a host `resolveImage`), and all produced HTML goes through the same sanitiser as paste. A failed import leaves the document untouched.
- **Resource limits** (found by fuzzing): nesting depth capped at 100 before parsing (previously a 20k-deep `<div>` overflowed the stack), colspan/rowspan clamped and grid-budgeted (previously a hostile colspan exhausted memory).
- **Fuzzing**: fast-check generates tag soup, event handlers, `javascript:`/`data:` URLs, SVG/MathML/mXSS-style payloads, `@import`/`url()` CSS, malformed tables; invariants: no executable or remote-loading markup in `getHTML()` **or in the live DOM**, output stable on reload, never throws, document always structurally valid. This is evidence, not proof.
- **Server**: authentication mandatory (`authorize`, or explicit `insecureAllowAnonymous`), role checks, CORS allow-list + cross-origin write refusal, per-IP rate limits, body-size limits (413 with body discard), content sniffing allow-list for uploads (client MIME ignored), assets served `nosniff` with restrictive CSP, optimistic concurrency, WebSocket token via sub-protocol (never in the URL), no auto-reconnect after auth close codes, read-only peers cannot write.
- **PDF**: headless Chromium with JavaScript disabled and every network request aborted; verified with a canary server receiving zero hits.
- **Email test sends** need host-configured mailer, editor role and an explicit `x-confirm-send: yes`.
- **AI**: nothing is sent unless the host configures an adapter *and* the user approves each request via `confirm()`; only the selection (plus opt-in context) leaves the page, after the host `redact` hook; the provider key lives on the host backend (`POST /api/ai/complete` proxy provided); model output is sanitised and images stripped by default; applying a proposal is refused if the target text changed.
- **Presence**: collaborator names are rendered as text; colours validated against a strict pattern.
- Not covered: no third-party penetration test, no dependency-audit automation, no CSP for host pages (the host must set one).

## Capability tranche
- Math: KaTeX with `trust:false`, MathML output, 2,000-char cap; `\href{javascript:…}` produces no link (tested).
- Embeds: https only, no credentials in URLs, host allow-list, `preload=none`, no autoplay; sanitiser allow-list extended only with `video`, `audio`, `controls`, `preload` and `data-ue-*` markers.
- Imports: RTF parser is iterative with group-depth (200) and output-size limits and escapes everything it emits; PDF text is escaped and runs through the normal sanitiser; pdf.js runs with `isEvalSupported:false`.
- AI backends: provider key lives only in the server process; provider error bodies are never returned; requests are abortable and time-limited by the proxy.
- Storage adapters validate ids (`^[A-Za-z0-9_-]{1,64}$`) in every implementation; S3 requests are SigV4-signed with a payload hash.
- Review: comment text and suggestion data are rendered with `textContent`; permissions are a client-side safeguard, not an authorisation boundary.

## Legacy Office / PDF / regex additions
- OLE2, BIFF and WordDocument readers are bounds-checked and loop-bounded (sector chains, record counts, nesting ≤ 8, ccpText ≤ file size, cell budget); any non-`ConversionError` is converted; seeded fuzz tests enforce this. All extracted text is HTML-escaped; link targets must be http(s)/mailto/tel/# or are dropped (tested with a doc whose link was rewritten to `javascript:`). Output still passes the same sanitiser as paste.
- Find regex: see KNOWN_LIMITATIONS (heuristic guard, not a proof).
- PDF viewer: pdf.js with `isEvalSupported:false`; renders to canvas only; no scripts or forms executed. Font/CMap files are fetched only from URLs the embedding app configures.
