import { describe, expect, it } from "bun:test";
import { createSessionPlayback, playbackDuration, playbackFrame, playbackPositionAtTime, playbackTimeAtPosition } from "../src/features/games/drawing/playback-source";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline } from "../src/features/games/drawing/session-timeline";
import { createArtworkReplay } from "../src/features/games/drawing/artwork-replay";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 10, points: [[10,10]] };

describe("common playback source", () => {
  it("uses real timestamps and preserves the last frame through the end of a recording", () => {
    let timeline = startSessionTimeline([], 1000);
    timeline = recordSessionFrame(timeline, [mark], 1500);
    timeline = recordSessionFrame(timeline, [], 2500);
    timeline = recordSessionFrame(timeline, [mark], 3000);
    expect(() => createSessionPlayback(timeline)).toThrow();
    const source = createSessionPlayback(stopSessionTimeline(timeline, 4000));
    expect(source.total).toBe(3);
    expect(playbackDuration(source)).toBe(3000);
    expect(playbackPositionAtTime(source, 499, 3000)).toBe(0);
    expect(playbackPositionAtTime(source, 500, 3000)).toBe(1);
    expect(playbackPositionAtTime(source, 750, 1500)).toBe(2);
    expect(playbackPositionAtTime(source, 1499, 1500)).toBe(3);
    expect(playbackTimeAtPosition(source, 2)).toBe(1500);
    expect(playbackFrame(source, 2).layers[0].marks).toEqual([]);
    expect(playbackFrame(source, 3).layers[0].marks).toEqual([mark]);
  });
  it("keeps existing reconstructed playback behavior", () => {
    const source = createArtworkReplay([mark, mark]);
    expect(playbackDuration(source)).toBe(4000);
    expect(playbackPositionAtTime(source, 2000, 4000)).toBe(1);
    expect(playbackTimeAtPosition(source, 1)).toBe(2000);
    expect(playbackFrame(source, 1).layers[0].marks).toEqual([mark]);
  });
});
