import { fromFlatHistory, type LayeredDrawing } from "./layers";
import type { DrawingRecord } from "./layer-storage";
import type { Mark } from "./paint";
import { timedAppend, type StrokeTiming } from "./progressive-stroke";

export const SESSION_LIMITS = {
  durationMs: 300_000,
  events: 300,
  markReferences: 150_000,
  strokeSamples: 150_000,
  // Bound retained geometry and the worst single-frame replay workload.
  points: 250_000,
} as const;

export type RecordingStopReason = "manual" | "duration" | "events" | "memory";
export interface RecordedFrame {
  readonly atMs: number;
  readonly drawing: LayeredDrawing;
  readonly stroke?: StrokeTiming;
}
export interface SessionTimeline {
  readonly startedAt: number;
  readonly frames: readonly RecordedFrame[];
  readonly markReferences: number;
  readonly durationMs: number;
  readonly stopped: RecordingStopReason | null;
}

function countMarks(drawing: LayeredDrawing) {
  return drawing.layers.reduce((sum, layer) => sum + layer.marks.length, 0);
}

/** Count immutable marks once across history, but charge every occurrence
 * in a single frame. Reused snapshots are cheap; malicious repeated references
 * must not multiply the cost of rendering a long stroke without a bound. */
export function withinSessionPointBudget(drawings: Iterable<LayeredDrawing>): boolean {
  const seen = new Set<Mark>();
  let retained = 0;
  for (const drawing of drawings) {
    let framePoints = 0;
    for (const layer of drawing.layers) {
      for (const mark of layer.marks) {
        framePoints += mark.points.length;
        if (framePoints > SESSION_LIMITS.points) return false;
        if (!seen.has(mark)) {
          seen.add(mark);
          retained += mark.points.length;
          if (retained > SESSION_LIMITS.points) return false;
        }
      }
    }
  }
  return true;
}

function capture(record: DrawingRecord): LayeredDrawing {
  // Committed marks are immutable in the desk. Copy arrays and layer metadata
  // so a later edit or a flat-history push cannot change an earlier frame.
  if (Array.isArray(record)) return fromFlatHistory(record);
  return { ...record, layers: record.layers.map(layer => ({ ...layer, marks: [...layer.marks] })) };
}

export function startSessionTimeline(record: DrawingRecord, now: number): SessionTimeline {
  if (!Number.isFinite(now)) throw new Error("Invalid recording clock");
  const drawing = capture(record);
  const markReferences = countMarks(drawing);
  if (markReferences > SESSION_LIMITS.markReferences || !withinSessionPointBudget([drawing]))
    throw new Error("Drawing exceeds recording memory budget");
  return { startedAt: now, frames: [{ atMs: 0, drawing }], markReferences, durationMs: 0, stopped: null };
}

function elapsedAt(timeline: SessionTimeline, now: number) {
  if (!Number.isFinite(now)) throw new Error("Invalid recording clock");
  return Math.max(timeline.durationMs, now - timeline.startedAt);
}

export function stopSessionTimeline(timeline: SessionTimeline, now: number): SessionTimeline {
  if (timeline.stopped) return timeline;
  const elapsed = elapsedAt(timeline, now);
  return { ...timeline, durationMs: Math.min(elapsed, SESSION_LIMITS.durationMs),
    stopped: elapsed >= SESSION_LIMITS.durationMs ? "duration" : "manual" };
}

/** Call only after a committed edit, including undo/redo and layer edits.
 * A limit ends the recorded sequence explicitly; it never deletes earlier frames.
 * No wall clock timestamps, network calls or persistent storage are needed.
 */
export function recordSessionFrame(timeline: SessionTimeline, record: DrawingRecord, now: number, stroke?: StrokeTiming): SessionTimeline {
  if (timeline.stopped) return timeline;
  const elapsed = elapsedAt(timeline, now);
  if (elapsed > SESSION_LIMITS.durationMs)
    return { ...timeline, durationMs: SESSION_LIMITS.durationMs, stopped: "duration" };
  if (timeline.frames.length >= SESSION_LIMITS.events)
    return { ...timeline, stopped: "events" };
  const drawing = capture(record);
  const markReferences = timeline.markReferences + countMarks(drawing);
  if (markReferences > SESSION_LIMITS.markReferences ||
      !withinSessionPointBudget([...timeline.frames.map(frame => frame.drawing), drawing]))
    return { ...timeline, stopped: "memory" };
  const previous = timeline.frames[timeline.frames.length - 1];
  const sampleCount = timeline.frames.reduce((sum, frame) => sum + (frame.stroke?.sampleTimes.length ?? 0), 0);
  // Preserve the committed edit even when optional samples are absent, invalid,
  // or exceed their independent memory budget.
  const timing = stroke && sampleCount + stroke.sampleTimes.length <= SESSION_LIMITS.strokeSamples &&
    timedAppend(previous.drawing, drawing, stroke, previous.atMs, elapsed)
    ? { layerId: stroke.layerId, sampleTimes: [...stroke.sampleTimes] } : undefined;
  return {
    ...timeline,
    frames: [...timeline.frames, { atMs: elapsed, drawing, ...(timing ? { stroke: timing } : {}) }],
    markReferences,
    durationMs: elapsed,
    stopped: elapsed === SESSION_LIMITS.durationMs ? "duration" : null,
  };
}

/** Return the most recent committed state at the requested elapsed time.
 * Equal timestamps retain the real call order; before the first edit the
 * captured starting artwork remains visible.
 */
export function sessionFrameAt(timeline: SessionTimeline, elapsedMs: number): RecordedFrame {
  const time = Number.isFinite(elapsedMs) ? Math.max(0, Math.min(timeline.durationMs, elapsedMs)) : 0;
  let low = 0;
  let high = timeline.frames.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (timeline.frames[middle].atMs <= time) low = middle;
    else high = middle - 1;
  }
  return timeline.frames[low];
}
