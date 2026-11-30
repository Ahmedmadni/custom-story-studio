import { isMark, type Mark } from "./paint";
import { isLayeredDrawing } from "./layers";

export const drawingStorageKey = (id: string) => "kidzy:desk:v1:" + id;
export const lastSavedDrawingKey = "kidzy:desk:last-saved:v1";

export function hasPaintAfterClear(marks: readonly Mark[]): boolean {
  for (let index = marks.length - 1; index >= 0; index--) {
    const mark = marks[index];
    if (mark.tool === "clear") return false;
    if (mark.tool !== "eraser" && mark.fillMode !== "erase") return true;
  }
  return false;
}

export function hasSavedArtwork(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const value: unknown = JSON.parse(raw);
    // A layered document can contain hidden artwork or intentional empty layers.
    // Keep it discoverable even if its current visible composite is blank.
    if (isLayeredDrawing(value)) return true;
    return Array.isArray(value) && value.every(isMark) && hasPaintAfterClear(value);
  } catch {
    return false;
  }
}
