# Email compatibility matrix

**What this is:** rule-based findings from `validateEmail`. **What this is not:** a rendering test. No message has been rendered in a real client by this project. Treat "Supported" below as "the rule set expects it to survive", and test real sends.

| Feature | Gmail (web / Google accts) | Gmail app, non-Google accts | Outlook classic (Word) | New Outlook / OWA | Apple Mail / iOS | Yahoo |
|---|---|---|---|---|---|---|
| Inline `style` | Supported subset | Supported | Partial (see props) | Supported | Supported | Supported |
| `<style>` in `<head>` | Supported; 16,384-char limit; invalid CSS discards the block | **Removed** | Partial | Supported | Supported | Supported |
| `<style>` in `<body>` | Removed | Removed | Partial | — | Supported | — |
| `@media` | `all`/`screen`, width/orientation/resolution features; `not` and range syntax discard the block | Removed | Ignored | Supported | Supported | — |
| `@font-face` / `@import` / `<link>` | Removed | Removed | Not supported | — | `@font-face` ok | — |
| `position`, flex, grid, gap, `box-shadow`, `transform`, `transition`, custom properties | Removed | Removed | Ignored (flagged) | — | Supported | — |
| Space-separated colour fns (`rgb(0 0 0 / 50%)`, `oklch`) | Unsupported (in `<style>`: block discarded) | — | — | — | Supported | — |
| `max-width`, `border-radius`, `opacity`, `object-fit` | Supported | Supported | Ignored (flagged) | — | Supported | — |
| CSS background images on non-table elements | Supported (url only in `background`/`background-image`) | — | Need VML fallback (flagged) | — | Supported | — |
| `data:` images | Not displayed (flagged) | — | — | — | — | — |
| VML / conditional comments | Ignored (comments) | Ignored | Used | Ignored | Ignored | Ignored |

Source of each column: see `PROFILES[*].basis` in `packages/email/src/profiles.ts`. Gmail = Google's published documentation (fetched during development); classic Outlook = widely published knowledge, unverified; other columns have **generic checks only** (relative URLs, missing alt, missing image width, fixed width > 700px, charset, remote images, tracking pixels).

Universal findings: relative image/link URLs (error), missing `alt`, tables without `role="presentation"`, missing charset, remote images (info: often blocked until allowed), 1×1 images (info: looks like tracking).
