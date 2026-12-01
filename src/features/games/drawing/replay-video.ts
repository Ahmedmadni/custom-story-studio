import { playbackDuration, type PlaybackSource } from "./playback-source";
import { createPlaybackRenderer } from "./progressive-playback";
import { PAPER, PAPER_HEIGHT } from "./paint";

export const MAX_REPLAY_VIDEO_BYTES = 96 * 1024 * 1024;
const TARGET_VIDEO_BYTES = 72 * 1024 * 1024;
const VIDEO_HOLD_MS = 800;
export class ReplayVideoSizeError extends Error {
  constructor() {
    super("Video export exceeds memory budget");
    this.name = "ReplayVideoSizeError";
  }
}

/** Encoders can ignore the requested bitrate: keep a separate hard cap. */
export function planReplayVideo(durationMs: number, speed: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error("Invalid video duration");
  const duration = durationMs / ([0.5, 1, 2].includes(speed) ? speed : 1);
  const videoBitsPerSecond = Math.min(3_000_000, Math.floor(TARGET_VIDEO_BYTES * 8 * 1000 / (duration + VIDEO_HOLD_MS)));
  return { duration, hold: VIDEO_HOLD_MS, videoBitsPerSecond };
}

export function createReplayVideoChunks(maxBytes = MAX_REPLAY_VIDEO_BYTES) {
  const chunks: Blob[] = [];
  let bytes = 0;
  return {
    append(chunk: Blob) {
      if (!chunk.size) return;
      if (chunk.size > maxBytes - bytes) throw new ReplayVideoSizeError();
      chunks.push(chunk);
      bytes += chunk.size;
    },
    finish(mime: string) {
      if (!bytes) throw new Error("Empty video");
      return new Blob(chunks, { type: mime || chunks[0].type || "video/webm" });
    },
    clear() { chunks.length = 0; bytes = 0; },
  };
}

export function chooseReplayVideoMime(supported: (mime: string) => boolean): string | undefined {
  return ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find(supported);
}
export function canExportReplayVideo() {
  return typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function";
}
export function replayVideoExtension(mime: string) {
  return mime.toLowerCase().startsWith("video/mp4") ? "mp4" : "webm";
}

/** Record a reconstructed sequence locally, without touching the editor or storage. */
export async function exportReplayVideo({
  replay, outline, art, speed, signal, onProgress,
}: {
  replay: PlaybackSource;
  outline: Uint8Array;
  art: HTMLImageElement | null;
  speed: number;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
}): Promise<Blob> {
  if (!canExportReplayVideo() || !replay.total) throw new Error("Video export unavailable");
  if (signal.aborted || document.hidden) throw new DOMException("Cancelled", "AbortError");
  const { duration, hold, videoBitsPerSecond } = planReplayVideo(playbackDuration(replay), speed);
  const paint = document.createElement("canvas");
  const output = document.createElement("canvas");
  paint.width = output.width = PAPER;
  paint.height = output.height = PAPER_HEIGHT;
  const paintContext = paint.getContext("2d");
  const outputContext = output.getContext("2d");
  if (!paintContext || !outputContext) {
    paint.width = paint.height = output.width = output.height = 0;
    throw new Error("Video canvas unavailable");
  }
  const renderer = createPlaybackRenderer();
  function draw(elapsed: number) {
    renderer.time(paintContext!, outline, replay, elapsed, duration);
    outputContext!.globalCompositeOperation = "source-over";
    outputContext!.fillStyle = "#fff";
    outputContext!.fillRect(0, 0, PAPER, PAPER_HEIGHT);
    outputContext!.drawImage(paint, 0, 0);
    if (art) {
      outputContext!.globalCompositeOperation = "multiply";
      outputContext!.drawImage(art, 0, 0, PAPER, PAPER_HEIGHT);
    }
  }
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let frame = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let detach = () => {};
  const chunks = createReplayVideoChunks();
  try {
    draw(0);
    stream = output.captureStream(30);
    const mimeType = chooseReplayVideoMime(mime => MediaRecorder.isTypeSupported(mime));
    recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond });
    const activeRecorder = recorder;
    return await new Promise<Blob>((resolve, reject) => {
      let settled = false;
      let start: number | undefined;
      let lastDraw = -Infinity;
      let completed = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cancelAnimationFrame(frame);
        reject(error);
      };
      const abort = () => fail(new DOMException("Cancelled", "AbortError"));
      const visibility = () => { if (document.hidden) abort(); };
      signal.addEventListener("abort", abort, { once: true });
      document.addEventListener("visibilitychange", visibility);
      detach = () => {
        signal.removeEventListener("abort", abort);
        document.removeEventListener("visibilitychange", visibility);
        activeRecorder.ondataavailable = null;
        activeRecorder.onerror = null;
        activeRecorder.onstop = null;
      };
      activeRecorder.ondataavailable = event => {
        if (settled) return;
        try { chunks.append(event.data); } catch (error) { fail(error); }
      };
      activeRecorder.onerror = () => fail(new Error("Video encoder failed"));
      activeRecorder.onstop = () => {
        if (settled) return;
        if (!completed || signal.aborted) {
          fail(new Error("Incomplete video recording"));
          return;
        }
        try {
          const blob = chunks.finish(activeRecorder.mimeType);
          settled = true;
          resolve(blob);
        } catch (error) { fail(error); }
      };
      const tick = (now: number) => {
        if (settled) return;
        start ??= now;
        const elapsed = now - start;
        try {
          if (now - lastDraw >= 1000 / 30 || elapsed >= duration + hold) {
            draw(elapsed);
            lastDraw = now;
            onProgress(Math.min(1, elapsed / (duration + hold)));
          }
          if (elapsed >= duration + hold) {
            completed = true;
            activeRecorder.stop();
          } else frame = requestAnimationFrame(tick);
        } catch (error) { fail(error); }
      };
      try {
        if (signal.aborted || document.hidden) { abort(); return; }
        activeRecorder.start(250);
        timeout = setTimeout(() => fail(new Error("Video export timed out")), duration + hold + 15_000);
        frame = requestAnimationFrame(tick);
      } catch (error) { fail(error); }
    });
  } finally {
    cancelAnimationFrame(frame);
    if (timeout !== undefined) clearTimeout(timeout);
    detach();
    if (recorder && recorder.state !== "inactive") { try { recorder.stop(); } catch { /* already stopped */ } }
    stream?.getTracks().forEach(track => track.stop());
    renderer.reset();
    chunks.clear();
    paint.width = paint.height = output.width = output.height = 0;
  }
}
