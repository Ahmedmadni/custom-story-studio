import { describe, expect, it } from "bun:test";
import { DrawingStorageConflict, persistDrawing, readDrawingSnapshot } from "../src/features/games/drawing/drawing-storage";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "pencil", color: "#123456", size: 10, points: [[2, 3]] };
const key = "drawing";

function fixture(raw: string | null = null) {
  const data = new Map<string, string>();
  if (raw !== null) data.set(key, raw);
  const writes: string[] = [];
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { writes.push(key); data.set(key, value); },
    removeItem: (key: string) => { writes.push(key); data.delete(key); },
  };
  return { storage, data, writes };
}

describe("drawing autosave", () => {
  it("saves, skips unchanged writes, and removes a drawing on final undo", () => {
    const { storage, writes } = fixture();
    const initial = readDrawingSnapshot(storage, key);
    expect(initial.marks).toEqual([]);
    const saved = persistDrawing(storage, key, initial.raw, [mark]);
    expect(readDrawingSnapshot(storage, key).marks).toEqual([mark]);
    expect(persistDrawing(storage, key, saved, [mark])).toBe(saved);
    expect(writes).toHaveLength(1);
    expect(persistDrawing(storage, key, saved, [])).toBeNull();
    expect(storage.getItem(key)).toBeNull();
    expect(writes).toHaveLength(2);
  });

  it("does not overwrite changes from another tab or backup restoration", () => {
    const { storage, data, writes } = fixture(JSON.stringify([mark]));
    const initial = readDrawingSnapshot(storage, key);
    const external = JSON.stringify([{ ...mark, color: "#abcdef" }]);
    data.set(key, external);
    expect(() => persistDrawing(storage, key, initial.raw, [])).toThrow(DrawingStorageConflict);
    expect(storage.getItem(key)).toBe(external);
    expect(writes).toHaveLength(0);
  });

  it("rejects corrupted records rather than treating them as blank drawings", () => {
    for (const raw of ["{broken", "null", "{}", JSON.stringify([{ ...mark, points: [] }])]) {
      const { storage, writes } = fixture(raw);
      expect(() => readDrawingSnapshot(storage, key)).toThrow();
      expect(storage.getItem(key)).toBe(raw);
      expect(writes).toHaveLength(0);
    }
  });

  it("retains the last saved record after a failed write and permits retry", () => {
    const raw = JSON.stringify([mark]);
    const { storage } = fixture(raw);
    const failing = { ...storage, setItem: () => { throw new Error("Quota exceeded"); } };
    const updated = [{ ...mark, color: "#abcdef" }];
    expect(() => persistDrawing(failing, key, raw, updated)).toThrow();
    expect(storage.getItem(key)).toBe(raw);
    expect(persistDrawing(storage, key, raw, updated)).toBe(JSON.stringify(updated));
  });
});
