// Publishes @dev-usma-07/tessa (the self-contained package) to npm; --all adds the split packages, in dependency order. Dry run by default.
// Usage: node scripts/publish-packages.mjs            (dry run, prints the order)
//        node scripts/publish-packages.mjs --publish  (really publishes; needs `npm login`; add --otp=123456 if you use 2FA)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = path.join(root, "dist", "packages");
const real = process.argv.includes("--publish"); const everything = process.argv.includes("--all");
const otp = process.argv.find((a) => a.startsWith("--otp="));
if (!fs.existsSync(base)) { console.error("Run `pnpm build:packages` first."); process.exit(1); }

const pkgs = new Map();
for (const d of fs.readdirSync(base)) { const pj = JSON.parse(fs.readFileSync(path.join(base, d, "package.json"), "utf8")); pkgs.set(pj.name, { dir: path.join(base, d), pj }); }
const order = [], seen = new Set();
const visit = (n) => { if (seen.has(n) || !pkgs.has(n)) return; seen.add(n); for (const dep of Object.keys(pkgs.get(n).pj.dependencies ?? {})) visit(dep); order.push(n); };
(everything ? [...pkgs.keys()].sort() : ["@dev-usma-07/tessa"]).forEach(visit);

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
if (real) { try { console.log("npm user:", execFileSync(npm, ["whoami"], { encoding: "utf8", shell: process.platform === "win32" }).trim()); } catch { console.error("Not logged in. Run `npm login` first."); process.exit(1); } }
for (const n of order) {
  const { dir, pj } = pkgs.get(n);
  let published = false;
  try { execFileSync(npm, ["view", `${n}@${pj.version}`, "version"], { stdio: "pipe", shell: process.platform === "win32" }); published = true; } catch { /* not published yet */ }
  if (published) { console.log(`skip ${n}@${pj.version} (already on npm)`); continue; }
  const args = ["publish", dir, "--access", "public", ...(otp ? [otp] : []), ...(real ? [] : ["--dry-run"])];
  console.log(`${real ? "publish" : "dry-run"} ${n}@${pj.version}`);
  execFileSync(npm, args, { stdio: "inherit", shell: process.platform === "win32" });
}
console.log(real ? "done" : "dry run complete — nothing was published");
