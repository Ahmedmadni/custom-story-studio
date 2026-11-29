// Coalesce expensive whole-stroke redraws without coalescing input samples.
export function createPreviewFrames(
  request: (callback: () => void) => number,
  cancel: (id: number) => void,
) {
  let frame: number | null = null;
  let pending: (() => void) | null = null;

  function clear() {
    if (frame !== null) cancel(frame);
    frame = null;
    pending = null;
  }

  return {
    schedule(draw: () => void) {
      pending = draw;
      if (frame !== null) return;
      frame = request(() => {
        frame = null;
        const latest = pending;
        pending = null;
        latest?.();
      });
    },
    flush() {
      const latest = pending;
      clear();
      latest?.();
    },
    cancel: clear,
  };
}
