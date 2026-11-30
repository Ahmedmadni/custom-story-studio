import { isMark, type Mark } from "./paint";
import { drawingStorageKey } from "./progress";
import type { DrawingRecord } from "./layer-storage";

export interface DrawingBackup {
  app: "kidzy-drawing";
  version: 1;
  exportedAt: string;
  drawings: Record<string, Mark[]>;
}

export function createDrawingBackup(
  storage: Pick<Storage, "getItem">,
  ids: readonly string[],
): DrawingBackup {
  const drawings: Record<string, Mark[]> = {};
  for (const id of ids) {
    const raw = storage.getItem(drawingStorageKey(id));
    if (raw === null) continue;
    let marks: unknown;
    try {
      marks = JSON.parse(raw);
    } catch {
      throw new Error(`تعذّر قراءة الرسمة المحفوظة ${id}.`);
    }
    if (!Array.isArray(marks) || !marks.every(isMark)) {
      throw new Error(`بيانات الرسمة ${id} غير صالحة للنسخ.`);
    }
    if (marks.length) drawings[id] = marks;
  }
  return { app: "kidzy-drawing", version: 1, exportedAt: new Date().toISOString(), drawings };
}

export function parseDrawingBackup(text: string, ids: readonly string[]): DrawingBackup {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("الملف ليس نسخة احتياطية صالحة.");
  }
  if (!value || typeof value !== "object") throw new Error("الملف ليس نسخة احتياطية صالحة.");
  const backup = value as Partial<DrawingBackup>;
  if (
    backup.app !== "kidzy-drawing" ||
    backup.version !== 1 ||
    typeof backup.exportedAt !== "string" ||
    !backup.drawings ||
    typeof backup.drawings !== "object" ||
    Array.isArray(backup.drawings)
  ) {
    throw new Error("صيغة النسخة الاحتياطية غير مدعومة.");
  }
  const allowed = new Set(ids);
  const entries = Object.entries(backup.drawings);
  if (!entries.length) throw new Error("النسخة الاحتياطية خالية من الرسومات.");
  for (const [id, marks] of entries) {
    if (!allowed.has(id) || !Array.isArray(marks) || !marks.length || !marks.every(isMark)) {
      throw new Error(`تعذّر استعادة الرسمة ${id}. تحقق من ملف النسخة.`);
    }
  }
  return backup as DrawingBackup;
}

type RestorePayload = { drawings: Record<string, DrawingRecord> };

type RestoreStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type RestoreSnapshot = ReadonlyMap<string, string | null>;

export function inspectDrawingRestore(
  storage: Pick<Storage, "getItem">,
  backup: RestorePayload,
): RestoreSnapshot {
  return new Map(
    Object.keys(backup.drawings).map((id) => {
      const key = drawingStorageKey(id);
      return [key, storage.getItem(key)];
    }),
  );
}

export function restoreDrawingBackup(
  storage: RestoreStorage,
  backup: RestorePayload,
  replace: boolean,
  confirmed?: RestoreSnapshot,
): number {
  const changes: { key: string; previous: string | null; next: string }[] = [];
  for (const [id, marks] of Object.entries(backup.drawings)) {
    const key = drawingStorageKey(id);
    const previous = storage.getItem(key);
    if (replace && confirmed && (!confirmed.has(key) || confirmed.get(key) !== previous)) {
      throw new Error("تغيّرت الرسومات منذ اختيار الملف. اختر النسخة مجددًا قبل الاستبدال.");
    }
    if (previous === null || replace) {
      const next = JSON.stringify(marks);
      if (next !== previous) changes.push({ key, previous, next });
    }
  }
  const applied: typeof changes = [];
  try {
    for (const change of changes) {
      if (storage.getItem(change.key) !== change.previous) {
        throw new Error("تغيّرت الرسومات أثناء الاستعادة.");
      }
      storage.setItem(change.key, change.next);
      applied.push(change);
    }
  } catch {
    try {
      // Only roll back successful writes. Never delete an untouched original
      // or overwrite a newer value detected in another tab.
      if (applied.some(({ key, next }) => storage.getItem(key) !== next)) {
        throw new Error("Concurrent change");
      }
      for (const { key } of applied) storage.removeItem(key);
      for (const { key, previous } of applied) {
        if (previous !== null) storage.setItem(key, previous);
      }
    } catch {
      throw new Error("تعذّر إكمال الاستعادة. راجع رسوماتي قبل إعادة المحاولة.");
    }
    throw new Error("تعذّر إكمال الاستعادة. لم تُحفظ تغييرات النسخة الاحتياطية.");
  }
  return changes.length;
}
