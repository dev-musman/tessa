// Builds publishable packages into dist/packages/<name>/ : ESM (index.js), type declarations and a publish-ready package.json.
//   @dev-usma-07/tessa ("bundle": true) is self-contained: every internal package is compiled into it and only third-party libraries stay as dependencies.
//   The other @dev-usma-07/* packages are the same code split up.
// Usage: node scripts/build-packages.mjs [pkg ...]      Publish: see docs/PACKAGING.md
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist", "packages"); const typesTmp = path.join(root, "dist", ".types");
const SCOPE = "@dev-usma-07/";
const SKIP = new Set(["test-utils"]);                  // internal test helper, not shipped
const only = process.argv.slice(2);
const readPkg = (d) => JSON.parse(fs.readFileSync(path.join(root, "packages", d, "package.json"), "utf8"));
const all = fs.readdirSync(path.join(root, "packages")).filter((d) => fs.existsSync(path.join(root, "packages", d, "package.json")) && !SKIP.has(d));
const pkgs = all.filter((d) => !only.length || only.includes(d));
const versionOf = (d) => readPkg(d).version;
const nameToDir = (n) => n.slice(SCOPE.length);

fs.rmSync(path.join(root, "dist"), { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });

// 1. declarations for everything in one tsc run (honours the @dev-usma-07/* path aliases)
fs.writeFileSync(path.join(root, "tsconfig.build.json"), JSON.stringify({ extends: "./tsconfig.json", compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: "dist/.types", rootDir: ".", skipLibCheck: true }, include: all.map((d) => `packages/${d}/src`) }, null, 1));
try { execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" }); } finally { fs.rmSync(path.join(root, "tsconfig.build.json"), { force: true }); }

const rawCss = { name: "raw-css", setup(b) {
  b.onResolve({ filter: /\.css\?raw$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.replace(/\?raw$/, "")), namespace: "raw-css" }));
  b.onLoad({ filter: /.*/, namespace: "raw-css" }, (a) => ({ contents: `export default ${JSON.stringify(fs.readFileSync(a.path, "utf8"))}`, loader: "js" }));
} };
const common = (dir, entries, dest) => ({ entryPoints: Object.fromEntries(Object.entries(entries).map(([k, v]) => [k === "." ? "index" : k.slice(2), path.join(dir, v)])), outdir: dest, bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], target: "es2022", sourcemap: true, minify: false, logLevel: "warning", loader: { ".css": "text" } });
const manifestBase = (pj, d) => ({ name: pj.name, version: pj.version, description: pj.description ?? `${pj.name} — part of the Tessa SDK`, ...(pj.keywords ? { keywords: pj.keywords } : {}), license: pj.license ?? "Apache-2.0", type: "module", main: "./index.js", module: "./index.js", types: "./index.d.ts", repository: { type: "git", url: "git+https://github.com/dev-musman/tessa.git", directory: `packages/${d}` }, homepage: "https://github.com/dev-musman/tessa#readme", bugs: { url: "https://github.com/dev-musman/tessa/issues" }, engines: { node: ">=22" }, sideEffects: false });
function finish(d, dest, manifest) {
  for (const f of ["LICENSE", "NOTICE"]) fs.copyFileSync(path.join(root, f), path.join(dest, f));
  const own = path.join(root, "packages", d, "README.md"); fs.copyFileSync(fs.existsSync(own) ? own : path.join(root, "README.md"), path.join(dest, "README.md"));
  fs.writeFileSync(path.join(dest, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`built ${manifest.name}@${manifest.version} -> dist/packages/${d}`);
}

async function buildSplit(d) {
  const dir = path.join(root, "packages", d); const pj = readPkg(d); const dest = path.join(out, d);
  const deps = { ...pj.dependencies }; const peers = { ...pj.peerDependencies }; const peerMeta = pj.peerDependenciesMeta; const external = [...Object.keys(deps), ...Object.keys(peers), ...Object.keys(pj.optionalDependencies ?? {})];
  const entries = pj.entries ?? { ".": "src/index.ts" };
  await build({ ...common(dir, entries, dest), plugins: [rawCss], external: [...external, ...external.map((e) => e + "/*"), "node:*", "pdfjs-dist/*", "exceljs", "docx", "playwright-core", "@angular/*"] });
  fs.cpSync(path.join(typesTmp, "packages", d, "src"), dest, { recursive: true });
  // rewrite workspace:* to the real version; keep everything else as declared
  const fix = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v).startsWith("workspace:") ? `^${versionOf(nameToDir(k))}` : v]));
  finish(d, dest, { ...manifestBase(pj, d), exports: Object.fromEntries(Object.keys(entries).map((k) => [k, { types: `${k === "." ? "./index" : k}.d.ts`, import: `${k === "." ? "./index" : k}.js` }])), files: ["LICENSE", "NOTICE", "README.md", "*.js", "*.map", "*.d.ts", "**/*.d.ts"], dependencies: fix(deps), ...(Object.keys(peers).length ? { peerDependencies: fix(peers) } : {}), ...(peerMeta ? { peerDependenciesMeta: peerMeta } : {}), ...(pj.optionalDependencies ? { optionalDependencies: pj.optionalDependencies } : {}) });
}

