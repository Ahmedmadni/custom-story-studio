import { describe, expect, it } from "bun:test";
import { composeArtwork, composeLayeredArtwork } from "../src/features/games/drawing/export-artwork";
import { PAPER, PAPER_HEIGHT, type Mark } from "../src/features/games/drawing/paint";

import { addPaintLayer, fromFlatHistory, updatePaintLayer } from "../src/features/games/drawing/layers";
import { hasSavedArtwork } from "../src/features/games/drawing/progress";

describe("completed artwork export", () => {
  function fixture() {
    const drawn: unknown[] = [];
    const actions: string[] = [];
    const ctx = {
      fillRect: () => actions.push("white"),
      drawImage: (source: unknown) => drawn.push(source),
      clearRect: () => actions.push("clear"),
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => actions.push("paint"),
    } as unknown as CanvasRenderingContext2D;
    const visible = {} as HTMLCanvasElement;
    const art = {} as HTMLImageElement;
    const created: HTMLCanvasElement[] = [];
    const createCanvas = () => {
      const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
      created.push(canvas);
      return canvas;
    };
    return { drawn, actions, visible, art, created, createCanvas };
  }

  it("rebuilds only completed marks on a separate layer during an active stroke", () => {
    const f = fixture();
    const marks: Mark[] = [
      { tool: "pencil", color: "#123456", size: 10, points: [[1, 1]] },
      { tool: "clear", color: "#ffffff", size: 1, points: [[0, 0]] },
      { tool: "pencil", color: "#123456", size: 10, points: [[2, 2]] },
    ];
    const snapshot = composeArtwork(f.visible, new Uint8Array(PAPER * PAPER_HEIGHT), marks, true, f.art, f.createCanvas);
    expect(snapshot).toBe(f.created[0]);
    expect(f.created).toHaveLength(2);
    expect(f.drawn).toEqual([f.created[1], f.art]);
    expect(f.actions).toEqual(["clear", "paint", "white"]);
    expect(marks).toHaveLength(3);
    expect(snapshot.width).toBe(PAPER);
    expect(snapshot.height).toBe(PAPER_HEIGHT);
  });

  it("uses the finished visible canvas without unnecessary replay", () => {
    const f = fixture();
    composeArtwork(f.visible, new Uint8Array(PAPER * PAPER_HEIGHT), [], false, null, f.createCanvas);
    expect(f.created).toHaveLength(1);
    expect(f.drawn).toEqual([f.visible]);
    expect(f.actions).toEqual(["white"]);
  });
});

describe("layered artwork export and discovery", () => {
  it("keeps hidden and configured empty documents discoverable", () => {
    const mark: Mark = { tool: "ink", color: "#123456", size: 10, points: [[1, 1]] };
    const hidden = updatePaintLayer(fromFlatHistory([mark]), "base", { visible: false });
    expect(hasSavedArtwork(JSON.stringify(hidden))).toBe(true);
    expect(hasSavedArtwork(JSON.stringify(addPaintLayer(fromFlatHistory([]), "top", "Details")))).toBe(true);
    expect(hasSavedArtwork(JSON.stringify({ ...hidden, activeLayerId: "missing" }))).toBe(false);
    expect(hasSavedArtwork("[]")).toBe(false);
  });

  it("composites visible layers in stack order with their opacity, then adds the fixed outline", () => {
    let drawing = addPaintLayer(fromFlatHistory([]), "hidden", "Hidden");
    drawing = updatePaintLayer(drawing, "hidden", { visible: false });
    drawing = addPaintLayer(drawing, "top", "Top");
    drawing = updatePaintLayer(drawing, "base", { opacity: 0.7 });
    drawing = updatePaintLayer(drawing, "top", { opacity: 0.4 });
    const calls: { target: number; source: unknown; alpha: number; mode: string }[] = [];
    const canvases: HTMLCanvasElement[] = [];
    const createCanvas = () => {
      const target = canvases.length;
      const context = {
        globalAlpha: 1, globalCompositeOperation: "source-over",
        save() {}, restore() {}, setTransform() {}, clearRect() {}, fillRect() {},
        drawImage(source: unknown) {
          calls.push({ target, source, alpha: this.globalAlpha, mode: this.globalCompositeOperation });
        },
      };
      const canvas = { getContext: () => context } as unknown as HTMLCanvasElement;
      canvases.push(canvas);
      return canvas;
    };
    const art = {} as HTMLImageElement;
    const result = composeLayeredArtwork(drawing, new Uint8Array(PAPER * PAPER_HEIGHT), art, createCanvas);
    expect(result).toBe(canvases[2]);
    expect(result.width).toBe(PAPER);
    expect(result.height).toBe(PAPER_HEIGHT);
    expect(calls).toEqual([
      { target: 0, source: canvases[1], alpha: 0.7, mode: "source-over" },
      { target: 0, source: canvases[1], alpha: 0.4, mode: "source-over" },
      { target: 2, source: canvases[0], alpha: 1, mode: "source-over" },
      { target: 2, source: art, alpha: 1, mode: "multiply" },
    ]);
  });
});
