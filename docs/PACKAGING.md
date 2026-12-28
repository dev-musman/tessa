# Packaging and release

`@dev-usma-07/tessa` is the package to install and release. `pnpm build:packages` compiles the internal workspace packages into it. Third-party libraries stay as dependencies. The split `@dev-usma-07/*` packages remain in the workspace; they are published only with `--all`.

The repository development version is `packages/tessa/package.json`. The published version is whatever `npm view @dev-usma-07/tessa version` returns. Those two values should match after a successful release. Do not raise the version unless you are preparing a new release.

## Commands

These scripts exist in the root `package.json`:

| Command | What it does |
| --- | --- |
| `pnpm install` | Install workspace dependencies |
| `pnpm typecheck` | Type-check the workspace |
| `pnpm lint` | Lint the workspace |
| `pnpm test` | Run unit and integration tests |
| `pnpm build` | Build the playground |
| `pnpm build:packages` | Write publish-ready bundles to `dist/packages/` |
| `pnpm smoke:packages` | Pack `@dev-usma-07/tessa`, install it in a clean project, and exercise Node imports, types, a React production build, a Vue production build, and Chromium editing |
| `pnpm smoke:angular` | Pack `@dev-usma-07/tessa` into a clean Angular app and run `ng build --configuration production` |
| `pnpm smoke:packages -- --registry` | Run the same smoke test against the version currently on npm |
| `pnpm publish:packages` | Dry-run publish of `@dev-usma-07/tessa` |
| `node scripts/publish-packages.mjs --publish` | Publish `@dev-usma-07/tessa` |

`pnpm publish:packages -- --publish` is the same real publish as the `node scripts/publish-packages.mjs --publish` form.

## Safe release workflow

1. Review the working tree. Do not release with unrelated local changes.
2. Confirm the version in `packages/tessa/package.json` and the matching `CHANGELOG.md` section.
3. Run `pnpm install`, `pnpm typecheck`, `pnpm lint`, and `pnpm test`.
4. Run `pnpm build:packages`.
5. Inspect `dist/packages/tessa/package.json`: name, version, `exports`, dependencies, and peer dependencies. Confirm there is no `workspace:*` left and no dependency on other `@dev-usma-07/*` packages.
6. Run `pnpm smoke:packages`.
7. Run `pnpm publish:packages` and read the dry-run output. Nothing is uploaded.
8. Publish only when that release is approved: `npm login`, then `node scripts/publish-packages.mjs --publish`. Add `--otp=<code>` if the account uses two-factor authentication.
9. Verify with `npm view @dev-usma-07/tessa version` and `pnpm smoke:packages -- --registry`.
10. Install the published version in a clean consumer app before announcing the release.

You need publish rights for the `@dev-usma-07` npm scope. The publish script checks `npm whoami` and skips a version that is already on npm. CI does not publish.

To publish the split packages as well, raise each `packages/*/package.json` version first, then add `--all`. Most applications should keep using `@dev-usma-07/tessa` only.

## Notes

- `pnpm build:packages` writes ESM, source maps, `.d.ts` files, and a publish-ready `package.json` under `dist/packages/<name>/`.
- Optional heavy libraries load on demand: `docx`, `exceljs`, and `pdfjs-dist`. Browser PDF import still needs `configurePdfImport({ workerSrc })`.
- `@dev-usma-07/tessa/server` uses `node:sqlite` only if you call `createSqliteStorage`. That API needs Node 22.5 or later.
- GitHub Actions (`.github/workflows/ci.yml`) run typecheck, lint, unit tests, playground build, package build, smoke, and Playwright. The workflow does not publish to npm.
