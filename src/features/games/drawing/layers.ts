import { isMark, PAPER, PAPER_HEIGHT, replay, type Mark } from "./paint";

export const MAX_PAINT_LAYERS = 6;
export interface PaintLayer {
  id: string;
  name: string;
  visible: boolean;
  locked?: boolean;
  opacity: number;
  marks: Mark[];
}
export interface LayeredDrawing {
  version: 2;
  activeLayerId: string;
  // Bottom to top. The original coloring outline remains outside this stack.
  layers: PaintLayer[];
}

export function isLayeredDrawing(value: unknown): value is LayeredDrawing {
  if (!value || typeof value !== "object") return false;
  const drawing = value as Partial<LayeredDrawing>;
  if (drawing.version !== 2 || !Array.isArray(drawing.layers) ||
      drawing.layers.length < 1 || drawing.layers.length > MAX_PAINT_LAYERS) return false;
  const ids = new Set<string>();
  for (const layer of drawing.layers) {
    if (!layer || typeof layer !== "object" ||
        typeof layer.id !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(layer.id) ||
        ids.has(layer.id) || typeof layer.name !== "string" ||
        !layer.name.trim() || layer.name.length > 60 ||
        typeof layer.visible !== "boolean" || (layer.locked !== undefined && typeof layer.locked !== "boolean") || typeof layer.opacity !== "number" ||
        !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1 ||
        !Array.isArray(layer.marks) || !layer.marks.every(isMark)) return false;
    ids.add(layer.id);
  }
  return typeof drawing.activeLayerId === "string" && ids.has(drawing.activeLayerId);
}

// The existing flat history maps to one layer; no migration or write occurs here.
export function fromFlatHistory(marks: readonly Mark[]): LayeredDrawing {
  return {
    version: 2,
    activeLayerId: "base",
    layers: [{ id: "base", name: "طبقة الرسم", visible: true, opacity: 1, marks: [...marks] }],
  };
}

export function addPaintLayer(drawing: LayeredDrawing, id: string, name: string): LayeredDrawing {
  const next: LayeredDrawing = {
    ...drawing, activeLayerId: id,
    layers: [...drawing.layers, { id, name, visible: true, opacity: 1, marks: [] }],
  };
  if (!isLayeredDrawing(next)) throw new Error("Invalid or excessive drawing layers");
  return next;
}

export function updatePaintLayer(
  drawing: LayeredDrawing,
  id: string,
  change: Partial<Pick<PaintLayer, "name" | "visible" | "opacity" | "locked">>,
): LayeredDrawing {
  if (!drawing.layers.some((layer) => layer.id === id)) throw new Error("Unknown drawing layer");
  const next = {
    ...drawing,
    layers: drawing.layers.map((layer) => layer.id === id ? {
      ...layer,
      name: change.name ?? layer.name,
      visible: change.visible ?? layer.visible,
      opacity: change.opacity ?? layer.opacity,
      ...(change.locked !== undefined ? { locked: change.locked } : {}),
    } : layer),
  };
  if (!isLayeredDrawing(next)) throw new Error("Invalid layer settings");
  return next;
}

export function movePaintLayer(drawing: LayeredDrawing, id: string, to: number): LayeredDrawing {
  const from = drawing.layers.findIndex((layer) => layer.id === id);
  if (from < 0 || !Number.isInteger(to) || to < 0 || to >= drawing.layers.length)
    throw new Error("Invalid layer position");
  const layers = [...drawing.layers];
  const [layer] = layers.splice(from, 1);
  layers.splice(to, 0, layer);
  return { ...drawing, layers };
}

export function appendLayerMark(drawing: LayeredDrawing, mark: Mark): LayeredDrawing {
  const active = drawing.layers.find((layer) => layer.id === drawing.activeLayerId);
  if (!active?.visible || active.locked || !isMark(mark)) throw new Error("Cannot paint on this layer");
  return {
    ...drawing,
    layers: drawing.layers.map((layer) => layer.id === active.id
      ? { ...layer, marks: [...layer.marks, mark] } : layer),
  };
}

// Reuse a single isolated full-resolution scratch surface. Erasers, fills and
// clears operate on their own layer; only completed layers reach the composite.
export function renderPaintLayers(
  output: CanvasRenderingContext2D,
  outline: Uint8Array,
  drawing: LayeredDrawing,
  createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
) {
  const scratch = createCanvas();
  scratch.width = PAPER;
  scratch.height = PAPER_HEIGHT;
  const context = scratch.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Layer canvas unavailable");
  output.save();
  try {
    output.setTransform(1, 0, 0, 1, 0, 0);
    output.globalCompositeOperation = "source-over";
    output.globalAlpha = 1;
    output.clearRect(0, 0, PAPER, PAPER_HEIGHT);
    for (const layer of drawing.layers) {
      if (!layer.visible || layer.opacity === 0) continue;
      replay(context, outline, layer.marks);
      output.globalAlpha = layer.opacity;
      output.drawImage(scratch, 0, 0);
    }
  } finally {
    output.restore();
  }
}

export type LayerCommand =
  | { type: "add"; id: string; name: string }
  | { type: "select"; id: string }
  | { type: "update"; id: string; change: Partial<Pick<PaintLayer, "name" | "visible" | "opacity" | "locked">> }
  | { type: "move"; id: string; to: number }
  | { type: "remove"; id: string };

export function applyLayerCommand(drawing: LayeredDrawing, command: LayerCommand): LayeredDrawing {
  if (command.type === "add") return addPaintLayer(drawing, command.id, command.name);
  const index = drawing.layers.findIndex((layer) => layer.id === command.id);
  if (index < 0) throw new Error("Unknown drawing layer");
  switch (command.type) {
    case "select":
      return drawing.activeLayerId === command.id ? drawing : { ...drawing, activeLayerId: command.id };
    case "update":
      return updatePaintLayer(drawing, command.id, command.change);
    case "move":
      return index === command.to ? drawing : movePaintLayer(drawing, command.id, command.to);
    case "remove": {
      if (drawing.layers.length === 1) throw new Error("Cannot remove the final layer");
      if (drawing.layers[index].locked) throw new Error("Cannot remove a locked layer");
      const layers = drawing.layers.filter((layer) => layer.id !== command.id);
      const activeLayerId = drawing.activeLayerId === command.id
        ? layers[Math.min(index, layers.length - 1)].id : drawing.activeLayerId;
      return { ...drawing, layers, activeLayerId };
    }
  }
}
