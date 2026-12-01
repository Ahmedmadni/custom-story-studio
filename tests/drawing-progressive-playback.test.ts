import { describe, expect, it } from "bun:test";
import { fromFlatHistory, addPaintLayer, appendLayerMark } from "../src/features/games/drawing/layers";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline } from "../src/features/games/drawing/session-timeline";
import { createArtworkReplay } from "../src/features/games/drawing/artwork-replay";
import { createSessionPlayback } from "../src/features/games/drawing/playback-source";
import { progressivePlaybackFrame, createPlaybackRenderer } from "../src/features/games/drawing/progressive-playback";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 10, curve: "rounded-v1",
  points: [[10,10],[20,20],[30,30]], pressures: [.2,.6,1] };

describe("progressive playback", () => {
  it("renders real sampled prefixes on isolated drafts and commits the exact final drawing", () => {
    const before = fromFlatHistory([]);
    const after = appendLayerMark(before, mark);
    let timeline = startSessionTimeline(before, 0);
    timeline = recordSessionFrame(timeline, after, 400, { layerId: "base", sampleTimes: [100,200,300] });
    const source = createSessionPlayback(stopSessionTimeline(timeline, 500));
    expect(progressivePlaybackFrame(source, 99, 500).draft).toBeUndefined();
    const partial = progressivePlaybackFrame(source, 200, 500);
    expect(partial.position).toBe(0);
    expect(partial.draft?.points).toEqual([[10,10],[20,20]]);
    expect(partial.draft?.pressures).toEqual([.2,.6]);
    expect(partial.drawing.layers[0].marks).toEqual([]);
    expect(progressivePlaybackFrame(source, 350, 500).draft).toBe(mark);
    const committed = progressivePlaybackFrame(source, 400, 500);
    expect(committed.draft).toBeUndefined();
    expect(committed.drawing).toEqual(after);
    expect(progressivePlaybackFrame(source, 500, 500).drawing).toEqual(after);
    expect(progressivePlaybackFrame(source, 100, 250).draft?.points.length).toBe(2);
  });
  it("targets the recorded layer even when selection changed without an edit", () => {
    const before = addPaintLayer(fromFlatHistory([]), "upper", "Upper");
    const after = appendLayerMark({ ...before, activeLayerId: "base" }, mark);
    let timeline = startSessionTimeline(before, 0);
    timeline = recordSessionFrame(timeline, after, 400, { layerId: "base", sampleTimes: [100,200,300] });
    const source = createSessionPlayback(stopSessionTimeline(timeline, 500));
    const partial = progressivePlaybackFrame(source, 200, 500);
    expect(partial.drawing.activeLayerId).toBe("base");
    expect(partial.draft?.points.length).toBe(2);
    expect(timeline.frames[0].drawing.activeLayerId).toBe("upper");
  });
  it("does not invent motion for legacy recordings, undo, or reconstructed playback", () => {
    let timeline = startSessionTimeline([], 0);
    timeline = recordSessionFrame(timeline, [mark], 400);
    timeline = recordSessionFrame(timeline, [], 800);
    const source = createSessionPlayback(stopSessionTimeline(timeline, 1000));
    expect(progressivePlaybackFrame(source, 200, 1000).draft).toBeUndefined();
    expect(progressivePlaybackFrame(source, 600, 1000).drawing.layers[0].marks).toEqual([mark]);
    expect(progressivePlaybackFrame(source, 800, 1000).drawing.layers[0].marks).toEqual([]);
    const reconstructed = createArtworkReplay([mark]);
    expect(progressivePlaybackFrame(reconstructed, 2000, 4000).draft).toBeUndefined();
    expect(progressivePlaybackFrame(reconstructed, 4000, 4000).drawing.layers[0].marks).toEqual([mark]);
  });
});

describe("allocation-free unchanged playback ticks", () => {
  it("copies long prefixes only when the visible frame changes and invalidates on seek, source, output and outline changes", () => {
    let copies = 0;
    const points: Mark["points"] = Array.from({ length: 1000 }, (_, i) => [i % 900, i]);
    const originalSlice = points.slice.bind(points);
    points.slice = (start, end) => { copies++; return originalSlice(start, end); };
    const long: Mark = { ...mark, points, pressures: Array.from({ length: points.length }, () => .5) };
    let timeline = startSessionTimeline([], 0);
    timeline = recordSessionFrame(timeline, [long], 20000, {
      layerId: "base", sampleTimes: points.map((_, i) => (i + 1) * 20),
    });
    timeline = stopSessionTimeline(timeline, 21000);
    const source = createSessionPlayback(timeline);
    const output = {} as CanvasRenderingContext2D;
    const outline = new Uint8Array();
    const drafts: (Mark | undefined)[] = [];
    let resets = 0;
    const renderer = createPlaybackRenderer({
      render(_output, _outline, _drawing, draft) { drafts.push(draft); },
      reset() { resets++; },
    });
    renderer.time(output, outline, source, 10000, 21000);
    expect(drafts[0]?.points.length).toBe(500);
    expect(copies).toBe(1);
    for (let i = 1; i < 20; i++) renderer.time(output, outline, source, 10000 + i, 21000);
    expect(copies).toBe(1);
    expect(drafts).toHaveLength(1);
    renderer.time(output, outline, source, 10020, 21000);
    expect(drafts.at(-1)?.points.length).toBe(501);
    expect(copies).toBe(2);
    renderer.position(output, outline, source, 0);
    expect(drafts.at(-1)).toBeUndefined();
    renderer.time(output, outline, source, 10000, 21000);
    expect(copies).toBe(3);
    const newOutput = {} as CanvasRenderingContext2D;
    renderer.time(newOutput, outline, source, 10000, 21000);
    const newOutline = new Uint8Array();
    renderer.time(newOutput, newOutline, source, 10000, 21000);
    const newSource = createSessionPlayback(timeline);
    renderer.time(newOutput, newOutline, newSource, 10000, 21000);
    expect(copies).toBe(6);
    renderer.reset();
    expect(resets).toBe(1);
    renderer.time(newOutput, newOutline, newSource, 10000, 21000);
    expect(copies).toBe(7);
    renderer.time(newOutput, newOutline, newSource, 21000, 21000);
    expect(drafts.at(-1)).toBeUndefined();
    expect(points.length).toBe(1000);
  });
  it("does not re-render a reconstructed frame when its position is unchanged", () => {
    const source = createArtworkReplay([mark]);
    const output = {} as CanvasRenderingContext2D;
    const outline = new Uint8Array();
    let renders = 0;
    const renderer = createPlaybackRenderer({ render() { renders++; }, reset() {} });
    renderer.position(output, outline, source, 0);
    renderer.position(output, outline, source, 0);
    expect(renders).toBe(1);
    renderer.position(output, outline, source, 1);
    expect(renders).toBe(2);
  });
});
