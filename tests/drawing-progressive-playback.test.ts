import { describe, expect, it } from "bun:test";
import { fromFlatHistory, addPaintLayer, appendLayerMark } from "../src/features/games/drawing/layers";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline } from "../src/features/games/drawing/session-timeline";
import { createArtworkReplay } from "../src/features/games/drawing/artwork-replay";
import { createSessionPlayback } from "../src/features/games/drawing/playback-source";
import { progressivePlaybackFrame } from "../src/features/games/drawing/progressive-playback";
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
