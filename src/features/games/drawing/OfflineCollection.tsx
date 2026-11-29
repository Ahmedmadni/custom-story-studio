import { useEffect, useRef, useState } from "react";
import { Download, Trash2 } from "lucide-react";
import {
  PREPARED_DRAWINGS_CACHE,
  inspectPreparedCollection,
  prepareDrawingCollection,
  removePreparedCollection,
} from "./offline-collection";

type CollectionStatus = Awaited<ReturnType<typeof inspectPreparedCollection>>;

export function OfflineCollection({ ids }: { ids: readonly string[] }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<CollectionStatus | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    let cancelled = false;
    if ("caches" in window) {
      void caches.open(PREPARED_DRAWINGS_CACHE)
        .then((cache) => inspectPreparedCollection(cache, ids))
        .then((result) => {
          if (!cancelled && !operation.current) setStatus(result);
        })
        .catch(() => {
          if (!cancelled && !operation.current) setStatus(null);
        });
    }
    return () => { cancelled = true; };
  }, [ids]);

  async function run(remove: boolean) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setConfirmRemove(false);
    setBusy(true);
    setMessage(remove ? "جارٍ إزالة التنزيلات…" : "جارٍ تجهيز الصور…");
    try {
      if (!("caches" in window) || (!remove && !navigator.serviceWorker?.controller)) {
        throw new Error("افتح المرسم متصلًا بالإنترنت وأعد تحميل الصفحة لتفعيل التخزين دون إنترنت.");
      }
      const cache = await caches.open(PREPARED_DRAWINGS_CACHE);
      if (remove) {
        await removePreparedCollection(cache, ids);
        if (!controller.signal.aborted) setMessage("أُزيلت التنزيلات المخصصة للمجموعة. رسوماتك الملونة محفوظة.");
      } else {
        await prepareDrawingCollection(
          cache,
          ids,
          (url) => fetch(url, { credentials: "omit", signal: controller.signal }),
          (ready, total) => {
            if (!controller.signal.aborted) setMessage(`تم تجهيز ${ready} من ${total} رسمة…`);
          },
          controller.signal,
        );
      }
      const result = await inspectPreparedCollection(cache, ids);
      if (!controller.signal.aborted) {
        setStatus(result);
        if (!remove) setMessage(result.ready === result.total
          ? "حُفظت صور المجموعة. يتطلب فتح المرسم دون اتصال أيضًا تخزين ملفات التطبيق."
          : "بعض الصور غير مكتملة. أعد المحاولة لاستكمالها.");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus(null);
        setMessage(error instanceof Error ? error.message : "تعذّر إكمال العملية.");
      }
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="studio-backup" aria-label="تجهيز المجموعة دون إنترنت">
      <div className="studio-backup-actions">
        <span>{status
          ? `صور محفوظة: ${status.ready.toLocaleString("ar-EG")} من ${status.total.toLocaleString("ar-EG")}`
          : `المجموعة تضم ${ids.length.toLocaleString("ar-EG")} رسمة.`}</span>
        <button type="button" disabled={busy || !ids.length} onClick={() => void run(false)}>
          <Download size={17} /> {busy ? "جارٍ العمل…" : status?.ready === ids.length ? "التحقق من التنزيلات" : "تجهيز المجموعة دون إنترنت"}
        </button>
        {(status === null || status.storedFiles > 0) && (
          <button type="button" disabled={busy || !ids.length} onClick={() => setConfirmRemove(true)}>
            <Trash2 size={17} /> إزالة التنزيلات
          </button>
        )}
      </div>
      {confirmRemove && (
        <div className="studio-backup-confirm" role="group" aria-label="تأكيد إزالة التنزيلات">
          <p>تُزال الصور المجهزة دون إنترنت فقط، ولا تُحذف رسوماتك الملونة.</p>
          <button type="button" disabled={busy} onClick={() => void run(true)}>تأكيد الإزالة</button>
          <button type="button" onClick={() => setConfirmRemove(false)}>إلغاء</button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
