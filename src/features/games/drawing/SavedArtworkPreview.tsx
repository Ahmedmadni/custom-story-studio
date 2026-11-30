import { useEffect, useRef, useState } from "react";
import { FilePlus2 } from "lucide-react";
import { PAPER, PAPER_HEIGHT, replay, sealOutlineGaps } from "./paint";
import { parseDrawingRecord } from "./layer-storage";
import { renderPaintLayers } from "./layers";
import { hasPaintAfterClear } from "./progress";

export async function renderSavedThumbnail(id: string, raw: string, signal: AbortSignal) {
  const record = parseDrawingRecord(raw);
  if (Array.isArray(record) && !hasPaintAfterClear(record)) return null;
  const paint = document.createElement("canvas");
  paint.width = PAPER;
  paint.height = PAPER_HEIGHT;
  const ctx = paint.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const mask = new Uint8Array(PAPER * PAPER_HEIGHT);
  let art: HTMLImageElement | null = null;
  if (id !== "blank") {
    art = new Image();
    art.src = "/drawing/" + id + ".webp";
    await art.decode();
    if (signal.aborted) return null;
    ctx.drawImage(art, 0, 0, PAPER, PAPER_HEIGHT);
    const pixels = ctx.getImageData(0, 0, PAPER, PAPER_HEIGHT).data;
    for (let index = 0; index < mask.length; index++) mask[index] = Number(pixels[4 * index] < 192);
  }
  if (signal.aborted) return null;
  const outline = sealOutlineGaps(mask, PAPER, PAPER_HEIGHT);
  if (Array.isArray(record)) replay(ctx, outline, record);
  else renderPaintLayers(ctx, outline, record);
  const thumb = document.createElement("canvas");
  thumb.width = 180;
  thumb.height = 240;
  const output = thumb.getContext("2d");
  if (!output) return null;
  output.fillStyle = "#fff";
  output.fillRect(0, 0, thumb.width, thumb.height);
  output.drawImage(paint, 0, 0, thumb.width, thumb.height);
  if (art) {
    output.globalCompositeOperation = "multiply";
    output.drawImage(art, 0, 0, thumb.width, thumb.height);
  }
  return thumb.toDataURL("image/png");
}

export function SavedArtworkPreview({ id, raw }: { id: string; raw: string }) {
  const target = useRef<HTMLSpanElement>(null);
  const [preview, setPreview] = useState<{ raw: string; src: string } | null>(null);
  useEffect(() => {
    const node = target.current;
    if (!node) return;
    const controller = new AbortController();
    let frame = 0;
    let started = false;
    let observer: IntersectionObserver | undefined;
    const start = () => {
      if (started || controller.signal.aborted) return;
      started = true;
      observer?.disconnect();
      frame = requestAnimationFrame(() => {
        void renderSavedThumbnail(id, raw, controller.signal)
          .then((src) => {
            if (src && !controller.signal.aborted) setPreview({ raw, src });
          })
          .catch(() => {
            // A missing offline original or damaged record leaves the cover visible.
          });
      });
    };
    if (typeof IntersectionObserver === "undefined") start();
    else {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) start();
      }, { rootMargin: "100px" });
      observer.observe(node);
    }
    return () => {
      controller.abort();
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [id, raw]);
  const src = preview?.raw === raw ? preview.src : null;
  return (
    <span ref={target} className="studio-art-preview" style={{ display: "grid", placeItems: "center", width: "100%", height: "100%", minHeight: 0 }}>
      {src ? (
        <img src={src} alt="معاينة رسمتك المحفوظة" data-saved-artwork-preview="" width={180} height={240} />
      ) : id === "blank" ? (
        <FilePlus2 size={64} aria-hidden="true" />
      ) : (
        <img src={"/drawing/" + id + "-cover.webp"} alt="" loading="lazy" width={300} height={400} />
      )}
    </span>
  );
}
