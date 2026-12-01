import { describe, expect, it } from "bun:test";
import { PAPER, PAPER_HEIGHT } from "../src/features/games/drawing/paint";
import { paperPoint, visitPointerSamples } from "../src/features/games/drawing/pointer";

describe("drawing pointer geometry", () => {
  const box = { left: 25, top: 50, width: 450, height: 600 };

  it("maps batched samples consistently on a zoomed or offset page", () => {
    const samples = [
      { clientX: 25, clientY: 50 },
      { clientX: 137.5, clientY: 200 },
      { clientX: 250, clientY: 350 },
    ];
    expect(samples.map((sample) => paperPoint(sample, box))).toEqual([
      [0, 0],
      [225, 300],
      [450, 600],
    ]);
    expect(paperPoint({ clientX: 475, clientY: 650 }, box)).toEqual([
      PAPER - 1,
      PAPER_HEIGHT - 1,
    ]);
  });

  it("clamps off-page samples to the printable bounds", () => {
    expect(paperPoint({ clientX: -20, clientY: 900 }, box)).toEqual([0, PAPER_HEIGHT - 1]);
    expect(paperPoint({ clientX: 900, clientY: -20 }, box)).toEqual([PAPER - 1, 0]);
  });

  it("rejects hidden or invalid canvas geometry instead of saving corrupt coordinates", () => {
    const sample = { clientX: 25, clientY: 50 };
    expect(paperPoint(sample, { ...box, width: 0 })).toBeNull();
    expect(paperPoint(sample, { ...box, height: -1 })).toBeNull();
    expect(paperPoint(sample, { ...box, left: Infinity })).toBeNull();
    expect(paperPoint({ ...sample, clientX: NaN }, box)).toBeNull();
  });
});

describe("coalesced pointer sample iteration", () => {
  it("visits browser samples in their original order and always includes the dispatched event", () => {
    const seen: number[] = [];
    const samples = [{ id: 1 }, { id: 2 }, { id: 3 }];
    visitPointerSamples(samples, { id: 4 }, sample => seen.push(sample.id));
    expect(seen).toEqual([1, 2, 3, 4]);
  });
  it("handles absent and empty coalesced lists without dropping the dispatched sample", () => {
    const seen: number[] = [];
    visitPointerSamples(undefined, 1, sample => seen.push(sample));
    visitPointerSamples([], 2, sample => seen.push(sample));
    expect(seen).toEqual([1, 2]);
  });
  it("does not mutate the browser-owned sample collection", () => {
    const samples = Object.freeze([{ x: 1 }, { x: 2 }]);
    const seen: number[] = [];
    visitPointerSamples(samples, { x: 3 }, sample => seen.push(sample.x));
    expect(seen).toEqual([1, 2, 3]);
    expect(samples).toEqual([{ x: 1 }, { x: 2 }]);
  });
});
