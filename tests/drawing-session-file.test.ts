import { describe, expect, it } from "bun:test";
import { encodeSessionFile, decodeSessionFile, MAX_SESSION_FILE_BYTES } from "../src/features/games/drawing/session-file";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline, SESSION_LIMITS } from "../src/features/games/drawing/session-timeline";
import { fromFlatHistory, addPaintLayer, appendLayerMark, updatePaintLayer } from "../src/features/games/drawing/layers";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 10, points: [[10, 10]] };
function recording() {
  let drawing = fromFlatHistory([mark]);
  let session = startSessionTimeline(drawing, 1000);
  drawing = addPaintLayer(drawing, "detail", "تفاصيل");
  drawing = appendLayerMark(drawing, { ...mark, color: "#abcdef" });
  session = recordSessionFrame(session, drawing, 1200);
  drawing = updatePaintLayer(drawing, "detail", { locked: true, opacity: .5 });
  session = recordSessionFrame(session, drawing, 1500);
  session = recordSessionFrame(session, fromFlatHistory([mark]), 1700);
  return stopSessionTimeline(session, 2000);
}

describe("portable session recording", () => {
  it("round trips actual timing, layer metadata and shared stroke identity without storing the clock origin", () => {
    const session = recording();
    const raw = encodeSessionFile("blank", session);
    const encoded = JSON.parse(raw);
    expect(encoded.marks).toHaveLength(2);
    expect(encoded.startedAt).toBeUndefined();
    const decoded = decodeSessionFile(raw, "blank");
    expect(decoded).toEqual({ ...session, startedAt: 0 });
    expect(decoded.frames[0].drawing.layers[0].marks[0]).toBe(decoded.frames[3].drawing.layers[0].marks[0]);
    expect(decoded.frames[2].drawing.layers[1].locked).toBe(true);
  });

  it("rejects active recordings and another sheet", () => {
    expect(() => encodeSessionFile("blank", startSessionTimeline([], 0))).toThrow();
    expect(() => decodeSessionFile(encodeSessionFile("blank", recording()), "different")).toThrow();
    expect(() => encodeSessionFile("../bad", recording())).toThrow();
  });

  it("rejects invalid version, strokes, references, layer metadata and times", () => {
    const raw = encodeSessionFile("blank", recording());
    type MutableFile = { version: unknown; durationMs: unknown; stopped: unknown; marks: { points: unknown }[]; frames: { atMs: unknown; activeLayerId: unknown; layers: { marks: unknown; locked: unknown }[] }[] };
    const mutations = [
      (v: MutableFile) => { v.version = 2; },
      (v: MutableFile) => { v.marks[0].points = [[900, 0]]; },
      (v: MutableFile) => { v.frames[0].layers[0].marks = [-1]; },
      (v: MutableFile) => { v.frames[0].layers[0].marks = [2]; },
      (v: MutableFile) => { v.frames[0].layers[0].marks = [0.5]; },
      (v: MutableFile) => { v.frames[0].layers[0].locked = "true"; },
      (v: MutableFile) => { v.frames[1].activeLayerId = "unknown"; },
      (v: MutableFile) => { v.frames[0].atMs = 1; },
      (v: MutableFile) => { v.frames[2].atMs = 1; },
      (v: MutableFile) => { v.durationMs = SESSION_LIMITS.durationMs + 1; },
      (v: MutableFile) => { v.stopped = null; },
    ];
    for (const mutate of mutations) {
      const data = JSON.parse(raw);
      mutate(data);
      expect(() => decodeSessionFile(JSON.stringify(data), "blank")).toThrow();
    }
  });

  it("rejects oversized input and excessive frames or mark references", () => {
    expect(() => decodeSessionFile(" ".repeat(MAX_SESSION_FILE_BYTES + 1), "blank")).toThrow();
    const data = JSON.parse(encodeSessionFile("blank", recording()));
    const frame = data.frames[0];
    data.frames = Array.from({ length: SESSION_LIMITS.events + 1 }, () => frame);
    expect(() => decodeSessionFile(JSON.stringify(data), "blank")).toThrow();
    data.frames = [frame];
    frame.layers[0].marks = Array.from({ length: SESSION_LIMITS.markReferences + 1 }, () => 0);
    expect(() => decodeSessionFile(JSON.stringify(data), "blank")).toThrow();
  });
});

it("rejects compact files that expand into oversized single-frame geometry", () => {
  const data = JSON.parse(encodeSessionFile("blank", recording()));
  data.marks[0].points = Array.from({ length: 20000 }, () => [10, 10]);
  data.frames = [data.frames[0]];
  data.frames[0].layers[0].marks = Array.from({ length: 13 }, () => 0);
  const raw = JSON.stringify(data);
  expect(raw.length).toBeLessThan(MAX_SESSION_FILE_BYTES);
  expect(() => decodeSessionFile(raw, "blank")).toThrow();
});

describe("bounded canonical recording serialization", () => {
  it("discards unknown imported fields while retaining shared mark identity and known settings", () => {
    const data = JSON.parse(encodeSessionFile("blank", recording()));
    data.marks[0].unrelated = { large: "not part of a drawing" };
    data.marks[0].pressures = [0.42];
    data.frames[0].layers[0].unrelated = "discard";
    const decoded = decodeSessionFile(JSON.stringify(data), "blank");
    const first = decoded.frames[0].drawing.layers[0].marks[0];
    expect(first.pressures).toEqual([0.42]);
    expect(Object.hasOwn(first, "unrelated")).toBe(false);
    expect(first).toBe(decoded.frames[3].drawing.layers[0].marks[0]);
    const exported = encodeSessionFile("blank", decoded);
    expect(exported).not.toContain("unrelated");
    expect(decodeSessionFile(exported, "blank")).toEqual(decoded);
  });
  it("discards unknown timing metadata and preserves valid samples", () => {
    const drawn = { ...mark, points: [[10,10],[20,20]] as Mark["points"], pressures: [0.2,0.8] };
    let session = startSessionTimeline([], 0);
    session = recordSessionFrame(session, [drawn], 300, { layerId: "base", sampleTimes: [100,200] });
    const data = JSON.parse(encodeSessionFile("blank", stopSessionTimeline(session, 500)));
    data.frames[1].stroke.unrelated = { private: "not needed" };
    const decoded = decodeSessionFile(JSON.stringify(data), "blank");
    expect(decoded.frames[1].stroke).toEqual({ layerId: "base", sampleTimes: [100,200] });
    expect(encodeSessionFile("blank", decoded)).not.toContain("unrelated");
  });
  it("rejects invalid export metadata before building the serialized string", () => {
    const session = recording();
    const bad = { ...session, frames: session.frames.map((frame, i) => i ? frame : {
      ...frame, drawing: { ...frame.drawing, layers: frame.drawing.layers.map(layer => ({ ...layer, name: "x".repeat(61) })) }
    }) };
    expect(() => encodeSessionFile("blank", bad)).toThrow();
    expect(() => encodeSessionFile("blank", { ...session, durationMs: Infinity })).toThrow();
  });
});
