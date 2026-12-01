import type { LayeredDrawing } from "./layers";
import type { Mark } from "./paint";

/** Session-relative sample timestamps, one per committed point. */
export interface StrokeTiming {
  readonly layerId: string;
  readonly sampleTimes: readonly number[];
}

function sameLayer(a: LayeredDrawing["layers"][number], b: LayeredDrawing["layers"][number]) {
  return a.id === b.id && a.name === b.name && a.visible === b.visible &&
    a.opacity === b.opacity && !!a.locked === !!b.locked;
}

/** A progressive stroke is only valid for one append to an otherwise unchanged
 * layer stack. Never interpolate structural changes, undo, fill, or clear. */
export function timedAppend(previous: LayeredDrawing, next: LayeredDrawing, timing: StrokeTiming,
  previousAt: number, committedAt: number): Mark | null {
  if (!timing || typeof timing.layerId !== "string" || !Array.isArray(timing.sampleTimes) ||
      !Number.isFinite(previousAt) || !Number.isFinite(committedAt) || previousAt > committedAt ||
      previous.layers.length !== next.layers.length || next.activeLayerId !== timing.layerId) return null;
  let appended: Mark | null = null;
  for (let index = 0; index < previous.layers.length; index++) {
    const before = previous.layers[index];
    const after = next.layers[index];
    if (!sameLayer(before, after)) return null;
    const target = before.id === timing.layerId;
    if (after.marks.length !== before.marks.length + Number(target) ||
        !before.marks.every((mark, i) => mark === after.marks[i])) return null;
    if (target) {
      if (!before.visible || before.locked) return null;
      appended = after.marks[after.marks.length - 1];
    }
  }
  if (!appended || appended.tool === "fill" || appended.tool === "clear" ||
      timing.sampleTimes.length !== appended.points.length) return null;
  let last = previousAt;
  for (const at of timing.sampleTimes) {
    if (typeof at !== "number" || !Number.isFinite(at) || at < last || at > committedAt) return null;
    last = at;
  }
  return appended;
}

/** Reproduce the actual sampled prefix of a committed stroke. Use a draft
 * surface, never the history array, so playback cannot alter the drawing.
 * Pointer cancellation is represented by the absence of a committed stroke.
 */
export function strokeSampleCountAt(mark: Mark, times: readonly number[], elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || !times.length || times.length !== mark.points.length ||
      elapsedMs < times[0]) return 0;
  let low = 0;
  let high = times.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (times[mid] <= elapsedMs) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

export function strokePrefix(mark: Mark, count: number): Mark | undefined {
  if (!Number.isInteger(count) || count <= 0 || count > mark.points.length) return undefined;
  if (count === mark.points.length) return mark;
  return { ...mark, points: mark.points.slice(0, count),
    ...(mark.pressures ? { pressures: mark.pressures.slice(0, count) } : {}) };
}

export function strokePrefixAt(mark: Mark, times: readonly number[], elapsedMs: number): Mark | undefined {
  return strokePrefix(mark, strokeSampleCountAt(mark, times, elapsedMs));
}
