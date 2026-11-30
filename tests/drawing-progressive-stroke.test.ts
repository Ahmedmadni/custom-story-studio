import { describe, expect, it } from "bun:test";
import { fromFlatHistory, appendLayerMark, updatePaintLayer } from "../src/features/games/drawing/layers";
import { timedAppend, strokePrefixAt } from "../src/features/games/drawing/progressive-stroke";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline } from "../src/features/games/drawing/session-timeline";
import { encodeSessionFile, decodeSessionFile } from "../src/features/games/drawing/session-file";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 10, curve: "rounded-v1",
  points: [[10,10],[20,20],[30,30]], pressures: [.2,.6,1] };
const timing = { layerId: "base", sampleTimes: [100, 150, 250] };

describe("progressive stroke timestamps", () => {
  it("returns a pressure-preserving prefix only after its recorded timestamp", () => {
    expect(strokePrefixAt(mark, timing.sampleTimes, 99)).toBeUndefined();
    expect(strokePrefixAt(mark, timing.sampleTimes, 100)?.points).toEqual([[10,10]]);
    const prefix = strokePrefixAt(mark, timing.sampleTimes, 200)!;
    expect(prefix.points).toEqual([[10,10],[20,20]]);
    expect(prefix.pressures).toEqual([.2,.6]);
    expect(prefix.curve).toBe("rounded-v1");
    expect(strokePrefixAt(mark, timing.sampleTimes, 250)).toBe(mark);
    expect(mark.points).toHaveLength(3);
  });
  it("accepts one append but rejects structural edits, invalid times and fill", () => {
    const base = fromFlatHistory([]);
    const next = appendLayerMark(base, mark);
    expect(timedAppend(base, next, timing, 0, 300)).toBe(mark);
    expect(timedAppend(base, next, { ...timing, sampleTimes: [100,99,250] }, 0, 300)).toBeNull();
    expect(timedAppend(base, next, { ...timing, sampleTimes: [100,150,301] }, 0, 300)).toBeNull();
    expect(timedAppend(base, next, { ...timing, sampleTimes: [100] }, 0, 300)).toBeNull();
    expect(timedAppend(base, next, timing, 110, 300)).toBeNull();
    expect(timedAppend(base, updatePaintLayer(next, "base", { opacity: .5 }), timing, 0, 300)).toBeNull();
    const fill: Mark = { tool: "fill", color: "#123456", size: 1, points: [[0,0]] };
    expect(timedAppend(base, appendLayerMark(base, fill), { layerId: "base", sampleTimes: [100] }, 0, 300)).toBeNull();
    expect(timedAppend(next, base, timing, 0, 300)).toBeNull();
  });
  it("retains timing across portable recording round trips and rejects corrupted timing", () => {
    let session = startSessionTimeline([], 1000);
    session = recordSessionFrame(session, [mark], 1300, timing);
    session = stopSessionTimeline(session, 1400);
    expect(session.frames[1].stroke).toEqual(timing);
    expect(session.frames[1].stroke?.sampleTimes).not.toBe(timing.sampleTimes);
    const raw = encodeSessionFile("blank", session);
    expect(decodeSessionFile(raw, "blank").frames[1].stroke).toEqual(timing);
    const corrupt = JSON.parse(raw);
    corrupt.frames[1].stroke.sampleTimes[1] = -1;
    expect(() => decodeSessionFile(JSON.stringify(corrupt), "blank")).toThrow();
    const invalid = recordSessionFrame(startSessionTimeline([], 0), [mark], 300, { ...timing, sampleTimes: [100] });
    expect(invalid.frames[1].stroke).toBeUndefined();
    expect(invalid.frames[1].drawing.layers[0].marks).toEqual([mark]);
  });
});
