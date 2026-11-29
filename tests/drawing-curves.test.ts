import { describe, expect, it } from "bun:test";
import { isMark, roundedStrokeSamples, smoothStroke, usesWholeStroke, type Mark, type Point } from "../src/features/games/drawing/paint";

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
