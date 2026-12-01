import { describe, expect, it } from "bun:test";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline, sessionFrameAt, withinSessionPointBudget, SESSION_LIMITS } from "../src/features/games/drawing/session-timeline";
import { addPaintLayer, appendLayerMark, fromFlatHistory, updatePaintLayer } from "../src/features/games/drawing/layers";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 10, points: [[10, 10]] };

describe("timestamped drawing session recording", () => {
  it("captures existing artwork, real edit times and undo/redo states", () => {
    const flat = [mark];
    let timeline = startSessionTimeline(flat, 1000);
    flat.push({ ...mark, color: "#abcdef" });
    timeline = recordSessionFrame(timeline, flat, 1250);
    flat.pop();
    timeline = recordSessionFrame(timeline, flat, 1750);
    flat.push({ ...mark, color: "#abcdef" });
    timeline = recordSessionFrame(timeline, flat, 2500);
    timeline = stopSessionTimeline(timeline, 3000);
    expect(timeline.frames.map(frame => frame.atMs)).toEqual([0,250,750,1500]);
    expect(timeline.durationMs).toBe(2000);
    expect(sessionFrameAt(timeline, 249).drawing.layers[0].marks).toEqual([mark]);
    expect(sessionFrameAt(timeline, 250).drawing.layers[0].marks).toHaveLength(2);
    expect(sessionFrameAt(timeline, 800).drawing.layers[0].marks).toEqual([mark]);
    expect(sessionFrameAt(timeline, 2000).drawing.layers[0].marks).toEqual(flat);
    expect(timeline.stopped).toBe("manual");
  });

  it("preserves inter-layer edits and visibility changes in their actual order", () => {
    const initial = fromFlatHistory([mark]);
    let timeline = startSessionTimeline(initial, 0);
    let drawing = addPaintLayer(initial, "top", "Details");
    timeline = recordSessionFrame(timeline, drawing, 100);
    drawing = appendLayerMark(drawing, mark);
    timeline = recordSessionFrame(timeline, drawing, 350);
    drawing = updatePaintLayer(drawing, "base", { visible: false });
    timeline = recordSessionFrame(timeline, drawing, 650);
    expect(sessionFrameAt(timeline, 100).drawing.layers[1].marks).toEqual([]);
    expect(sessionFrameAt(timeline, 350).drawing.layers[0].visible).toBe(true);
    expect(sessionFrameAt(timeline, 650).drawing.layers[0].visible).toBe(false);
    expect(timeline.frames[0].drawing.layers).toHaveLength(1);
  });

  it("keeps ordering for equal or regressing clock values", () => {
    let timeline = startSessionTimeline([], 100);
    timeline = recordSessionFrame(timeline, [mark], 200);
    timeline = recordSessionFrame(timeline, [], 180);
    expect(timeline.frames.map(frame => frame.atMs)).toEqual([0,100,100]);
    expect(sessionFrameAt(timeline, 99).drawing.layers[0].marks).toEqual([]);
    expect(sessionFrameAt(timeline, 100)).toBe(timeline.frames[2]);
    expect(sessionFrameAt(timeline, Infinity)).toBe(timeline.frames[0]);
    expect(() => startSessionTimeline([], NaN)).toThrow();
  });

  it("ends on the event budget without removing previous frames", () => {
    let timeline = startSessionTimeline([], 0);
    for (let i = 1; i < SESSION_LIMITS.events; i++) timeline = recordSessionFrame(timeline, [], i);
    const previous = timeline.frames;
    timeline = recordSessionFrame(timeline, [mark], SESSION_LIMITS.events);
    expect(timeline.frames).toBe(previous);
    expect(timeline.frames).toHaveLength(SESSION_LIMITS.events);
    expect(timeline.stopped).toBe("events");
    expect(recordSessionFrame(timeline, [mark], 500)).toBe(timeline);
  });

  it("bounds mark-array references and rejects oversized starting artwork", () => {
    const large = Array.from({ length: SESSION_LIMITS.markReferences / 2 + 1 }, () => mark);
    let timeline = startSessionTimeline(large, 0);
    timeline = recordSessionFrame(timeline, large, 1);
    expect(timeline.stopped).toBe("memory");
    expect(timeline.frames).toHaveLength(1);
    expect(() => startSessionTimeline([...large, ...large], 0)).toThrow();
  });

  it("stops at duration limit and retains the last complete frame", () => {
    let timeline = startSessionTimeline([], 0);
    timeline = recordSessionFrame(timeline, [mark], 100);
    timeline = recordSessionFrame(timeline, [], SESSION_LIMITS.durationMs + 1);
    expect(timeline.stopped).toBe("duration");
    expect(timeline.durationMs).toBe(SESSION_LIMITS.durationMs);
    expect(sessionFrameAt(timeline, timeline.durationMs).drawing.layers[0].marks).toEqual([mark]);
    expect(stopSessionTimeline(startSessionTimeline([], 0), SESSION_LIMITS.durationMs).stopped).toBe("duration");
  });
});

describe("session geometry resource budget", () => {
  const long: Mark = { ...mark, points: Array.from({ length: 20000 }, () => [10, 10] as [number, number]) };
  it("charges immutable marks once across history, even when they disappear and return", () => {
    const twelve = Array.from({ length: 12 }, () => ({ ...long }));
    let timeline = startSessionTimeline(twelve, 0);
    timeline = recordSessionFrame(timeline, [], 1);
    timeline = recordSessionFrame(timeline, twelve, 2);
    expect(timeline.stopped).toBeNull();
    const previous = timeline.frames;
    timeline = recordSessionFrame(timeline, [{ ...long }], 3);
    expect(timeline.stopped).toBe("memory");
    expect(timeline.frames).toBe(previous);
    expect(timeline.frames[2].drawing.layers[0].marks).toEqual(twelve);
  });
  it("rejects a single frame with repeated long references beyond its rendering budget", () => {
    const repeated = Array.from({ length: 13 }, () => long);
    expect(withinSessionPointBudget([fromFlatHistory(repeated)])).toBe(false);
    expect(() => startSessionTimeline(repeated, 0)).toThrow();
    expect(withinSessionPointBudget([fromFlatHistory(Array.from({ length: 12 }, () => long))])).toBe(true);
  });
  it("allows the exact point limit but stops before retaining extra geometry", () => {
    const atLimit: Mark[] = [
      ...Array.from({ length: 12 }, () => ({ ...long })),
      { ...long, points: long.points.slice(0, SESSION_LIMITS.points - 240000) },
    ];
    const initial = startSessionTimeline(atLimit, 0);
    expect(initial.stopped).toBeNull();
    const stopped = recordSessionFrame(initial, [...atLimit, mark], 1);
    expect(stopped.stopped).toBe("memory");
    expect(stopped.frames).toBe(initial.frames);
  });
});
