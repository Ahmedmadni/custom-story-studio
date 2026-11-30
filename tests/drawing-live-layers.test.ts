import { describe, expect, it } from "bun:test";
import { createLiveLayerRenderer } from "../src/features/games/drawing/live-layers";
import { addPaintLayer, appendLayerMark, fromFlatHistory, updatePaintLayer, applyLayerCommand } from "../src/features/games/drawing/layers";
import type { Mark } from "../src/features/games/drawing/paint";

const first: Mark = { tool: "ink", color: "#123456", size: 12, points: [[10, 10]] };
const second: Mark = { ...first, points: [[20, 20]] };
const third: Mark = { ...first, points: [[30, 30]] };
const clear: Mark = { tool: "clear", color: "#ffffff", size: 1, points: [[0, 0]] };

function fixture() {
  function surface() {
    const actions: string[] = [];
    const ctx = {
      save() {}, restore() {}, setTransform() {}, beginPath() {},
      clearRect() { actions.push("clear"); },
      arc(x: number) { actions.push("paint:" + x); },
      fill() {}, drawImage() { actions.push("composite"); },
    } as unknown as CanvasRenderingContext2D;
    return { actions, ctx, canvas: { getContext: () => ctx } as unknown as HTMLCanvasElement };
  }
  const output = surface();
  const surfaces: ReturnType<typeof surface>[] = [];
  const renderer = createLiveLayerRenderer(() => {
    const next = surface();
    surfaces.push(next);
    return next.canvas;
  });
  return { renderer, output, surfaces, outline: new Uint8Array() };
}

describe("incremental layer raster cache", () => {
  it("draws only new marks on append and redo, but rebuilds on undo", () => {
    const f = fixture();
    const base = fromFlatHistory([first]);
    const next = appendLayerMark(base, second);
    f.renderer.render(f.output.ctx, f.outline, base);
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10"]);
    f.renderer.render(f.output.ctx, f.outline, next);
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10", "paint:20"]);
    f.renderer.render(f.output.ctx, f.outline, base);
    expect(f.surfaces[0].actions.slice(-2)).toEqual(["clear", "paint:10"]);
    f.renderer.render(f.output.ctx, f.outline, next);
    expect(f.surfaces[0].actions.at(-1)).toBe("paint:20");
    expect(f.surfaces[0].actions.filter(x => x === "clear")).toHaveLength(2);
  });

  it("keeps unaffected layers cached and isolates drafts from committed pixels", () => {
    const f = fixture();
    const base = appendLayerMark(addPaintLayer(fromFlatHistory([first]), "top", "Details"), second);
    f.renderer.render(f.output.ctx, f.outline, base);
    f.renderer.render(f.output.ctx, f.outline, base, third);
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10"]);
    expect(f.surfaces[1].actions).toEqual(["clear", "paint:20"]);
    expect(f.surfaces[2].actions).toEqual(["clear", "composite", "paint:30"]);
    f.renderer.render(f.output.ctx, f.outline, appendLayerMark(base, third));
    expect(f.surfaces[1].actions).toEqual(["clear", "paint:20", "paint:30"]);
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10"]);
    f.renderer.render(f.output.ctx, f.outline, updatePaintLayer(base, "base", { opacity: 0.4 }));
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10"]);
  });

  it("handles appended clear and reconstructs on divergent history or changed outline", () => {
    const f = fixture();
    const base = fromFlatHistory([first]);
    const cleared = appendLayerMark(base, clear);
    f.renderer.render(f.output.ctx, f.outline, base);
    f.renderer.render(f.output.ctx, f.outline, cleared);
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10", "clear"]);
    f.renderer.render(f.output.ctx, f.outline, appendLayerMark(cleared, third));
    expect(f.surfaces[0].actions.at(-1)).toBe("paint:30");
    f.renderer.render(f.output.ctx, f.outline, fromFlatHistory([second, third]));
    expect(f.surfaces[0].actions.slice(-3)).toEqual(["clear", "paint:20", "paint:30"]);
    f.renderer.render(f.output.ctx, new Uint8Array(), base);
    expect(f.surfaces).toHaveLength(2);
    expect(f.surfaces[1].actions).toEqual(["clear", "paint:10"]);
    f.renderer.reset();
    f.renderer.render(f.output.ctx, f.outline, base);
    expect(f.surfaces).toHaveLength(3);
  });
});

describe("recorded snapshot memory management", () => {
  it("does not replay identical mark references from a new snapshot array", () => {
    const f = fixture();
    const base = fromFlatHistory([first, second]);
    f.renderer.render(f.output.ctx, f.outline, base);
    const equivalent = updatePaintLayer(fromFlatHistory([first, second]), "base", { opacity: .5 });
    f.renderer.render(f.output.ctx, f.outline, equivalent);
    expect(f.surfaces[0].actions).toEqual(["clear", "paint:10", "paint:20"]);
    f.renderer.render(f.output.ctx, f.outline, fromFlatHistory([first, third]));
    expect(f.surfaces[0].actions.slice(-3)).toEqual(["clear", "paint:10", "paint:30"]);
  });
  it("releases removed layers, invalidated outlines and the draft surface on reset", () => {
    const f = fixture();
    const base = addPaintLayer(fromFlatHistory([first]), "top", "Top");
    f.renderer.render(f.output.ctx, f.outline, base, third);
    expect(f.surfaces).toHaveLength(3);
    f.renderer.render(f.output.ctx, f.outline, applyLayerCommand(base, { type: "remove", id: "top" }));
    expect(f.surfaces[1].canvas.width).toBe(0);
    expect(f.surfaces[1].canvas.height).toBe(0);
    f.renderer.render(f.output.ctx, new Uint8Array(), fromFlatHistory([first]));
    expect(f.surfaces[0].canvas.width).toBe(0);
    f.renderer.reset();
    expect(f.surfaces.every(surface => surface.canvas.width === 0 && surface.canvas.height === 0)).toBe(true);
  });
});
