import { describe, expect, it } from "bun:test";
import { addPaintLayer, appendLayerMark, fromFlatHistory, updatePaintLayer } from "../src/features/games/drawing/layers";
import { isDrawingRecord, parseDrawingRecord, persistLayeredDrawing, readLayeredSnapshot } from "../src/features/games/drawing/layer-storage";
import { DrawingStorageConflict } from "../src/features/games/drawing/drawing-storage";
import type { Mark } from "../src/features/games/drawing/paint";

const key = "drawing";
const mark: Mark = { tool: "ink", color: "#123456", size: 12, points: [[10, 10]] };
function fixture(initial: string | null = null) {
  let raw = initial;
  let writes = 0;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => { raw = value; writes++; },
    removeItem: () => { raw = null; writes++; },
  };
  return { storage, writes: () => writes, external: (value: string) => { raw = value; } };
}

describe("version-aware layer persistence", () => {
  it("reads flat history without writing and keeps ordinary drawing saves in v1", () => {
    const raw = JSON.stringify([mark]);
    const { storage, writes } = fixture(raw);
    const snapshot = readLayeredSnapshot(storage, key);
    expect(snapshot.drawing.layers[0].marks).toEqual([mark]);
    expect(writes()).toBe(0);
    expect(persistLayeredDrawing(storage, key, raw, snapshot.drawing)).toBe(raw);
    expect(writes()).toBe(0);
    const next = appendLayerMark(snapshot.drawing, mark);
    expect(persistLayeredDrawing(storage, key, raw, next)).toBe(JSON.stringify([mark, mark]));
  });

  it("upgrades only for layer-specific changes and roundtrips hidden layers and their history", () => {
    const raw = JSON.stringify([mark]);
    const { storage } = fixture(raw);
    let drawing = addPaintLayer(readLayeredSnapshot(storage, key).drawing, "top", "تفاصيل");
    drawing = appendLayerMark(drawing, { ...mark, color: "#abcdef" });
    drawing = updatePaintLayer(drawing, "top", { visible: false, opacity: 0.4 });
    const saved = persistLayeredDrawing(storage, key, raw, drawing)!;
    expect(parseDrawingRecord(saved)).toEqual(drawing);
    expect(readLayeredSnapshot(storage, key).drawing).toEqual(drawing);
    const flattened = fromFlatHistory([mark]);
    const next = persistLayeredDrawing(storage, key, saved, flattened)!;
    expect(parseDrawingRecord(next)).toEqual(flattened);
  });

  it("retains an intentionally configured empty layer document", () => {
    const { storage } = fixture();
    expect(persistLayeredDrawing(storage, key, null, fromFlatHistory([]))).toBeNull();
    const drawing = addPaintLayer(fromFlatHistory([]), "top", "New");
    const saved = persistLayeredDrawing(storage, key, null, drawing)!;
    expect(readLayeredSnapshot(storage, key).drawing).toEqual(drawing);
    expect(isDrawingRecord(JSON.parse(saved))).toBe(true);
  });

  it("rejects malformed saved records and invalid layer writes", () => {
    for (const raw of ["{", "null", "{}", JSON.stringify([{ ...mark, size: -1 }]),
      JSON.stringify({ ...fromFlatHistory([]), activeLayerId: "missing" })]) {
      const { storage, writes } = fixture(raw);
      expect(() => readLayeredSnapshot(storage, key)).toThrow();
      expect(() => persistLayeredDrawing(storage, key, raw, fromFlatHistory([]))).toThrow();
      expect(storage.getItem()).toBe(raw);
      expect(writes()).toBe(0);
    }
    const { storage, writes } = fixture();
    expect(() => persistLayeredDrawing(storage, key, null, { ...fromFlatHistory([]), layers: [] })).toThrow();
    expect(writes()).toBe(0);
  });

  it("protects against stale saves and allows retry after quota errors", () => {
    const raw = JSON.stringify([mark]);
    const { storage, external, writes } = fixture(raw);
    const drawing = addPaintLayer(readLayeredSnapshot(storage, key).drawing, "top", "New");
    const newer = JSON.stringify([{ ...mark, color: "#abcdef" }]);
    external(newer);
    expect(() => persistLayeredDrawing(storage, key, raw, drawing)).toThrow(DrawingStorageConflict);
    expect(storage.getItem()).toBe(newer);
    expect(writes()).toBe(0);
    external(raw);
    const failing = { ...storage, setItem: () => { throw new Error("Quota exceeded"); } };
    expect(() => persistLayeredDrawing(failing, key, raw, drawing)).toThrow();
    expect(storage.getItem()).toBe(raw);
    expect(persistLayeredDrawing(storage, key, raw, drawing)).toBe(JSON.stringify(drawing));
  });
});

it("persists a locked base layer without flattening away its protection", () => {
  const raw = JSON.stringify([mark]);
  const { storage } = fixture(raw);
  const drawing = updatePaintLayer(fromFlatHistory([mark]), "base", { locked: true });
  const saved = persistLayeredDrawing(storage, key, raw, drawing)!;
  expect(parseDrawingRecord(saved)).toEqual(drawing);
  expect(readLayeredSnapshot(storage, key).drawing.layers[0].locked).toBe(true);
});
