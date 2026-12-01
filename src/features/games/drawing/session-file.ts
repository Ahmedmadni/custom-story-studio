import { isLayeredDrawing, MAX_PAINT_LAYERS, type LayeredDrawing, type PaintLayer } from "./layers";
import { isMark, type Mark } from "./paint";
import { timedAppend, type StrokeTiming } from "./progressive-stroke";
import { SESSION_LIMITS, withinSessionPointBudget, type RecordedFrame, type RecordingStopReason, type SessionTimeline } from "./session-timeline";

export const MAX_SESSION_FILE_BYTES = 10 * 1024 * 1024;
type EncodedLayer = Omit<PaintLayer, "marks"> & { marks: number[] };
interface EncodedFrame {
  atMs: number;
  activeLayerId: string;
  layers: EncodedLayer[];
  stroke?: StrokeTiming;
}
const reasons: readonly RecordingStopReason[] = ["manual", "duration", "events", "memory"];
const validSheet = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9_-]{1,100}$/i.test(id);
const invalid = () => new Error("Invalid drawing session file");
function checkSize(raw: string) {
  if (raw.length > MAX_SESSION_FILE_BYTES || new TextEncoder().encode(raw).length > MAX_SESSION_FILE_BYTES)
    throw new Error("Drawing session file exceeds size limit");
}

/** Keep only fields understood by the renderer. Unknown imported metadata must
 * not be retained or copied into another exported file. */
function canonicalMark(mark: Mark): Mark {
  return { tool: mark.tool, color: mark.color, size: mark.size, points: mark.points,
    ...(mark.opacity === undefined ? {} : { opacity: mark.opacity }),
    ...(mark.pressures === undefined ? {} : { pressures: mark.pressures }),
    ...(mark.curve === undefined ? {} : { curve: mark.curve }),
    ...(mark.nibAngle === undefined ? {} : { nibAngle: mark.nibAngle }),
    ...(mark.tolerance === undefined ? {} : { tolerance: mark.tolerance }),
    ...(mark.fillMode === undefined ? {} : { fillMode: mark.fillMode }) };
}
function canonicalTiming(stroke: StrokeTiming): StrokeTiming {
  return { layerId: stroke.layerId, sampleTimes: stroke.sampleTimes };
}
function boundedJsonParts() {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let bytes = 0;
  return {
    append(part: string) {
      if (part.length > MAX_SESSION_FILE_BYTES - bytes) throw invalid();
      bytes += encoder.encode(part).length;
      if (bytes > MAX_SESSION_FILE_BYTES) throw invalid();
      parts.push(part);
    },
    finish() { return parts.join(""); },
  };
}

/** Store each immutable committed mark once; frame arrays contain references.
 * Deliberately exclude the device clock origin and all unrelated preferences.
 */
export function encodeSessionFile(sheetId: string, timeline: SessionTimeline): string {
  if (!validSheet(sheetId) || !timeline.stopped || !withinSessionPointBudget(timeline.frames.map(frame => frame.drawing))) throw invalid();
  const marks: Mark[] = [];
  const indices = new Map<Mark, number>();
  let references = 0;
  let samples = 0;
  if (!timeline.frames.length || timeline.frames.length > SESSION_LIMITS.events) throw invalid();
  if (!Number.isFinite(timeline.durationMs) || timeline.durationMs < 0 ||
      timeline.durationMs > SESSION_LIMITS.durationMs || !reasons.includes(timeline.stopped)) throw invalid();
  let previous: RecordedFrame | undefined;
  for (const frame of timeline.frames) {
    if (!Number.isFinite(frame.atMs) || frame.atMs < (previous?.atMs ?? 0) ||
        frame.atMs > timeline.durationMs || (!previous && frame.atMs !== 0) ||
        !isLayeredDrawing({ ...frame.drawing, layers: frame.drawing.layers.map(layer => ({ ...layer, marks: [] })) }))
      throw invalid();
    if (frame.stroke && (!previous || !timedAppend(previous.drawing, frame.drawing, frame.stroke, previous.atMs, frame.atMs)))
      throw invalid();
    previous = frame;
  }
  const frames = timeline.frames.map(({ atMs, drawing, stroke }): EncodedFrame => ({
    atMs, activeLayerId: drawing.activeLayerId,
    ...(stroke ? { stroke: canonicalTiming(stroke) } : {}),
    layers: drawing.layers.map(layer => ({
      id: layer.id, name: layer.name, opacity: layer.opacity, visible: layer.visible,
      ...(layer.locked === undefined ? {} : { locked: layer.locked }),
      marks: layer.marks.map(mark => {
        if (++references > SESSION_LIMITS.markReferences) throw invalid();
        let index = indices.get(mark);
        if (index === undefined) {
          index = marks.length;
          if (!isMark(mark)) throw invalid();
          marks.push(canonicalMark(mark));
          indices.set(mark, index);
        }
        return index;
      }),
    })),
  }));
  // Serialize one bounded mark or frame at a time, stopping before joining
  // a string larger than the byte limit (including non-ASCII layer names).
  const output = boundedJsonParts();
  const header = JSON.stringify({ app: "kidzy-drawing-session", version: 1, sheetId,
    durationMs: timeline.durationMs, stopped: timeline.stopped });
  output.append(header.slice(0, -1) + ',"marks":[');
  for (let i = 0; i < marks.length; i++) {
    if (i) output.append(",");
    output.append(JSON.stringify(marks[i]));
  }
  output.append('],"frames":[');
  for (let i = 0; i < frames.length; i++) {
    if (i) output.append(",");
    samples += frames[i].stroke?.sampleTimes.length ?? 0;
    if (samples > SESSION_LIMITS.strokeSamples) throw invalid();
    output.append(JSON.stringify(frames[i]));
  }
  output.append("]}");
  return output.finish();
}

