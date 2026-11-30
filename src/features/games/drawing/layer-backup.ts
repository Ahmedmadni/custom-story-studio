import { parseDrawingBackup, type DrawingBackup } from "./backup";
import { isDrawingRecord, parseDrawingRecord, type DrawingRecord } from "./layer-storage";
import { drawingStorageKey } from "./progress";

export type LayerBackup = {
  app: "kidzy-drawing";
  version: 2;
  exportedAt: string;
  drawings: Record<string, DrawingRecord>;
};
export type CompatibleDrawingBackup = DrawingBackup | LayerBackup;

export function createCompatibleBackup(
  storage: Pick<Storage, "getItem">,
  ids: readonly string[],
): CompatibleDrawingBackup {
  const drawings: Record<string, DrawingRecord> = Object.create(null);
  let layered = false;
  for (const id of ids) {
    const raw = storage.getItem(drawingStorageKey(id));
    if (raw === null) continue;
    let record: DrawingRecord;
    try {
      record = parseDrawingRecord(raw);
    } catch {
      throw new Error(`بيانات الرسمة ${id} غير صالحة للنسخ.`);
    }
    if (Array.isArray(record)) {
      if (!record.length) continue;
    } else {
      layered = true;
    }
    drawings[id] = record;
  }
  const exportedAt = new Date().toISOString();
  if (layered) return { app: "kidzy-drawing", version: 2, exportedAt, drawings };
  // Every record is known to be a legacy mark array in this branch.
  return { app: "kidzy-drawing", version: 1, exportedAt, drawings: drawings as DrawingBackup["drawings"] };
}

export function parseCompatibleBackup(text: string, ids: readonly string[]): CompatibleDrawingBackup {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("الملف ليس نسخة احتياطية صالحة.");
  }
  if (!value || typeof value !== "object") throw new Error("الملف ليس نسخة احتياطية صالحة.");
  const backup = value as Partial<LayerBackup>;
  if ((value as { version?: unknown }).version === 1) return parseDrawingBackup(text, ids);
  if (backup.app !== "kidzy-drawing" || backup.version !== 2 ||
      typeof backup.exportedAt !== "string" || !backup.drawings ||
      typeof backup.drawings !== "object" || Array.isArray(backup.drawings)) {
    throw new Error("صيغة النسخة الاحتياطية غير مدعومة.");
  }
  const allowed = new Set(ids);
  const entries = Object.entries(backup.drawings);
  if (!entries.length) throw new Error("النسخة الاحتياطية خالية من الرسومات.");
  for (const [id, record] of entries) {
    if (!allowed.has(id) || !isDrawingRecord(record) || (Array.isArray(record) && !record.length)) {
      throw new Error(`تعذّر استعادة الرسمة ${id}. تحقق من ملف النسخة.`);
    }
  }
  return backup as LayerBackup;
}
