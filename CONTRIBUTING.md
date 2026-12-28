# Contributing

Tessa is a pnpm workspace. Use Node.js 22 or later and the pnpm version declared in `package.json`.

## Setup

```bash
pnpm install
pnpm dev
```

The playground runs at `http://localhost:5173/` unless Vite chooses another port.

## Checks

Run these before opening a pull request:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm build:packages
pnpm smoke:packages
```

Browser tests:

```bash
pnpm exec playwright install
pnpm test:e2e
```

## Guidelines

- Keep the public package name `@dev-usma-07/tessa` and the existing subpath exports.
- Preserve clipboard, sanitisation, toolbar, and framework adapter behaviour.
- Add or update tests for behaviour you change.
- Do not commit `dist/`, `node_modules/`, `.env` files, npm tokens, or packed tarballs.
- Do not publish to npm from a pull request. Release steps are in [docs/PACKAGING.md](docs/PACKAGING.md).

## Pull requests

Describe the user-visible change, the checks you ran, and any known limitation. The GitHub Actions workflow repeats the typecheck, lint, unit, build, smoke, and Playwright jobs. It does not publish packages.
