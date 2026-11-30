import { PAPER, PAPER_HEIGHT, replay, type Mark } from "./paint";
import { renderPaintLayers, type LayeredDrawing } from "./layers";

/** Snapshot completed work without changing the visible canvas or its history. */
export function composeArtwork(
  visible: HTMLCanvasElement,
  outline: Uint8Array,
  marks: Mark[],
  activeStroke: boolean,
  art: HTMLImageElement | null,
  createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
) {
  const makeCanvas = () => {
    const canvas = createCanvas();
    canvas.width = PAPER;
    canvas.height = PAPER_HEIGHT;
    return canvas;
  };
  const output = makeCanvas();
  const ctx = output.getContext("2d")!;
  let paint = visible;
  if (activeStroke) {
    // Some tools still draw directly onto the visible canvas before pointer-up.
    // Rebuild only completed strokes on a transparent layer so erasers work.
    paint = makeCanvas();
    replay(paint.getContext("2d")!, outline, marks);
  }
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, PAPER, PAPER_HEIGHT);
  ctx.drawImage(paint, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  if (art) ctx.drawImage(art, 0, 0, PAPER, PAPER_HEIGHT);
  return output;
}

/** Export the committed layer stack, excluding in-progress pointer input. */
export function composeLayeredArtwork(
  drawing: LayeredDrawing,
  outline: Uint8Array,
  art: HTMLImageElement | null,
  createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
) {
  const paint = createCanvas();
  paint.width = PAPER;
  paint.height = PAPER_HEIGHT;
  const context = paint.getContext("2d");
  if (!context) throw new Error("Artwork canvas unavailable");
  renderPaintLayers(context, outline, drawing, createCanvas);
  return composeArtwork(paint, outline, [], false, art, createCanvas);
}
