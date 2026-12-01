import { playbackFrame, playbackPositionAtTime, type PlaybackSource } from "./playback-source";
import { strokePrefix, strokeSampleCountAt } from "./progressive-stroke";
import { createLiveLayerRenderer } from "./live-layers";
import type { Mark } from "./paint";

interface FrameDescriptor {
  position: number;
  sampleCount: number;
  mark?: Mark;
  layerId?: string;
}

/** Describe the frame without copying point arrays or building a raster snapshot. */
function describeFrame(source: PlaybackSource, elapsed: number, duration: number): FrameDescriptor {
  const position = playbackPositionAtTime(source, elapsed, duration);
  const committed = { position, sampleCount: 0 };
  if (source.order !== "recorded-session" || elapsed <= 0 || elapsed >= duration)
    return committed;
  const next = source.timeline.frames[position + 1];
  const timing = next?.stroke;
  if (!timing) return committed;
  const mark = next.drawing.layers.find(layer => layer.id === timing.layerId)?.marks.at(-1);
  if (!mark) return committed;
  const sampleCount = strokeSampleCountAt(mark, timing.sampleTimes, elapsed / duration * source.timeline.durationMs);
  return sampleCount ? { position, sampleCount, mark, layerId: timing.layerId } : committed;
}

function materializeFrame(source: PlaybackSource, frame: FrameDescriptor) {
  const { position, sampleCount, mark, layerId } = frame;
  const drawing = playbackFrame(source, position);
  const draft = mark && strokePrefix(mark, sampleCount);
  return {
    position,
    drawing: draft && layerId && drawing.activeLayerId !== layerId ? { ...drawing, activeLayerId: layerId } : drawing,
    draft,
    sampleCount,
  };
}

export function progressivePlaybackFrame(source: PlaybackSource, elapsed: number, duration: number) {
  return materializeFrame(source, describeFrame(source, elapsed, duration));
}

/** Share one rendering path between the viewer and encoder. Seeking uses exact
 * committed snapshots; timed playback uses isolated draft prefixes. Skip both
 * snapshot reconstruction and prefix copies on unchanged animation ticks. */
export function createPlaybackRenderer(renderer = createLiveLayerRenderer()) {
  let previousSource: PlaybackSource | undefined;
  let previousOutline: Uint8Array | undefined;
  let previousOutput: CanvasRenderingContext2D | undefined;
  let previousPosition = -1;
  let previousSampleCount = -1;
  function render(output: CanvasRenderingContext2D, outline: Uint8Array, source: PlaybackSource,
    descriptor: FrameDescriptor) {
    if (previousSource === source && previousOutline === outline && previousOutput === output &&
        previousPosition === descriptor.position && previousSampleCount === descriptor.sampleCount) return;
    const frame = materializeFrame(source, descriptor);
    renderer.render(output, outline, frame.drawing, frame.draft);
    previousSource = source;
    previousOutline = outline;
    previousOutput = output;
    previousPosition = descriptor.position;
    previousSampleCount = descriptor.sampleCount;
  }
  return {
    position(output: CanvasRenderingContext2D, outline: Uint8Array, source: PlaybackSource, position: number) {
      render(output, outline, source, { position, sampleCount: 0 });
    },
    time(output: CanvasRenderingContext2D, outline: Uint8Array, source: PlaybackSource, elapsed: number, duration: number) {
      const descriptor = describeFrame(source, elapsed, duration);
      render(output, outline, source, descriptor);
      return descriptor.position;
    },
    reset() {
      renderer.reset();
      previousSource = undefined;
      previousOutline = undefined;
      previousOutput = undefined;
      previousPosition = -1;
      previousSampleCount = -1;
    },
  };
}
