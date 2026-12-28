import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { IMAGE_EDITOR_STRINGS } from "../src";

describe("image editor strings", () => {
  it("every t(\"…\") literal in the editor source is listed for the i18n catalogue check", () => {
    const src = readFileSync(resolve(process.cwd(), "packages/ui/src/imageeditor.ts"), "utf8");
    const used = [...src.matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((k) => !IMAGE_EDITOR_STRINGS.includes(k))).toEqual([]);
  });
});
