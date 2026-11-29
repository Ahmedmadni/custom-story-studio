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
