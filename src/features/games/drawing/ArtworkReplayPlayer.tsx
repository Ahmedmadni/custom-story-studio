import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Download } from "lucide-react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { playbackDuration, playbackTimeAtPosition, type PlaybackSource } from "./playback-source";
import { createPlaybackRenderer } from "./progressive-playback";
import { PAPER, PAPER_HEIGHT } from "./paint";
import { canExportReplayVideo, exportReplayVideo, replayVideoExtension, ReplayVideoSizeError } from "./replay-video";

export function ArtworkReplayPlayer({ replay, outline, art, onClose }: {
  replay: PlaybackSource;
  outline: Uint8Array;
  art: HTMLImageElement | null;
  onClose: () => void;
}) {
  // Match DrawingDesk's raster surface so translucent layers replay with
  // identical pixel rounding instead of a different accelerated backend.
  const canvas = useRef<HTMLCanvasElement>(null);
  const [renderer] = useState(createPlaybackRenderer);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportMessage, setExportMessage] = useState("");
  const [video, setVideo] = useState<{ url: string; extension: string } | null>(null);
  const exportController = useRef<AbortController | null>(null);
  const videoUrl = useRef<string | null>(null);
  const elapsed = useRef(0);
  const duration = playbackDuration(replay);
  const ended = position >= replay.total && elapsed.current >= duration;
  useEffect(() => {
    try {
      const context = canvas.current?.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Playback canvas unavailable");
      renderer.position(context, outline, replay, 0);
    } catch {
      setError(true);
      setPlaying(false);
    }
  }, [renderer, outline, replay]);
  useEffect(() => {
    if (!playing || !duration || error) return;
    let frame = 0;
    let previous: number | undefined;
    const tick = (now: number) => {
      if (previous !== undefined) elapsed.current = Math.min(duration, elapsed.current + (now - previous) * speed);
      previous = now;
      try {
        const context = canvas.current?.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("Playback canvas unavailable");
        setPosition(renderer.time(context, outline, replay, elapsed.current, duration));
      } catch {
        setError(true);
        setPlaying(false);
        return;
      }
      if (elapsed.current >= duration) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, duration, replay, error, renderer, outline]);
  useEffect(() => () => renderer.reset(), [renderer]);
  useEffect(() => () => {
    exportController.current?.abort();
    exportController.current = null;
    if (videoUrl.current) URL.revokeObjectURL(videoUrl.current);
    videoUrl.current = null;
  }, []);

  async function makeVideo() {
    if (exportController.current || !canExportReplayVideo() || !replay.total) return;
    setPlaying(false);
    const controller = new AbortController();
    exportController.current = controller;
    if (videoUrl.current) URL.revokeObjectURL(videoUrl.current);
    videoUrl.current = null;
    setVideo(null);
    setExporting(true);
    setExportProgress(0);
    setExportMessage("");
    try {
      const blob = await exportReplayVideo({ replay, outline, art, speed, signal: controller.signal,
        onProgress: value => { if (exportController.current === controller) setExportProgress(Math.floor(value * 100)); },
      });
      if (exportController.current !== controller || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      videoUrl.current = url;
      setVideo({ url, extension: replayVideoExtension(blob.type) });
      setExportMessage("الفيديو جاهز للحفظ.");
    } catch (error) {
      if (exportController.current !== controller) return;
      setExportMessage(error instanceof DOMException && error.name === "AbortError"
        ? "أُلغي التصدير. رسمة الأصل لم تتغير."
        : error instanceof ReplayVideoSizeError
          ? "بلغ الفيديو حد الحجم (96 ميبي بايت). جرّب سرعة أعلى أو احفظ ملف التسجيل. رسمة الأصل لم تتغير."
          : "تعذّر تصدير الفيديو على هذا الجهاز. جرّب متصفحًا آخر.");
    } finally {
      if (exportController.current === controller) {
        exportController.current = null;
        setExporting(false);
      }
    }
  }

  function seek(value: number) {
    const next = Math.max(0, Math.min(replay.total, Math.floor(value)));
    setPlaying(false);
    elapsed.current = playbackTimeAtPosition(replay, next);
    setPosition(next);
    try {
      const context = canvas.current?.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Playback canvas unavailable");
      renderer.position(context, outline, replay, next);
    } catch { setError(true); }
  }
  function toggle() {
    if (playing) setPlaying(false);
    else {
      if (ended) { seek(0); }
      setPlaying(true);
    }
  }
  return (
    <div className="desk-replay" dir="rtl">
      <DialogTitle>{replay.order === "recorded-session" ? "تسجيل جلسة الرسم" : "مراحل رسمتك"}</DialogTitle>
      <DialogDescription>
        {replay.order === "recorded-session"
          ? "تسجيل زمني للتعديلات، مع حركة القلم التدريجية عند توفر عيناتها. التسجيلات القديمة تعرض الخطوط المكتملة."
          : replay.order === "layer-stack-order"
          ? "إعادة بناء الخطوات حسب ترتيب الطبقات الحالي، وليست تسجيلًا زمنيًا أصليًا."
          : "إعادة بناء الخطوات المحفوظة بسرعة تقديرية، وليست تسجيلًا زمنيًا أصليًا."}
      </DialogDescription>
      <div className="desk-replay-body">
      <div className="desk-replay-paper">
        <canvas ref={canvas} width={PAPER} height={PAPER_HEIGHT} aria-label="معاينة مراحل الرسم" />
        {art && <img src={art.src} alt="" draggable={false} />}
      </div>
      <div className="desk-replay-side">
      {error && <p role="alert">تعذّر تشغيل المعاينة. رسمة الأصل لم تتغير.</p>}
      <div className="desk-replay-controls">
        <button type="button" disabled={exporting || error || !replay.total} onClick={toggle}
          aria-label={playing ? "إيقاف مؤقت" : "تشغيل مراحل الرسم"}>
          {playing ? <Pause size={18} /> : <Play size={18} />} {playing ? "إيقاف مؤقت" : "تشغيل"}
        </button>
        <button type="button" disabled={exporting || error || !replay.total} onClick={() => seek(0)} aria-label="العودة للبداية">
          <RotateCcw size={18} /> البداية
        </button>
        <label>السرعة
          <select aria-label="سرعة التشغيل" value={speed} disabled={exporting || error} onChange={event => setSpeed(Number(event.target.value))}>
            <option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option>
          </select>
        </label>
      </div>
      <label className="desk-replay-seek">
        <span>الخطوة {position} من {replay.total}</span>
        <input type="range" min={0} max={replay.total || 1} step={1} value={position}
          disabled={exporting || error || !replay.total} aria-label="التنقل بين مراحل الرسم"
          onChange={event => seek(Number(event.target.value))} />
      </label>
      {canExportReplayVideo() ? (
        <div className="desk-replay-export">
          <button type="button" disabled={exporting || error || !replay.total} onClick={() => void makeVideo()}>
            <Download size={18} aria-hidden="true" /> تصدير فيديو
          </button>
          {exporting && <>
            <progress aria-label="تقدم تصدير الفيديو" max={100} value={exportProgress} />
            <p>اترك هذه النافذة مفتوحة حتى يكتمل الفيديو.</p>
            <button type="button" onClick={() => exportController.current?.abort()}>إلغاء التصدير</button>
          </>}
          {video && <a download={"كيدزي - مراحل الرسم." + video.extension} href={video.url}>حفظ الفيديو</a>}
          {exportMessage && <p role="status">{exportMessage}</p>}
        </div>
      ) : <p className="desk-replay-note">تصدير الفيديو غير مدعوم في هذا المتصفح.</p>}
      <button type="button" className="desk-replay-close" onClick={onClose}>العودة إلى المرسم</button>
      </div>
      </div>
    </div>
  );
}
