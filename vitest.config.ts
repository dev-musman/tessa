import { defineConfig } from "vitest/config";
import path from "node:path";
import fs from "node:fs";
// realpath.native gives the canonical drive-letter case; with a lower-case "c:" Node would load a second copy of the same CJS file
const nm = (pkg: string, name: string) => fs.realpathSync.native(path.resolve(__dirname, "packages", pkg, "node_modules", name));
export default defineConfig({
  root: fs.realpathSync.native(__dirname),
  resolve: {
    alias: [
      // one physical copy of each UI framework (pnpm would otherwise give react-dom its own react)
      { find: /^react-dom(\/.*)?$/, replacement: nm("react", "react-dom") + "$1" },
      { find: /^react(\/.*)?$/, replacement: nm("react", "react") + "$1" },
      { find: /^vue$/, replacement: nm("vue", "vue") },
      { find: /^@dev-usma-07\/(.*)$/, replacement: path.resolve(__dirname, "packages/$1/src/index.ts") },
    ],
  },
  test: { server: { deps: { inline: [/prosemirror/, /dompurify/, /@codemirror/, /@lezer/, /style-mod/, /w3c-keyname/, /crelt/, /y-prosemirror/, /^yjs/, /lib0/, /y-protocols/] } }, environment: "jsdom", include: ["packages/*/test/**/*.test.ts"] },
});
