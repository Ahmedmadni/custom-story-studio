import { replayArtworkFrame, replayDurationMs, replayPositionAtTime, type ArtworkReplay } from "./artwork-replay";
import { sessionFrameAt, type SessionTimeline } from "./session-timeline";

export type PlaybackSource = ArtworkReplay | { order: "recorded-session"; total: number; timeline: SessionTimeline };

export function createSessionPlayback(timeline: SessionTimeline): PlaybackSource {
  if (!timeline.stopped) throw new Error("Stop recording before playback");
  return { order: "recorded-session", total: timeline.frames.length - 1, timeline };
}

export function playbackFrame(source: PlaybackSource, position: number) {
  if (source.order !== "recorded-session") return replayArtworkFrame(source, position);
  const index = Number.isFinite(position) ? Math.max(0, Math.min(source.total, Math.floor(position))) : 0;
  return source.timeline.frames[index].drawing;
}

export function playbackDuration(source: PlaybackSource) {
  return source.order === "recorded-session" ? (source.total ? Math.max(1, source.timeline.durationMs) : 0) : replayDurationMs(source);
}

export function playbackPositionAtTime(source: PlaybackSource, elapsedMs: number, durationMs: number) {
  if (source.order !== "recorded-session") return replayPositionAtTime(source, elapsedMs, durationMs);
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || !Number.isFinite(durationMs) || durationMs <= 0 || !source.total) return 0;
  if (elapsedMs >= durationMs) return source.total;
  const frame = sessionFrameAt(source.timeline, elapsedMs / durationMs * source.timeline.durationMs);
  return source.timeline.frames.indexOf(frame);
}

export function playbackTimeAtPosition(source: PlaybackSource, position: number) {
  if (!source.total) return 0;
  const index = Number.isFinite(position) ? Math.max(0, Math.min(source.total, Math.floor(position))) : 0;
  if (index === source.total) return playbackDuration(source);
  if (source.order === "recorded-session") return source.timeline.frames[index].atMs;
  return index / source.total * playbackDuration(source);
}
