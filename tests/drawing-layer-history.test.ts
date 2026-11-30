import { describe, expect, it } from "bun:test";
import { addPaintLayer, appendLayerMark, fromFlatHistory, movePaintLayer, updatePaintLayer } from "../src/features/games/drawing/layers";
import { commitLayerHistory, createLayerHistory, MAX_LAYER_HISTORY, selectHistoryLayer, stepLayerHistory } from "../src/features/games/drawing/layer-history";
import type { Mark } from "../src/features/games/drawing/paint";

const mark: Mark = { tool: "ink", color: "#123456", size: 12, points: [[10, 10]] };

describe("layer document undo and redo", () => {
  it("restores strokes and structural layer edits together", () => {
    let history = createLayerHistory(fromFlatHistory([mark]));
    history = commitLayerHistory(history, addPaintLayer(history.present, "top", "تفاصيل"));
    history = commitLayerHistory(history, appendLayerMark(history.present, mark));
    history = commitLayerHistory(history, updatePaintLayer(history.present, "top", { opacity: 0.5, visible: false }));
    history = commitLayerHistory(history, movePaintLayer(history.present, "top", 0));
    const final = history.present;
    history = stepLayerHistory(history, true);
    expect(history.present.layers[1].id).toBe("top");
    history = stepLayerHistory(history, true);
    expect(history.present.layers[1].visible).toBe(true);
    history = stepLayerHistory(history, true);
    expect(history.present.layers[1].marks).toEqual([]);
    history = stepLayerHistory(history, true);
    expect(history.present.layers.length).toBe(1);
    for (let i = 0; i < 4; i++) history = stepLayerHistory(history, false);
    expect(history.present.layers).toEqual(final.layers);
  });

  it("recovers a removed layer with all its marks", () => {
    const initial = appendLayerMark(addPaintLayer(fromFlatHistory([mark]), "top", "Details"), mark);
    let history = createLayerHistory(initial);
    history = commitLayerHistory(history, { ...initial, activeLayerId: "base", layers: [initial.layers[0]] });
    history = stepLayerHistory(history, true);
    expect(history.present.layers[1]).toEqual(initial.layers[1]);
    history = stepLayerHistory(history, false);
    expect(history.present.layers.length).toBe(1);
    expect(initial.layers[1].marks).toEqual([mark]);
  });

  it("keeps selection out of undo history and preserves redo while navigating", () => {
    const initial = addPaintLayer(fromFlatHistory([]), "top", "Details");
    let history = createLayerHistory(initial);
    history = commitLayerHistory(history, appendLayerMark(history.present, mark));
    history = stepLayerHistory(history, true);
    history = selectHistoryLayer(history, "base");
    expect(history.past.length).toBe(0);
    expect(history.future.length).toBe(1);
    history = stepLayerHistory(history, false);
    expect(history.present.activeLayerId).toBe("base");
    expect(history.present.layers[1].marks).toEqual([mark]);
    expect(() => selectHistoryLayer(history, "missing")).toThrow();
  });

  it("invalidates redo on a new edit and treats reference-equal commits as no-ops", () => {
    let history = createLayerHistory(fromFlatHistory([]));
    expect(commitLayerHistory(history, history.present)).toBe(history);
    expect(stepLayerHistory(history, true)).toBe(history);
    expect(stepLayerHistory(history, false)).toBe(history);
    history = commitLayerHistory(history, appendLayerMark(history.present, mark));
    history = stepLayerHistory(history, true);
    history = commitLayerHistory(history, appendLayerMark(history.present, { ...mark, color: "#abcdef" }));
    expect(history.future.length).toBe(0);
    expect(history.present.layers[0].marks[0].color).toBe("#abcdef");
  });

  it("bounds undo snapshots without dropping artwork", () => {
    let history = createLayerHistory(fromFlatHistory([]));
    for (let i = 0; i < MAX_LAYER_HISTORY + 5; i++)
      history = commitLayerHistory(history, appendLayerMark(history.present, mark));
    expect(history.past.length).toBe(MAX_LAYER_HISTORY);
    expect(history.present.layers[0].marks.length).toBe(MAX_LAYER_HISTORY + 5);
    for (let i = 0; i < MAX_LAYER_HISTORY; i++) history = stepLayerHistory(history, true);
    expect(history.present.layers[0].marks.length).toBe(5);
    expect(history.future.length).toBe(MAX_LAYER_HISTORY);
  });
});
