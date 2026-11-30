import { describe, expect, it } from "bun:test";
import { chooseReplayVideoMime, replayVideoExtension } from "../src/features/games/drawing/replay-video";

describe("replay video formats", () => {
  it("prefers supported WebM codecs and falls back to MP4", () => {
    expect(chooseReplayVideoMime(() => true)).toBe("video/webm;codecs=vp9");
    expect(chooseReplayVideoMime(type => type === "video/webm;codecs=vp8")).toBe("video/webm;codecs=vp8");
    expect(chooseReplayVideoMime(type => type === "video/mp4")).toBe("video/mp4");
    expect(chooseReplayVideoMime(() => false)).toBeUndefined();
  });
  it("matches the extension to the actual recorded MIME", () => {
    expect(replayVideoExtension("video/mp4;codecs=avc1")).toBe("mp4");
    expect(replayVideoExtension("video/webm;codecs=vp9")).toBe("webm");
  });
});
