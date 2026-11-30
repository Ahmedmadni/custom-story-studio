import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { replayArtworkFrame, replayDurationMs, replayPositionAtTime, type ArtworkReplay } from "./artwork-replay";
import { createLiveLayerRenderer } from "./live-layers";
import { PAPER, PAPER_HEIGHT } from "./paint";

export function ArtworkReplayPlayer({ replay, outline, art, onClose }: {
  replay: ArtworkReplay;
  outline: Uint8Array;
  art: HTMLImageElement | null;
  onClose: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [renderer] = useState(createLiveLayerRenderer);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState(false);
  const elapsed = useRef(0);
  const duration = replayDurationMs(replay);
  const ended = position >= replay.total;
  useEffect(() => {
    try {
      const context = canvas.current?.getContext("2d");
      if (!context) throw new Error("Playback canvas unavailable");
      renderer.render(context, outline, replayArtworkFrame(replay, position));
    } catch {
      setError(true);
      setPlaying(false);
    }
  }, [renderer, outline, replay, position]);
  useEffect(() => {
    if (!playing || !duration || error) return;
    let frame = 0;
    let previous: number | undefined;
    const tick = (now: number) => {
      if (previous !== undefined) elapsed.current = Math.min(duration, elapsed.current + (now - previous) * speed);
      previous = now;
      const next = replayPositionAtTime(replay, elapsed.current, duration);
      setPosition(next);
      if (next >= replay.total) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, duration, replay, error]);
  useEffect(() => () => renderer.reset(), [renderer]);

  function seek(value: number) {
    const next = Math.max(0, Math.min(replay.total, Math.floor(value)));
    setPlaying(false);
    elapsed.current = replay.total ? next / replay.total * duration : 0;
    setPosition(next);
  }
  function toggle() {
    if (playing) setPlaying(false);
    else {
      if (ended) { elapsed.current = 0; setPosition(0); }
      setPlaying(true);
    }
  }
  return (
    <div className="desk-replay" dir="rtl">
      <DialogTitle>مراحل رسمتك</DialogTitle>
      <DialogDescription>
        {replay.order === "layer-stack-order"
          ? "إعادة بناء الخطوات حسب ترتيب الطبقات الحالي، وليست تسجيلًا زمنيًا أصليًا."
          : "إعادة بناء الخطوات المحفوظة بسرعة تقديرية، وليست تسجيلًا زمنيًا أصليًا."}
      </DialogDescription>
      <div className="desk-replay-paper">
        <canvas ref={canvas} width={PAPER} height={PAPER_HEIGHT} aria-label="معاينة مراحل الرسم" />
        {art && <img src={art.src} alt="" draggable={false} />}
      </div>
      {error && <p role="alert">تعذّر تشغيل المعاينة. رسمة الأصل لم تتغير.</p>}
      <div className="desk-replay-controls">
        <button type="button" disabled={error || !replay.total} onClick={toggle}
          aria-label={playing ? "إيقاف مؤقت" : "تشغيل مراحل الرسم"}>
          {playing ? <Pause size={18} /> : <Play size={18} />} {playing ? "إيقاف مؤقت" : "تشغيل"}
        </button>
        <button type="button" disabled={error || !replay.total} onClick={() => seek(0)} aria-label="العودة للبداية">
          <RotateCcw size={18} /> البداية
        </button>
        <label>السرعة
          <select aria-label="سرعة التشغيل" value={speed} disabled={error} onChange={event => setSpeed(Number(event.target.value))}>
            <option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option>
          </select>
        </label>
      </div>
      <label className="desk-replay-seek">
        <span>الخطوة {position} من {replay.total}</span>
        <input type="range" min={0} max={replay.total || 1} step={1} value={position}
          disabled={error || !replay.total} aria-label="التنقل بين مراحل الرسم"
          onChange={event => seek(Number(event.target.value))} />
      </label>
      <button type="button" className="desk-replay-close" onClick={onClose}>العودة إلى المرسم</button>
    </div>
  );
}
