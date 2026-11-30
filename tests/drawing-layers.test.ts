import { describe, expect, it } from "bun:test";
import {
  applyLayerCommand, addPaintLayer, appendLayerMark, fromFlatHistory, isLayeredDrawing,
  MAX_PAINT_LAYERS, movePaintLayer, renderPaintLayers, updatePaintLayer,
} from "../src/features/games/drawing/layers";
import { type Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 12, points: [[10, 10], [20, 20]] };
const clear: Mark = { tool: "clear", color: "#ffffff", size: 1, points: [[0, 0]] };

describe("isolated drawing layers", () => {
  it("wraps existing history without changing it", () => {
    const original = [mark, clear, mark];
    const drawing = fromFlatHistory(original);
    expect(isLayeredDrawing(drawing)).toBe(true);
    expect(drawing.layers[0].marks).toEqual(original);
    expect(drawing.layers[0].marks).not.toBe(original);
    const next = appendLayerMark(drawing, mark);
    expect(next.layers[0].marks.length).toBe(4);
    expect(original.length).toBe(3);
    expect(drawing.layers[0].marks.length).toBe(3);
  });

  it("isolates editing, reordering, opacity and visibility", () => {
    const base = fromFlatHistory([mark]);
    let drawing = addPaintLayer(base, "detail", "تفاصيل");
    drawing = appendLayerMark(drawing, mark);
    drawing = appendLayerMark(drawing, clear);
    expect(drawing.layers[0].marks).toEqual([mark]);
    expect(drawing.layers[1].marks).toEqual([mark, clear]);
    drawing = updatePaintLayer(drawing, "detail", { opacity: 0.3, name: "ألوان" });
    drawing = movePaintLayer(drawing, "detail", 0);
    expect(drawing.layers.map((layer) => layer.id)).toEqual(["detail", "base"]);
    expect(drawing.layers[0].opacity).toBe(0.3);
    drawing = updatePaintLayer(drawing, "detail", { visible: false });
    expect(() => appendLayerMark(drawing, mark)).toThrow();
    expect(base.layers.length).toBe(1);
  });

  it("rejects malformed records, invalid settings, duplicates and excessive layers", () => {
    const base = fromFlatHistory([]);
    expect(isLayeredDrawing([])).toBe(false);
    expect(isLayeredDrawing({ ...base, activeLayerId: "missing" })).toBe(false);
    expect(isLayeredDrawing({ ...base, version: 3 })).toBe(false);
    expect(isLayeredDrawing({ ...base, layers: [{ ...base.layers[0], marks: [null] }] })).toBe(false);
    expect(() => addPaintLayer(base, "base", "duplicate")).toThrow();
    expect(() => updatePaintLayer(base, "base", { opacity: NaN })).toThrow();
    expect(() => updatePaintLayer(base, "base", { opacity: 1.1 })).toThrow();
    expect(() => updatePaintLayer(base, "base", { name: " " })).toThrow();
    expect(() => movePaintLayer(base, "base", -1)).toThrow();
    let drawing = base;
    for (let i = 1; i < MAX_PAINT_LAYERS; i++) drawing = addPaintLayer(drawing, "layer" + i, "Layer " + i);
    expect(() => addPaintLayer(drawing, "overflow", "Overflow")).toThrow();
  });

  it("composites only visible layers in stack order with their own opacity", () => {
    let drawing = fromFlatHistory([]);
    drawing = updatePaintLayer(drawing, "base", { opacity: 0.7 });
    drawing = addPaintLayer(drawing, "hidden", "Hidden");
    drawing = updatePaintLayer(drawing, "hidden", { visible: false });
    drawing = addPaintLayer(drawing, "top", "Top");
    drawing = updatePaintLayer(drawing, "top", { opacity: 0.3 });
    let clears = 0;
    const scratch = {
      getContext: () => ({ clearRect: () => { clears++; } }),
    } as unknown as HTMLCanvasElement;
    const alphas: number[] = [];
    const output = {
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      clearRect: () => {},
      globalAlpha: 1,
      drawImage() { alphas.push(this.globalAlpha); },
    } as unknown as CanvasRenderingContext2D;
    renderPaintLayers(output, new Uint8Array(), drawing, () => scratch);
    expect(alphas).toEqual([0.7, 0.3]);
    expect(clears).toBe(2);
  });
});

describe("layer panel commands", () => {
  it("selects, adds, moves and updates layers without mutating earlier snapshots", () => {
    const original = fromFlatHistory([mark]);
    let drawing = applyLayerCommand(original, { type: "add", id: "detail", name: "تفاصيل" });
    expect(drawing.activeLayerId).toBe("detail");
    drawing = applyLayerCommand(drawing, { type: "select", id: "base" });
    expect(drawing.activeLayerId).toBe("base");
    drawing = applyLayerCommand(drawing, { type: "move", id: "base", to: 1 });
    expect(drawing.layers.map(layer => layer.id)).toEqual(["detail", "base"]);
    drawing = applyLayerCommand(drawing, { type: "update", id: "detail", change: { visible: false, opacity: 0 } });
    expect(drawing.layers[0].visible).toBe(false);
    expect(drawing.layers[0].opacity).toBe(0);
    expect(original.layers.length).toBe(1);
    expect(original.layers[0].marks).toEqual([mark]);
  });
  it("selects a neighboring layer after deletion and protects the last layer", () => {
    let drawing = addPaintLayer(fromFlatHistory([mark]), "detail", "تفاصيل");
    drawing = appendLayerMark(drawing, clear);
    const before = drawing;
    drawing = applyLayerCommand(drawing, { type: "remove", id: "detail" });
    expect(drawing.activeLayerId).toBe("base");
    expect(drawing.layers[0].marks).toEqual([mark]);
    expect(before.layers[1].marks).toEqual([clear]);
    expect(() => applyLayerCommand(drawing, { type: "remove", id: "base" })).toThrow();
    expect(() => applyLayerCommand(drawing, { type: "select", id: "missing" })).toThrow();
  });
});

describe("layer naming and locks", () => {
  it("protects marks and deletion while allowing visibility and names to change", () => {
    let drawing = addPaintLayer(fromFlatHistory([mark]), "top", "Details");
    drawing = appendLayerMark(drawing, mark);
    const original = drawing;
    drawing = applyLayerCommand(drawing, { type: "update", id: "top", change: { locked: true, name: "تفاصيل" } });
    expect(isLayeredDrawing(drawing)).toBe(true);
    expect(drawing.layers[1].name).toBe("تفاصيل");
    expect(() => appendLayerMark(drawing, clear)).toThrow();
    expect(() => appendLayerMark(drawing, { ...mark, tool: "eraser" })).toThrow();
    expect(() => appendLayerMark(drawing, { ...mark, tool: "fill" })).toThrow();
    expect(() => appendLayerMark(drawing, mark)).toThrow();
    expect(() => applyLayerCommand(drawing, { type: "remove", id: "top" })).toThrow();
    drawing = updatePaintLayer(drawing, "top", { visible: false });
    expect(drawing.layers[1].locked).toBe(true);
    drawing = updatePaintLayer(drawing, "top", { visible: true, locked: false });
    expect(appendLayerMark(drawing, mark).layers[1].marks).toHaveLength(2);
    expect(original.layers[1].locked).toBeUndefined();
    expect(isLayeredDrawing({ ...drawing, layers: [{ ...drawing.layers[0], locked: "false" }] })).toBe(false);
  });
});
