import type { LayeredDrawing } from "./layers";

// Immutable document snapshots share completed marks and unchanged layers.
// Bound the session history; the saved document itself is never truncated.
export const MAX_LAYER_HISTORY = 60;

export interface LayerHistory {
  past: readonly LayeredDrawing[];
  present: LayeredDrawing;
  future: readonly LayeredDrawing[];
}

export function createLayerHistory(drawing: LayeredDrawing): LayerHistory {
  return { past: [], present: drawing, future: [] };
}

export function commitLayerHistory(history: LayerHistory, next: LayeredDrawing): LayerHistory {
  if (next === history.present) return history;
  return {
    past: [...history.past, history.present].slice(-MAX_LAYER_HISTORY),
    present: next,
    future: [],
  };
}

// Selecting a layer is navigation, not a destructive edit. Keep redo intact.
export function selectHistoryLayer(history: LayerHistory, id: string): LayerHistory {
  if (!history.present.layers.some((layer) => layer.id === id))
    throw new Error("Unknown drawing layer");
  if (history.present.activeLayerId === id) return history;
  return { ...history, present: { ...history.present, activeLayerId: id } };
}

function retainSelection(snapshot: LayeredDrawing, current: LayeredDrawing): LayeredDrawing {
  const id = current.activeLayerId;
  if (snapshot.activeLayerId === id || !snapshot.layers.some((layer) => layer.id === id)) return snapshot;
  return { ...snapshot, activeLayerId: id };
}

export function stepLayerHistory(history: LayerHistory, back: boolean): LayerHistory {
  if (back) {
    const previous = history.past[history.past.length - 1];
    if (!previous) return history;
    return {
      past: history.past.slice(0, -1),
      present: retainSelection(previous, history.present),
      future: [history.present, ...history.future],
    };
  }
  const next = history.future[0];
  if (!next) return history;
  return {
    past: [...history.past, history.present].slice(-MAX_LAYER_HISTORY),
    present: retainSelection(next, history.present),
    future: history.future.slice(1),
  };
}
