import { describe, expect, it } from "bun:test";
import { colorPlanePoint } from "../src/features/games/drawing/color-plane";

describe("color mixer geometry", () => {
  const box = { left: 20, top: 30, width: 100, height: 200 };
  it("maps physical coordinates to saturation and brightness", () => {
    expect(colorPlanePoint(20, 30, box)).toEqual({ saturation: 0, value: 1 });
    expect(colorPlanePoint(70, 130, box)).toEqual({ saturation: 0.5, value: 0.5 });
    expect(colorPlanePoint(120, 230, box)).toEqual({ saturation: 1, value: 0 });
  });
  it("clamps captured pointers outside the mixer", () => {
    expect(colorPlanePoint(-100, 500, box)).toEqual({ saturation: 0, value: 0 });
    expect(colorPlanePoint(500, -100, box)).toEqual({ saturation: 1, value: 1 });
  });
  it("rejects invalid geometry and prevents invalid color values", () => {
    expect(colorPlanePoint(20, 30, { ...box, width: 0 })).toBeNull();
    expect(colorPlanePoint(20, 30, { ...box, height: -1 })).toBeNull();
    expect(colorPlanePoint(NaN, 30, box)).toBeNull();
    expect(colorPlanePoint(20, 30, { ...box, left: Infinity })).toBeNull();
  });
});