/** Validate before allocating reconstructed histories. Never write to storage.
 * Validate marks once, then validate layer metadata and numeric references.
 */
export function decodeSessionFile(raw: string, expectedSheetId: string): SessionTimeline {
  checkSize(raw);
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") throw invalid();
  const value = parsed as Record<string, unknown>;
  if (value.app !== "kidzy-drawing-session" || value.version !== 1 ||
      !validSheet(value.sheetId) || value.sheetId !== expectedSheetId ||
      typeof value.durationMs !== "number" || !Number.isFinite(value.durationMs) ||
      value.durationMs < 0 || value.durationMs > SESSION_LIMITS.durationMs ||
      !reasons.includes(value.stopped as RecordingStopReason) ||
      !Array.isArray(value.marks) || value.marks.length > SESSION_LIMITS.markReferences ||
      !Array.isArray(value.frames) || value.frames.length < 1 || value.frames.length > SESSION_LIMITS.events)
    throw invalid();
  if (!value.marks.every(isMark)) throw invalid();
  const marks = (value.marks as Mark[]).map(canonicalMark);
  let previous = 0;
  let markReferences = 0;
  let sampleCount = 0;
  const frames: RecordedFrame[] = [];
  for (const item of value.frames) {
    if (!item || typeof item !== "object") throw invalid();
    const frame = item as Partial<EncodedFrame>;
    if (typeof frame.atMs !== "number" || !Number.isFinite(frame.atMs) ||
        frame.atMs < previous || frame.atMs > value.durationMs ||
        (!frames.length && frame.atMs !== 0) ||
        !Array.isArray(frame.layers) || frame.layers.length < 1 || frame.layers.length > MAX_PAINT_LAYERS)
      throw invalid();
    const layers: PaintLayer[] = [];
    for (const layer of frame.layers) {
      if (!layer || typeof layer !== "object" || !Array.isArray(layer.marks)) throw invalid();
      markReferences += layer.marks.length;
      if (markReferences > SESSION_LIMITS.markReferences) throw invalid();
      if (!layer.marks.every(index => Number.isInteger(index) && index >= 0 && index < marks.length)) throw invalid();
      layers.push({ id: layer.id, name: layer.name, visible: layer.visible, opacity: layer.opacity,
        ...(layer.locked === undefined ? {} : { locked: layer.locked }),
        marks: layer.marks.map(index => marks[index]) });
    }
    const drawing = { version: 2, activeLayerId: frame.activeLayerId, layers } as LayeredDrawing;
    if (!isLayeredDrawing({ ...drawing, layers: layers.map(layer => ({ ...layer, marks: [] })) })) throw invalid();
    if (frame.stroke !== undefined) {
      const prior = frames.at(-1);
      if (!prior || !timedAppend(prior.drawing, drawing, frame.stroke, prior.atMs, frame.atMs)) throw invalid();
      sampleCount += frame.stroke.sampleTimes.length;
      if (sampleCount > SESSION_LIMITS.strokeSamples) throw invalid();
    }
    frames.push({ atMs: frame.atMs, drawing, ...(frame.stroke ? { stroke: canonicalTiming(frame.stroke) } : {}) });
    previous = frame.atMs;
  }
  if (!withinSessionPointBudget(frames.map(frame => frame.drawing))) throw invalid();
  return { startedAt: 0, frames, markReferences, durationMs: value.durationMs, stopped: value.stopped as RecordingStopReason };
}
