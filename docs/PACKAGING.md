# Packaging and release

**`@dev-usma-07/tessa` is the package to install and release.** It is self-contained: `build:packages` compiles every internal package into it (shared chunks, Excel/Word/PDF code loaded on demand), and only third-party libraries remain as dependencies. To release: raise `version` in `packages/tessa/package.json`, `pnpm build:packages`, `pnpm smoke:packages`, `pnpm publish:packages` (dry run), then `node scripts/publish-packages.mjs --publish` (add `--otp=<code>` for 2FA). The split `@dev-usma-07/*` packages are only published with `--all`; raise their versions first.

- `pnpm build:packages` bundles each `@dev-usma-07/*` package to `dist/packages/<name>/` (ESM `index.js` + source map, `.d.ts`, publish-ready `package.json` with `workspace:*` replaced by real versions). Third-party dependencies stay external.
- `pnpm smoke:packages` installs the packed `tessa` tarball into an empty project, loads every entry point in Node, type-checks against it, builds a Vite + React app and drives Excel import/edit/export in Chromium. `--registry` runs the same against the version on npm.
- Publish a package: `npm publish dist/packages/<name> --access public` (dependencies first: schema, sanitization, … core, ui, extras). Versions come from each `packages/*/package.json`; license is Apache-2.0 (`LICENSE` and `NOTICE` ship in every package).
- CI (`.github/workflows/ci.yml`): typecheck, lint, unit tests, playground build, package build + smoke, then Playwright on Chromium/Firefox/WebKit. **The workflow file has not been executed on GitHub from this environment.**
- Optional heavy dependencies are loaded on demand: `docx` (DOCX export), `exceljs` (XLSX), `pdfjs-dist` (PDF import — browsers must call `configurePdfImport({ workerSrc })`).
- `@dev-usma-07/server` uses `node:sqlite` (Node ≥ 22.5) only if you call `createSqliteStorage`.

- Publish the split packages too, in dependency order (add `--all`): `npm login`, `pnpm build:packages`, `pnpm publish:packages` (dry run), then `pnpm publish:packages -- --publish` (add `--otp=<code>` if your account uses 2FA). Versions already on npm are skipped.
