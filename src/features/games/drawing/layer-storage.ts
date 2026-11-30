import { DrawingStorageConflict } from "./drawing-storage";
import { fromFlatHistory, isLayeredDrawing, type LayeredDrawing } from "./layers";
import { isMark, type Mark } from "./paint";

export type DrawingRecord = Mark[] | LayeredDrawing;
type StorageAccess = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function isDrawingRecord(value: unknown): value is DrawingRecord {
  return Array.isArray(value) ? value.every(isMark) : isLayeredDrawing(value);
}

export function parseDrawingRecord(raw: string): DrawingRecord {
  const value: unknown = JSON.parse(raw);
  if (!isDrawingRecord(value)) throw new Error("Invalid saved drawing");
  return value;
}

export function readLayeredSnapshot(storage: Pick<Storage, "getItem">, key: string) {
  const raw = storage.getItem(key);
  const record = raw === null ? [] : parseDrawingRecord(raw);
  return {
    key,
    raw,
    drawing: Array.isArray(record) ? fromFlatHistory(record) : record,
  };
}

function canStayFlat(drawing: LayeredDrawing) {
  const layer = drawing.layers[0];
  return drawing.layers.length === 1 && layer.id === "base" &&
    drawing.activeLayerId === "base" && layer.name === "طبقة الرسم" &&
    layer.visible && !layer.locked && layer.opacity === 1;
}

// Keep legacy drawings in their existing format until a layer-specific
// operation actually needs v2. Once upgraded, never silently downgrade.
export function persistLayeredDrawing(
  storage: StorageAccess,
  key: string,
  expected: string | null,
  drawing: LayeredDrawing,
): string | null {
  if (storage.getItem(key) !== expected) throw new DrawingStorageConflict();
  if (!isLayeredDrawing(drawing)) throw new Error("Invalid drawing layers");
  const previous = expected === null ? [] : parseDrawingRecord(expected);
  const next = Array.isArray(previous) && canStayFlat(drawing)
    ? (drawing.layers[0].marks.length ? JSON.stringify(drawing.layers[0].marks) : null)
    : JSON.stringify(drawing);
  if (next === expected) return expected;
  // Recheck the snapshot before changing storage; this is best-effort
  // conflict protection, not a cross-tab transaction.
  if (storage.getItem(key) !== expected) throw new DrawingStorageConflict();
  if (next === null) storage.removeItem(key);
  else storage.setItem(key, next);
  return next;
}
