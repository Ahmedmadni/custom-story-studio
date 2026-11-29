import { isMark, type Mark } from "./paint";

type DrawingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export class DrawingStorageConflict extends Error {}

export function readDrawingSnapshot(storage: DrawingStorage, key: string) {
  const raw = storage.getItem(key);
  const value: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(value) || !value.every(isMark)) {
    throw new Error("Invalid saved drawing");
  }
  return { key, raw, marks: value as Mark[] };
}

export function persistDrawing(
  storage: DrawingStorage,
  key: string,
  expected: string | null,
  marks: readonly Mark[],
): string | null {
  // Do not overwrite a drawing changed by another tab or restored from backup.
  if (storage.getItem(key) !== expected) throw new DrawingStorageConflict();
  const next = marks.length ? JSON.stringify(marks) : null;
  if (next === expected) return expected;
  if (next === null) storage.removeItem(key);
  else storage.setItem(key, next);
  return next;
}
