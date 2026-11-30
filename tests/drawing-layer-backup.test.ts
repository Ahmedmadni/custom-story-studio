import { describe, expect, it } from "bun:test";
import { createCompatibleBackup, parseCompatibleBackup } from "../src/features/games/drawing/layer-backup";
import { inspectDrawingRestore, restoreDrawingBackup, parseDrawingBackup } from "../src/features/games/drawing/backup";
import { addPaintLayer, appendLayerMark, fromFlatHistory, updatePaintLayer } from "../src/features/games/drawing/layers";
import { drawingStorageKey } from "../src/features/games/drawing/progress";
import type { Mark } from "../src/features/games/drawing/paint";

const ids = ["blank", "sunny-otter"];
const mark: Mark = { tool: "ink", color: "#123456", size: 12, points: [[10, 10]] };
const flat = JSON.stringify([mark]);
const layered = updatePaintLayer(appendLayerMark(addPaintLayer(fromFlatHistory([mark]), "top", "تفاصيل"), mark), "top", { visible: false, opacity: 0.4 });
function fixture(records: Record<string, string> = {}) {
  const data = new Map(Object.entries(records).map(([id, raw]) => [drawingStorageKey(id), raw]));
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  return { storage, data };
}

describe("compatible layered backups", () => {
  it("continues producing v1 backups for ordinary drawings", () => {
    const { storage } = fixture({ blank: flat });
    const backup = createCompatibleBackup(storage, ids);
    expect(backup.version).toBe(1);
    expect(parseDrawingBackup(JSON.stringify(backup), ids).drawings.blank).toEqual([mark]);
    expect(parseCompatibleBackup(JSON.stringify(backup), ids).version).toBe(1);
  });

  it("roundtrips mixed versions without flattening hidden layers", () => {
    const source = fixture({ blank: flat, "sunny-otter": JSON.stringify(layered) });
    const backup = createCompatibleBackup(source.storage, ids);
    expect(backup.version).toBe(2);
    const parsed = parseCompatibleBackup(JSON.stringify(backup), ids);
    const target = fixture();
    expect(restoreDrawingBackup(target.storage, parsed, false)).toBe(2);
    expect(target.storage.getItem(drawingStorageKey("blank"))).toBe(flat);
    expect(JSON.parse(target.storage.getItem(drawingStorageKey("sunny-otter"))!)).toEqual(layered);
  });

  it("preserves configured empty layers and rejects malformed records", () => {
    const empty = addPaintLayer(fromFlatHistory([]), "top", "New");
    const { storage } = fixture({ blank: JSON.stringify(empty) });
    const backup = createCompatibleBackup(storage, ids);
    expect(parseCompatibleBackup(JSON.stringify(backup), ids).drawings.blank).toEqual(empty);
    for (const record of [null, [], { ...layered, activeLayerId: "missing" }, { ...layered, version: 3 }]) {
      expect(() => parseCompatibleBackup(JSON.stringify({ ...backup, drawings: { blank: record } }), ids)).toThrow();
    }
    expect(() => parseCompatibleBackup(JSON.stringify({ ...backup, drawings: { unknown: layered } }), ids)).toThrow();
    expect(() => createCompatibleBackup(fixture({ blank: "{}" }).storage, ids)).toThrow();
  });

  it("does not replace existing drawings without explicit confirmation", () => {
    const source = fixture({ blank: JSON.stringify(layered) });
    const backup = createCompatibleBackup(source.storage, ids);
    const target = fixture({ blank: flat });
    expect(restoreDrawingBackup(target.storage, backup, false)).toBe(0);
    const snapshot = inspectDrawingRestore(target.storage, backup);
    const key = drawingStorageKey("blank");
    target.storage.setItem(key, JSON.stringify([{ ...mark, color: "#abcdef" }]));
    expect(() => restoreDrawingBackup(target.storage, backup, true, snapshot)).toThrow();
    expect(target.storage.getItem(key)).not.toBe(JSON.stringify(layered));
    expect(restoreDrawingBackup(target.storage, backup, true, inspectDrawingRestore(target.storage, backup))).toBe(1);
    expect(JSON.parse(target.storage.getItem(key)!)).toEqual(layered);
  });

  it("rolls back completed writes after a failed mixed restore", () => {
    const source = fixture({ blank: JSON.stringify(layered), "sunny-otter": flat });
    const backup = createCompatibleBackup(source.storage, ids);
    const target = fixture({ blank: flat });
    const failing = {
      ...target.storage,
      setItem(key: string, value: string) {
        if (key === drawingStorageKey("sunny-otter")) throw new Error("Quota");
        target.storage.setItem(key, value);
      },
    };
    expect(() => restoreDrawingBackup(failing, backup, true, inspectDrawingRestore(failing, backup))).toThrow();
    expect(target.storage.getItem(drawingStorageKey("blank"))).toBe(flat);
    expect(target.storage.getItem(drawingStorageKey("sunny-otter"))).toBeNull();
  });
});
