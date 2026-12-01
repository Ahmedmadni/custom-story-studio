import { PAPER, PAPER_HEIGHT, type Point } from "./paint";

type PointerPosition = { clientX: number; clientY: number };
type PaperBounds = { left: number; top: number; width: number; height: number };

// Use one geometry snapshot per dispatched event, including coalesced samples.
export function paperPoint(sample: PointerPosition, box: PaperBounds): Point | null {
  if (
    ![sample.clientX, sample.clientY, box.left, box.top, box.width, box.height].every(Number.isFinite) ||
    box.width <= 0 ||
    box.height <= 0
  ) {
    return null;
  }
  const scale = (distance: number, length: number, max: number) =>
    Math.max(0, Math.min(max - 1, Math.round((distance * max) / length)));
  return [
    scale(sample.clientX - box.left, box.width, PAPER),
    scale(sample.clientY - box.top, box.height, PAPER_HEIGHT),
  ];
}

/** Visit coalesced samples in timestamp order and always include the dispatched
 * event. Iterate the browser-owned list directly; do not spread it into a new
 * array on every high-frequency pen movement. */
export function visitPointerSamples<T>(
  coalesced: readonly T[] | undefined,
  dispatched: T,
  visit: (sample: T) => void,
): void {
  if (coalesced?.length) {
    for (let index = 0; index < coalesced.length; index++) visit(coalesced[index]);
  }
  visit(dispatched);
}
