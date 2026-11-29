import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { PREPARED_DRAWINGS_CACHE, prepareDrawingCollection } from "./offline-collection";

export function OfflineCollection({ ids }: { ids: readonly string[] }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);

  async function prepare() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setMessage("جارٍ تجهيز الصور…");
    try {
      if (!("caches" in window) || !navigator.serviceWorker?.controller) {
        throw new Error("افتح المرسم متصلًا بالإنترنت وأعد تحميل الصفحة لتفعيل التخزين دون إنترنت.");
      }
      const cache = await caches.open(PREPARED_DRAWINGS_CACHE);
      const result = await prepareDrawingCollection(
        cache,
        ids,
        (url) => fetch(url, { credentials: "omit", signal: controller.signal }),
        (ready, total) => {
          if (!controller.signal.aborted) setMessage(`تم تجهيز ${ready} من ${total} رسمة…`);
        },
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setMessage(result.ready === result.total
          ? `حُفظت صور المجموعة (${result.ready} رسمة). يتطلب فتح المرسم دون اتصال أيضًا تخزين ملفات التطبيق.`
          : `حُفظت ${result.ready} من ${result.total} رسمة. أعد المحاولة لاستكمال الصور الناقصة.`);
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "تعذّر تجهيز الصور.");
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="studio-backup" aria-label="تجهيز المجموعة دون إنترنت">
      <div className="studio-backup-actions">
        <span>حفظ صور هذه المجموعة على الجهاز ({ids.length.toLocaleString("ar-EG")} رسمة).</span>
        <button type="button" disabled={busy || !ids.length} onClick={() => void prepare()}>
          <Download size={17} /> {busy ? "جارٍ التجهيز…" : "تجهيز المجموعة دون إنترنت"}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
