import { describe, expect, it } from "bun:test";
import { bristleTrack, isMark, roundedStrokeSamples, smoothStroke, usesWholeStroke, type Mark, type Point } from "../src/features/games/drawing/paint";

describe("rounded brush corners", () => {
  const points: Point[] = [[10, 10], [30, 10], [30, 30]];

  it("keeps the endpoints and limits the corner cut to three pixels", () => {
    const result = roundedStrokeSamples(points, [0.2, 0.8, 0.4]);
    expect(result.points).toEqual([[10, 10], [27, 10], [30, 13], [30, 30]]);
    expect(result.pressures?.[0]).toBe(0.2);
    expect(result.pressures?.[1]).toBeCloseTo(0.71);
    expect(result.pressures?.[2]).toBeCloseTo(0.74);
    expect(result.pressures?.[3]).toBe(0.4);
    expect(points).toEqual([[10, 10], [30, 10], [30, 30]]);
  });

  it("preserves taps, straight two-point marks and sharp reversals", () => {
    const tap: Point[] = [[5, 5]];
    const line: Point[] = [[5, 5], [8, 8]];
    const reverse: Point[] = [[5, 5], [20, 5], [5, 5]];
    expect(roundedStrokeSamples(tap).points).toEqual(tap);
    expect(roundedStrokeSamples(line).points).toEqual(line);
    expect(roundedStrokeSamples(reverse).points).toEqual(reverse);
  });

  it("accepts only the known curve version on compatible tools", () => {
    const mark: Mark = { tool: "marker", color: "#123456", size: 20, points };
    expect(isMark(mark)).toBe(true);
    expect(isMark({ ...mark, curve: "rounded-v1" })).toBe(true);
    expect(isMark({ ...mark, tool: "watercolor", curve: "rounded-v1" })).toBe(true);
    expect(isMark({ ...mark, curve: "unknown" })).toBe(false);
    expect(isMark({ ...mark, tool: "fill", curve: "rounded-v1" })).toBe(false);
  });

  it("uses a single opacity layer for new ink and pencil, preserving legacy rendering", () => {
    const mark: Mark = { tool: "ink", color: "#123456", size: 20, points, opacity: 0.5 };
    const recorded: { width: number; alpha: number }[] = [];
    const ctx = {
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke() {
        recorded.push({ width: this.lineWidth, alpha: this.globalAlpha });
      },
      lineWidth: 0,
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;
    expect(usesWholeStroke(mark)).toBe(false);
    const ink: Mark = { ...mark, curve: "rounded-v1" };
    const pencil: Mark = { ...ink, tool: "pencil" };
    expect(isMark(ink)).toBe(true);
    expect(isMark(pencil)).toBe(true);
    expect(usesWholeStroke(ink)).toBe(true);
    expect(usesWholeStroke(pencil)).toBe(true);
    smoothStroke(ctx, ink);
    smoothStroke(ctx, pencil);
    expect(recorded).toHaveLength(2);
    expect(recorded[0].width).toBeCloseTo(8.4);
    expect(recorded[0].alpha).toBeCloseTo(0.5);
    expect(recorded[1].width).toBeCloseTo(6.4);
    expect(recorded[1].alpha).toBeCloseTo(0.36);
    expect(usesWholeStroke({ ...mark, tool: "oil" })).toBe(false);
  });

  it("preserves wax tools as textured whole strokes only for new marks", () => {
    for (const tool of ["crayon", "colored-pencil", "oil"] as const) {
      const legacy: Mark = { tool, color: "#123456", size: 20, points };
      expect(usesWholeStroke(legacy)).toBe(false);
      const modern: Mark = { ...legacy, curve: "rounded-v1" };
      expect(isMark(modern)).toBe(true);
      expect(usesWholeStroke(modern)).toBe(true);
    }
  });

  it("keeps bristle tracks bounded and responsive to pressure", () => {
    const line: Point[] = [[10, 10], [30, 10], [50, 10]];
    expect(bristleTrack(line, 20, 0.3, [0, 0.5, 1])).toEqual([
      [10, 13], [30, 14.5], [50, 16],
    ]);
    expect(bristleTrack([[5, 5]], 20, 0.3)).toEqual([[5, 5]]);
    const reverse: Point[] = [[10, 10], [30, 10], [10, 10]];
    expect(bristleTrack(reverse, 20, 0.3)[1]).toEqual([30, 10]);
  });

  it("renders an oil base and three distinct highlight tracks without segment overlap", () => {
    const layers: { color: string; alpha: number; width: number }[] = [];
    const ctx = {
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke() {
        layers.push({ color: this.strokeStyle as string, alpha: this.globalAlpha, width: this.lineWidth });
      },
      lineWidth: 0,
      globalAlpha: 1,
      strokeStyle: "",
    } as unknown as CanvasRenderingContext2D;
    const mark: Mark = { tool: "oil", color: "#123456", size: 20, points, opacity: 0.5, curve: "rounded-v1" };
    smoothStroke(ctx, mark);
    expect(layers).toHaveLength(4);
    expect(layers[0].color).toBe("#123456");
    expect(layers[0].alpha).toBe(0.5);
    expect(layers[0].width).toBeCloseTo(23.2);
    for (const layer of layers.slice(1)) {
      expect(layer.color).not.toBe("#123456");
      expect(layer.alpha).toBeCloseTo(0.2);
      expect(layer.width).toBeCloseTo(1.1);
    }
  });

  it("feathers new soft brush strokes without changing legacy rendering or core opacity", () => {
    const layers: { width: number; alpha: number }[] = [];
    const ctx = {
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke() {
        layers.push({ width: this.lineWidth, alpha: this.globalAlpha });
      },
      lineWidth: 0,
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;
    const legacy: Mark = { tool: "brush", color: "#123456", size: 20, points, opacity: 0.5 };
    expect(isMark(legacy)).toBe(true);
    expect(usesWholeStroke(legacy)).toBe(false);
    const mark: Mark = { ...legacy, curve: "rounded-v1" };
    expect(isMark(mark)).toBe(true);
    expect(usesWholeStroke(mark)).toBe(true);
    smoothStroke(ctx, mark);
    expect(layers).toHaveLength(3);
    expect(layers[0].width).toBeCloseTo(20);
    expect(layers[1].width).toBeCloseTo(17.2);
    expect(layers[2].width).toBeCloseTo(13.2);
    expect(1 - layers.reduce((remaining, layer) => remaining * (1 - layer.alpha), 1)).toBeCloseTo(0.5);
  });

  it("keeps the Arabic nib angled and sweeps a single opacity layer for new marks", () => {
    const legacy: Mark = { tool: "calligraphy", color: "#123456", size: 20, points, opacity: 0.5 };
    expect(isMark(legacy)).toBe(true);
    expect(usesWholeStroke(legacy)).toBe(false);
    const modern: Mark = { ...legacy, curve: "rounded-v1" };
    expect(isMark(modern)).toBe(true);
    expect(usesWholeStroke(modern)).toBe(true);
    const transformed: Point[] = [];
    let angle = 0;
    let aspect = 1;
    let strokes = 0;
    const ctx = {
      save: () => {},
      restore: () => {},
      rotate: (value: number) => { angle = value; },
      scale: (x: number, y: number) => { expect(x).toBe(1); aspect = y; },
      beginPath: () => {},
      moveTo: (x: number, y: number) => transformed.push([x, y]),
      lineTo: (x: number, y: number) => transformed.push([x, y]),
      stroke() {
        strokes++;
        expect(this.lineWidth).toBe(20);
        expect(this.globalAlpha).toBe(0.5);
      },
      lineWidth: 0,
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;
    smoothStroke(ctx, modern);
    expect(angle).toBeCloseTo(-Math.PI / 5);
    expect(aspect).toBeCloseTo(0.24);
    expect(strokes).toBe(1);
    const expected = roundedStrokeSamples(points).points;
    expect(transformed).toHaveLength(expected.length);
    transformed.forEach(([x, y], index) => {
      expect(x * Math.cos(angle) - y * aspect * Math.sin(angle)).toBeCloseTo(expected[index][0]);
      expect(x * Math.sin(angle) + y * aspect * Math.cos(angle)).toBeCloseTo(expected[index][1]);
    });
    for (const nibAngle of [0, 45, 90]) {
      const adjusted = { ...modern, nibAngle };
      expect(isMark(adjusted)).toBe(true);
      transformed.length = 0;
      smoothStroke(ctx, adjusted);
      expect(angle).toBeCloseTo(-nibAngle * Math.PI / 180);
      transformed.forEach(([x, y], index) => {
        expect(x * Math.cos(angle) - y * aspect * Math.sin(angle)).toBeCloseTo(expected[index][0]);
        expect(x * Math.sin(angle) + y * aspect * Math.cos(angle)).toBeCloseTo(expected[index][1]);
      });
    }
    for (const nibAngle of [-1, 91, 45.5, NaN, Infinity, "45"]) {
      expect(isMark({ ...modern, nibAngle })).toBe(false);
    }
    expect(isMark({ ...legacy, nibAngle: 45 })).toBe(false);
    expect(isMark({ ...modern, tool: "brush", nibAngle: 45 })).toBe(false);
  });

  it("keeps legacy stroke paths unchanged and draws new corners in one pass", () => {
    const path: Point[] = [];
    let strokes = 0;
    const ctx = {
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: (x: number, y: number) => path.push([x, y]),
      lineTo: (x: number, y: number) => path.push([x, y]),
      stroke: () => { strokes++; },
    } as unknown as CanvasRenderingContext2D;
    const mark: Mark = { tool: "marker", color: "#123456", size: 20, points };
    smoothStroke(ctx, mark);
    expect(path).toEqual(points);
    expect(strokes).toBe(1);
    path.length = 0;
    smoothStroke(ctx, { ...mark, curve: "rounded-v1" });
    expect(path).toEqual([[10, 10], [27, 10], [30, 13], [30, 30]]);
    expect(strokes).toBe(2);
  });
});
