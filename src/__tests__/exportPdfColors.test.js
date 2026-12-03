import { describe, it, expect, vi } from "vitest";
import { replaceUnsupportedColorFuncs } from "../exportPdf.js";

describe("replaceUnsupportedColorFuncs", () => {
  it("replaces standalone oklch() values", () => {
    const resolver = vi.fn(() => "rgb(239, 68, 68)");
    const out = replaceUnsupportedColorFuncs("oklch(0.628 0.258 29.234)", resolver);
    expect(out).toBe("rgb(239, 68, 68)");
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith("oklch(0.628 0.258 29.234)");
  });

  it("replaces multiple unsupported functions inside compound CSS values like box-shadow", () => {
    const map = {
      "oklch(0 0 0 / 0.1)": "rgba(0, 0, 0, 0.1)",
      "oklab(0.5 0.1 -0.1)": "rgb(112, 95, 132)",
    };
    const out = replaceUnsupportedColorFuncs(
      "0 1px 2px oklch(0 0 0 / 0.1), 0 0 0 1px oklab(0.5 0.1 -0.1)",
      (expr) => map[expr] ?? null,
    );
    expect(out).toBe("0 1px 2px rgba(0, 0, 0, 0.1), 0 0 0 1px rgb(112, 95, 132)");
  });

  it("handles nested parentheses in color-mix() as a single expression", () => {
    const resolver = vi.fn(() => "rgba(0, 128, 170, 0.5)");
    const input = "color-mix(in oklab, oklch(0.5 0.1 200) 50%, transparent)";
    const out = replaceUnsupportedColorFuncs(input, resolver);
    expect(out).toBe("rgba(0, 128, 170, 0.5)");
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(input);
  });

  it("leaves expressions containing var() intact without corrupting CSS", () => {
    const resolver = vi.fn(() => "rgb(0, 0, 0)");
    const input = "color-mix(in oklab, var(--foo) 50%, transparent)";
    const out = replaceUnsupportedColorFuncs(input, resolver);
    expect(out).toBe(input);
    expect(resolver).not.toHaveBeenCalled();
  });

  it("returns plain rgb()/hex strings unchanged without invoking resolver", () => {
    const resolver = vi.fn(() => "rgb(1, 2, 3)");
    expect(replaceUnsupportedColorFuncs("rgb(15, 23, 42)", resolver)).toBe("rgb(15, 23, 42)");
    expect(replaceUnsupportedColorFuncs("#1e293b", resolver)).toBe("#1e293b");
    expect(resolver).not.toHaveBeenCalled();
  });
});
