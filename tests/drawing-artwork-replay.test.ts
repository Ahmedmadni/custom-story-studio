import { describe, expect, it } from "bun:test";
import { createArtworkReplay, replayArtworkFrame, replayDurationMs, replayPositionAtTime } from "../src/features/games/drawing/artwork-replay";
import { addPaintLayer, appendLayerMark, fromFlatHistory, updatePaintLayer } from "../src/features/games/drawing/layers";
import type { Mark } from "../src/features/games/drawing/paint";

const ink: Mark = { tool: "ink", color: "#123456", size: 12, points: [[10, 10]] };
const erase: Mark = { ...ink, tool: "eraser" };
const clear: Mark = { tool: "clear", color: "#ffffff", size: 1, points: [[0, 0]] };

describe("read-only artwork reconstruction", () => {
  it("replays flat saved marks including erasure and clear in order", () => {
    const marks = [ink, erase, clear, ink];
    const replay = createArtworkReplay(marks);
    expect(replay.order).toBe("saved-stroke-order");
    expect(replay.total).toBe(4);
    for (let n = 0; n <= marks.length; n++) {
      expect(replayArtworkFrame(replay, n).layers[0].marks).toEqual(marks.slice(0, n));
    }
    expect(marks).toHaveLength(4);
  });

  it("reconstructs visible layers in stack order and retains invisible metadata", () => {
    let drawing = addPaintLayer(fromFlatHistory([ink]), "hidden", "Hidden");
    drawing = appendLayerMark(drawing, erase);
    drawing = updatePaintLayer(drawing, "hidden", { visible: false });
    drawing = addPaintLayer(drawing, "transparent", "Transparent");
    drawing = appendLayerMark(drawing, ink);
    drawing = updatePaintLayer(drawing, "transparent", { opacity: 0 });
    drawing = addPaintLayer(drawing, "top", "Top");
    drawing = appendLayerMark(drawing, ink);
    drawing = updatePaintLayer(drawing, "top", { opacity: 0.4 });
    const before = JSON.stringify(drawing);
    const replay = createArtworkReplay(drawing);
    expect(replay.order).toBe("layer-stack-order");
    expect(replay.total).toBe(2);
    expect(replayArtworkFrame(replay, 0).layers.map(layer => layer.marks.length)).toEqual([0, 1, 1, 0]);
    expect(replayArtworkFrame(replay, 1).layers.map(layer => layer.marks.length)).toEqual([1, 1, 1, 0]);
    expect(replayArtworkFrame(replay, 2)).toEqual(drawing);
    expect(JSON.stringify(drawing)).toBe(before);
  });

  it("clamps seeking and preserves the captured snapshot after source changes", () => {
    const marks = [ink, erase];
    const replay = createArtworkReplay(marks);
    marks.push(clear);
    for (const n of [-1, NaN, Infinity]) expect(replayArtworkFrame(replay, n).layers[0].marks).toEqual([]);
    expect(replayArtworkFrame(replay, 1.9).layers[0].marks).toEqual([ink]);
    expect(replayArtworkFrame(replay, 100).layers[0].marks).toEqual([ink, erase]);
  });

  it("bounds playback duration and reaches every final mark", () => {
    const empty = createArtworkReplay([]);
    expect(replayDurationMs(empty)).toBe(0);
    expect(replayPositionAtTime(empty, 1000, 4000)).toBe(0);
    const replay = createArtworkReplay(Array.from({ length: 1000 }, () => ink));
    const duration = replayDurationMs(replay);
    expect(duration).toBe(60000);
    expect(replayPositionAtTime(replay, duration / 2, duration)).toBe(500);
    expect(replayPositionAtTime(replay, duration, duration)).toBe(1000);
    expect(replayPositionAtTime(replay, duration * 2, duration)).toBe(1000);
    expect(replayPositionAtTime(replay, 100, 0)).toBe(0);
    expect(replayDurationMs(createArtworkReplay([ink]))).toBe(4000);
  });
});
