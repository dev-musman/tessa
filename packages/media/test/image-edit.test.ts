import { describe, it, expect } from "vitest";
import { applyFiltersToPixels, NO_FILTERS, FILTER_PRESETS, isIdentity, rectFromPoints, clampRect, constrainRatio, fitSize, outputType } from "../src/image-edit";

const px = (r: number, g: number, b: number, a = 255) => new Uint8ClampedArray([r, g, b, a]);
describe("image filters", () => {
  it("identity leaves pixels alone, and alpha is never touched", () => {
    const d = px(10, 20, 30, 77); applyFiltersToPixels(d, NO_FILTERS); expect([...d]).toEqual([10, 20, 30, 77]);
    const e = px(10, 20, 30, 77); applyFiltersToPixels(e, FILTER_PRESETS.Invert); expect(e[3]).toBe(77);
  });
  it("brightness, invert, grayscale, sepia behave", () => {
    const b = px(100, 100, 100); applyFiltersToPixels(b, { ...NO_FILTERS, brightness: 20 }); expect(b[0]).toBe(151);
    const i = px(0, 100, 255); applyFiltersToPixels(i, FILTER_PRESETS.Invert); expect([...i].slice(0, 3)).toEqual([255, 155, 0]);
    const g = px(255, 0, 0); applyFiltersToPixels(g, FILTER_PRESETS.Grayscale); expect(g[0]).toBe(g[1]); expect(g[1]).toBe(g[2]); expect(g[0]).toBe(76);
    const s = px(100, 100, 100); applyFiltersToPixels(s, FILTER_PRESETS.Sepia); expect(s[0]).toBeGreaterThan(s[1]); expect(s[1]).toBeGreaterThan(s[2]);
  });
  it("contrast pivots on mid-grey; saturation -100 is grey; extremes clamp", () => {
    const m = px(128, 128, 128); applyFiltersToPixels(m, { ...NO_FILTERS, contrast: 80 }); expect(m[0]).toBe(128);
    const hi = px(200, 200, 200); applyFiltersToPixels(hi, { ...NO_FILTERS, contrast: 80 }); expect(hi[0]).toBeGreaterThan(200);
    const s = px(200, 50, 50); applyFiltersToPixels(s, { ...NO_FILTERS, saturation: -100 }); expect(s[0]).toBe(s[1]);
    const c = px(250, 5, 5); applyFiltersToPixels(c, { ...NO_FILTERS, brightness: 100 }); expect(c[0]).toBe(255);
    const bad = px(1, 2, 3); applyFiltersToPixels(bad, { ...NO_FILTERS, brightness: NaN, contrast: Infinity }); expect([...bad].every((v) => v >= 0 && v <= 255)).toBe(true);
    expect(isIdentity(FILTER_PRESETS.None)).toBe(true); expect(isIdentity(FILTER_PRESETS.Sepia)).toBe(false);
  });
});
describe("geometry helpers", () => {
  it("rectFromPoints works in any drag direction", () => { expect(rectFromPoints(50, 40, 10, 5)).toEqual({ x: 10, y: 5, width: 40, height: 35 }); });
  it("clampRect keeps crops inside the image and rejects empty ones", () => {
    expect(clampRect({ x: -10, y: -10, width: 50, height: 50 }, 100, 80)).toEqual({ x: 0, y: 0, width: 40, height: 40 });
    expect(clampRect({ x: 90, y: 70, width: 50, height: 50 }, 100, 80)).toEqual({ x: 90, y: 70, width: 10, height: 10 });
    expect(clampRect({ x: 5, y: 5, width: 0.2, height: 40 }, 100, 80)).toBeNull(); expect(clampRect({ x: 200, y: 5, width: 10, height: 10 }, 100, 80)).toBeNull();
  });
  it("constrainRatio and fitSize", () => {
    const r = constrainRatio({ x: 0, y: 0, width: 100, height: 100 }, 2, 500, 500); expect(r.width / r.height).toBeCloseTo(2);
    expect(constrainRatio({ x: 0, y: 0, width: 10, height: 10 }, 0, 50, 50)).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    expect(fitSize(8000, 4000, 4000)).toEqual({ width: 4000, height: 2000, scale: 0.5 }); expect(fitSize(100, 50, 4000).scale).toBe(1);
  });
  it("outputType keeps jpeg/webp and turns everything else into png", () => {
    expect(outputType("image/jpeg").ext).toBe("jpg"); expect(outputType("image/webp").type).toBe("image/webp"); expect(outputType("image/gif").type).toBe("image/png");
  });
});
