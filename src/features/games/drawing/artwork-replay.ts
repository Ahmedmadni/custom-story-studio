import { fromFlatHistory, type LayeredDrawing } from "./layers";
import type { DrawingRecord } from "./layer-storage";

export interface ArtworkReplay {
  readonly drawing: LayeredDrawing;
  readonly total: number;
  readonly order: "saved-stroke-order" | "layer-stack-order";
  readonly counts: readonly number[];
}

/**
 * Reconstruct committed strokes, not an original screen recording.
 * Flat drawings retain their saved stroke order. Layered drawings retain
 * each layer's order, but do not store inter-layer chronology or timing.
 * Hidden and fully transparent layers remain in the snapshot, not the movie.
 */
export function createArtworkReplay(record: DrawingRecord): ArtworkReplay {
  const source = Array.isArray(record) ? fromFlatHistory(record) : record;
  const drawing: LayeredDrawing = {
    ...source,
    layers: source.layers.map(layer => ({
      ...layer,
      marks: [...layer.marks],
    })),
  };
  const counts = drawing.layers.map(layer =>
    layer.visible && layer.opacity > 0 ? layer.marks.length : 0);
  return {
    drawing, counts,
    total: counts.reduce((sum, count) => sum + count, 0),
    order: Array.isArray(record) ? "saved-stroke-order" : "layer-stack-order",
  };
}

/** Return one frame without mutating the document or storing every prefix. */
export function replayArtworkFrame(replay: ArtworkReplay, requested: number): LayeredDrawing {
  let remaining = Number.isFinite(requested)
    ? Math.max(0, Math.min(replay.total, Math.floor(requested))) : 0;
  return {
    ...replay.drawing,
    layers: replay.drawing.layers.map((layer, index) => {
      const count = replay.counts[index];
      if (!layer.visible || layer.opacity === 0) return layer;
      const length = Math.min(count, remaining);
      remaining -= length;
      return length === layer.marks.length ? layer : { ...layer, marks: layer.marks.slice(0, length) };
    }),
  };
}

/** Frame positions for a bounded-duration reconstruction; every saved mark
 * is rendered eventually, even if several marks share a presentation frame. */
export function replayPositionAtTime(replay: ArtworkReplay, elapsedMs: number, durationMs: number) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || replay.total === 0) return 0;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.min(replay.total, Math.floor(elapsedMs / durationMs * replay.total));
}

export function replayDurationMs(replay: ArtworkReplay) {
  if (replay.total === 0) return 0;
  return Math.min(60_000, Math.max(4_000, replay.total * 180));
}