// ---- the all-in-one package -----------------------------------------------------------------------------------------
const pkgName = (spec) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
/** Needed only by people who already have the framework, or (playwright-core) only for server-side PDF export. */
const OPTIONAL_PEER = (n) => ["react", "vue", "playwright-core"].includes(n) || n.startsWith("@angular/");

async function buildBundle(d) {
  const dir = path.join(root, "packages", d); const pj = readPkg(d); const dest = path.join(out, d);
  const used = new Set();
  const inline = { name: "inline-workspace", setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (a) => {
      if (a.kind === "entry-point" || path.isAbsolute(a.path)) return;
      if (a.path.startsWith(SCOPE)) return { path: path.join(root, "packages", nameToDir(a.path), "src", "index.ts"), sideEffects: false };
      if (!a.path.startsWith("node:")) used.add(pkgName(a.path));
      return { path: a.path, external: true };
    });
  } };
  // splitting: every entry point shares one copy of the editor (one ProseMirror schema), and Excel/Word/PDF code stays in chunks loaded on first use
  await build({ ...common(dir, pj.entries, dest), splitting: true, chunkNames: "chunks/[name]-[hash]", plugins: [rawCss, inline] });
  const react = path.join(dest, "react.js"); fs.writeFileSync(react, `"use client"; ${fs.readFileSync(react, "utf8")}`); // Next.js App Router

  // types: ship each package's declarations under types/<pkg>/ and point @dev-usma-07/x (and extensionless relative imports) at real files
  const types = path.join(dest, "types"); for (const p of all) fs.cpSync(path.join(typesTmp, "packages", p, "src"), path.join(types, p), { recursive: true });
  const rel = (from, to) => { const r = path.relative(path.dirname(from), to).replace(/\\/g, "/"); return r.startsWith(".") ? r : "./" + r; };
  for (const f of fs.readdirSync(types, { recursive: true }).map((x) => path.join(types, x)).filter((x) => x.endsWith(".d.ts"))) {
    const src = fs.readFileSync(f, "utf8").replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"']+)\2/g, (whole, pre, q, spec) => {
      if (spec.startsWith(SCOPE)) return `${pre}${q}${rel(f, path.join(types, nameToDir(spec), "index.js"))}${q}`;
      if (spec.startsWith(".")) { const base = path.resolve(path.dirname(f), spec); const hit = [".d.ts", "/index.d.ts"].find((e) => fs.existsSync(base + e)); if (hit) return `${pre}${q}${rel(f, base + hit.replace(".d.ts", ".js"))}${q}`; }
      if (!spec.startsWith(".") && !spec.startsWith("node:")) used.add(pkgName(spec));
      return whole;
    });
    fs.writeFileSync(f, src);
  }

  const declared = {}; const optional = {}; for (const p of all) { const j = readPkg(p); Object.assign(declared, j.peerDependencies, j.dependencies); Object.assign(optional, j.optionalDependencies); }
  const deps = {}, peers = {}, opt = {};
  for (const n of [...used].sort()) {
    if (n in optional) opt[n] = optional[n]; else if (!(n in declared)) throw new Error(`${n} is imported but not declared by any package`); else if (OPTIONAL_PEER(n)) peers[n] = declared[n]; else deps[n] = declared[n];
  }
  const typeFile = (k) => `./types/${d}/${k === "." ? "index" : k.slice(2)}.d.ts`;
  finish(d, dest, { ...manifestBase(pj, d), types: typeFile("."), exports: { ...Object.fromEntries(Object.keys(pj.entries).map((k) => [k, { types: typeFile(k), import: `${k === "." ? "./index" : k}.js`, default: `${k === "." ? "./index" : k}.js` }])), "./package.json": "./package.json" }, files: ["LICENSE", "NOTICE", "README.md", "*.js", "*.js.map", "chunks", "types"], dependencies: deps, optionalDependencies: opt, peerDependencies: peers, peerDependenciesMeta: Object.fromEntries(Object.keys(peers).map((k) => [k, { optional: true }])) });
  if (/@dev-usma-07\/(?!tessa")/.test(JSON.stringify({ deps, opt, peers }))) throw new Error("the bundle must not depend on internal packages");
}

for (const d of pkgs) await (readPkg(d).bundle ? buildBundle(d) : buildSplit(d));
for (const file of [path.join(out, "angular", "index.d.ts"), path.join(out, "tessa", "types", "angular", "index.d.ts")]) {
  if (!fs.existsSync(file)) continue;
  const dts = fs.readFileSync(file, "utf8");
  if (!/export declare class IpsEditorComponent/.test(dts) || !dts.includes("ɵcmp") || !/\btrue\b/.test(dts)) throw new Error(`${path.relative(root, file)} must declare IpsEditorComponent as a standalone Angular component`);
}
fs.rmSync(typesTmp, { recursive: true, force: true });
