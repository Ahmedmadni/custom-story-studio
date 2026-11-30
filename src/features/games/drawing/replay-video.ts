import { replayArtworkFrame, replayDurationMs, replayPositionAtTime, type ArtworkReplay } from "./artwork-replay";
import { createLiveLayerRenderer } from "./live-layers";
import { PAPER, PAPER_HEIGHT } from "./paint";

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
  replay: ArtworkReplay;
  outline: Uint8Array;
  art: HTMLImageElement | null;
  speed: number;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
}): Promise<Blob> {
  if (!canExportReplayVideo() || !replay.total) throw new Error("Video export unavailable");
  if (signal.aborted || document.hidden) throw new DOMException("Cancelled", "AbortError");
  const duration = replayDurationMs(replay) / ([0.5, 1, 2].includes(speed) ? speed : 1);
  const hold = 800;
  const paint = document.createElement("canvas");
  const output = document.createElement("canvas");
  paint.width = output.width = PAPER;
  paint.height = output.height = PAPER_HEIGHT;
  const paintContext = paint.getContext("2d");
  const outputContext = output.getContext("2d");
  if (!paintContext || !outputContext) throw new Error("Video canvas unavailable");
  const renderer = createLiveLayerRenderer();
  let lastPosition = -1;
  function draw(position: number) {
    if (position !== lastPosition) {
      renderer.render(paintContext!, outline, replayArtworkFrame(replay, position));
      lastPosition = position;
    }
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
  try {
    draw(0);
    stream = output.captureStream(30);
    const mimeType = chooseReplayVideoMime(mime => MediaRecorder.isTypeSupported(mime));
    recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 3_000_000 });
    const activeRecorder = recorder;
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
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
      activeRecorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      activeRecorder.onerror = () => fail(new Error("Video encoder failed"));
      activeRecorder.onstop = () => {
        if (settled) return;
        if (!completed || signal.aborted || !chunks.length) {
          fail(new Error("Incomplete video recording"));
          return;
        }
        const blob = new Blob(chunks, { type: activeRecorder.mimeType || chunks[0].type || "video/webm" });
        if (!blob.size) { fail(new Error("Empty video")); return; }
        settled = true;
        resolve(blob);
      };
      const tick = (now: number) => {
        if (settled) return;
        start ??= now;
        const elapsed = now - start;
        try {
          if (now - lastDraw >= 1000 / 30 || elapsed >= duration + hold) {
            draw(replayPositionAtTime(replay, elapsed, duration));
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
    paint.width = output.width = 0;
  }
}
