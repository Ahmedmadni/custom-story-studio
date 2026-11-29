import { describe, expect, it } from "bun:test";
import { PAPER, PAPER_HEIGHT } from "../src/features/games/drawing/paint";
import { paperPoint } from "../src/features/games/drawing/pointer";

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
