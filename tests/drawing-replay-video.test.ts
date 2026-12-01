import { describe, expect, it } from "bun:test";
import { chooseReplayVideoMime, replayVideoExtension, planReplayVideo, createReplayVideoChunks, MAX_REPLAY_VIDEO_BYTES, ReplayVideoSizeError } from "../src/features/games/drawing/replay-video";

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

describe("bounded local video encoding", () => {
  it("retains full bitrate for short videos and reduces it for the longest slow replay", () => {
    expect(planReplayVideo(4000, 1)).toEqual({ duration: 4000, hold: 800, videoBitsPerSecond: 3000000 });
    const plan = planReplayVideo(300000, 0.5);
    expect(plan.duration).toBe(600000);
    expect(plan.videoBitsPerSecond).toBeGreaterThan(0);
    expect(plan.videoBitsPerSecond).toBeLessThan(3000000);
    expect(plan.videoBitsPerSecond * (plan.duration + plan.hold) / 8000).toBeLessThan(MAX_REPLAY_VIDEO_BYTES);
    expect(planReplayVideo(300000, 2).videoBitsPerSecond).toBeGreaterThan(plan.videoBitsPerSecond);
    expect(planReplayVideo(4000, NaN).duration).toBe(4000);
    expect(() => planReplayVideo(Infinity, 1)).toThrow();
  });
  it("accepts exactly the cap and rejects an encoder chunk that would exceed it", async () => {
    const chunks = createReplayVideoChunks(6);
    chunks.append(new Blob([]));
    chunks.append(new Blob(["abc"], { type: "video/webm" }));
    expect(() => chunks.append(new Blob(["defg"]))).toThrow(ReplayVideoSizeError);
    chunks.append(new Blob(["def"]));
    const finished = chunks.finish("");
    expect(finished.size).toBe(6);
    expect(finished.type).toBe("video/webm");
    expect(await finished.text()).toBe("abcdef");
    chunks.clear();
    expect(() => chunks.finish("video/webm")).toThrow();
    expect(await finished.text()).toBe("abcdef");
  });
  it("rejects an oversized first chunk and can retry after clearing", () => {
    const chunks = createReplayVideoChunks(3);
    expect(() => chunks.append(new Blob(["1234"]))).toThrow(ReplayVideoSizeError);
    expect(() => chunks.finish("video/mp4")).toThrow();
    chunks.append(new Blob(["123"]));
    chunks.clear();
    chunks.append(new Blob(["4"]));
    expect(chunks.finish("video/mp4").size).toBe(1);
    expect(chunks.finish("video/mp4").type).toBe("video/mp4");
  });
});
