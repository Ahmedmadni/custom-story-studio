import { applyMark, PAPER, PAPER_HEIGHT, replay, type Mark } from "./paint";
import type { LayeredDrawing } from "./layers";

/** Cache committed layer rasters by immutable mark-array identity. */
export function createLiveLayerRenderer(createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas")) {
  const cached = new Map<string, { marks: Mark[]; canvas: HTMLCanvasElement }>();
  let lastOutline: Uint8Array | undefined;
  let scratch: HTMLCanvasElement | undefined;
  function makeCanvas() {
    const canvas = createCanvas();
    canvas.width = PAPER;
    canvas.height = PAPER_HEIGHT;
    return canvas;
  }
  return {
    render(output: CanvasRenderingContext2D, outline: Uint8Array, drawing: LayeredDrawing, draft?: Mark) {
      if (outline !== lastOutline) {
        cached.clear();
        lastOutline = outline;
      }
      for (const id of cached.keys()) {
        if (!drawing.layers.some(layer => layer.id === id)) cached.delete(id);
      }
      output.save();
      try {
        output.setTransform(1, 0, 0, 1, 0, 0);
        output.globalCompositeOperation = "source-over";
        output.globalAlpha = 1;
        output.clearRect(0, 0, PAPER, PAPER_HEIGHT);
        for (const layer of drawing.layers) {
          if (!layer.visible || layer.opacity === 0) continue;
          let entry = cached.get(layer.id);
          if (!entry || entry.marks !== layer.marks) {
            const canvas = entry?.canvas ?? makeCanvas();
            const context = canvas.getContext("2d", { willReadFrequently: true })!;
            // A committed append (including redo) can update the cached surface
            // directly. Undo, replaced histories and changed outlines must replay.
            // The document engine shares immutable completed mark references.
            const previous = entry?.marks;
            if (previous && previous.length < layer.marks.length &&
                previous.every((mark, index) => mark === layer.marks[index])) {
              for (let index = previous.length; index < layer.marks.length; index++) {
                applyMark(context, outline, layer.marks[index]);
              }
            } else {
              replay(context, outline, layer.marks);
            }
            entry = { marks: layer.marks, canvas };
            cached.set(layer.id, entry);
          }
          let source = entry.canvas;
          if (draft && drawing.activeLayerId === layer.id) {
            scratch ??= makeCanvas();
            const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
            ctx.clearRect(0, 0, PAPER, PAPER_HEIGHT);
            ctx.drawImage(source, 0, 0);
            applyMark(ctx, outline, draft);
            source = scratch;
          }
          output.globalAlpha = layer.opacity;
          output.drawImage(source, 0, 0);
        }
      } finally {
        output.restore();
      }
    },
    reset() {
      cached.clear();
      scratch = undefined;
      lastOutline = undefined;
    },
  };
}
