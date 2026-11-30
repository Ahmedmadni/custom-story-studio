import { playbackFrame, playbackPositionAtTime, type PlaybackSource } from "./playback-source";
import { strokePrefixAt } from "./progressive-stroke";
import { createLiveLayerRenderer } from "./live-layers";

export function progressivePlaybackFrame(source: PlaybackSource, elapsed: number, duration: number) {
  const position = playbackPositionAtTime(source, elapsed, duration);
  const drawing = playbackFrame(source, position);
  if (source.order !== "recorded-session" || elapsed <= 0 || elapsed >= duration)
    return { position, drawing, draft: undefined, sampleCount: 0 };
  const next = source.timeline.frames[position + 1];
  const timing = next?.stroke;
  if (!timing) return { position, drawing, draft: undefined, sampleCount: 0 };
  const layer = next.drawing.layers.find(layer => layer.id === timing.layerId);
  const mark = layer?.marks.at(-1);
  const draft = mark && strokePrefixAt(mark, timing.sampleTimes, elapsed / duration * source.timeline.durationMs);
  if (!draft) return { position, drawing, draft: undefined, sampleCount: 0 };
  return {
    position,
    drawing: drawing.activeLayerId === timing.layerId ? drawing : { ...drawing, activeLayerId: timing.layerId },
    draft,
    sampleCount: draft.points.length,
  };
}

/** Share one rendering path between the viewer and encoder. Seeking uses exact
 * committed snapshots; timed playback uses isolated draft prefixes. */
export function createPlaybackRenderer() {
  const renderer = createLiveLayerRenderer();
  let previousSource: PlaybackSource | undefined;
  let previousOutline: Uint8Array | undefined;
  let previousOutput: CanvasRenderingContext2D | undefined;
  let previousKey = "";
  function render(output: CanvasRenderingContext2D, outline: Uint8Array, source: PlaybackSource,
    frame: ReturnType<typeof progressivePlaybackFrame>) {
    const key = frame.position + ":" + frame.sampleCount;
    if (previousSource === source && previousOutline === outline && previousOutput === output && previousKey === key) return;
    renderer.render(output, outline, frame.drawing, frame.draft);
    previousSource = source;
    previousOutline = outline;
    previousOutput = output;
    previousKey = key;
  }
  return {
    position(output: CanvasRenderingContext2D, outline: Uint8Array, source: PlaybackSource, position: number) {
      render(output, outline, source, { position, drawing: playbackFrame(source, position), draft: undefined, sampleCount: 0 });
    },
    time(output: CanvasRenderingContext2D, outline: Uint8Array, source: PlaybackSource, elapsed: number, duration: number) {
      const frame = progressivePlaybackFrame(source, elapsed, duration);
      render(output, outline, source, frame);
      return frame.position;
    },
    reset() {
      renderer.reset();
      previousSource = undefined;
      previousOutline = undefined;
      previousOutput = undefined;
      previousKey = "";
    },
  };
}
