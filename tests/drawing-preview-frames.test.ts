import { describe, expect, it } from "bun:test";
import { createPreviewFrames } from "../src/features/games/drawing/preview-frames";

function fixture() {
  let nextId = 0;
  const queue = new Map<number, () => void>();
  const frames = createPreviewFrames(
    (callback) => {
      const id = ++nextId;
      queue.set(id, callback);
      return id;
    },
    (id) => { queue.delete(id); },
  );
  function tick() {
    const work = [...queue.values()];
    queue.clear();
    work.forEach((callback) => callback());
  }
  return { frames, queue, tick };
}

describe("drawing preview frame batching", () => {
  it("renders only the latest preview once per frame while preserving samples", () => {
    const { frames, queue, tick } = fixture();
    const points: number[] = [];
    const painted: number[][] = [];
    for (let i = 0; i < 100; i++) {
      points.push(i);
      frames.schedule(() => painted.push([...points]));
    }
    expect(queue.size).toBe(1);
    expect(painted).toHaveLength(0);
    tick();
    expect(painted).toEqual([points]);
    frames.schedule(() => painted.push([100]));
    tick();
    expect(painted).toHaveLength(2);
  });

  it("flushes the last samples synchronously before commit without a duplicate frame", () => {
    const { frames, queue, tick } = fixture();
    const painted: number[] = [];
    frames.schedule(() => painted.push(1));
    frames.schedule(() => painted.push(2));
    frames.flush();
    expect(painted).toEqual([2]);
    expect(queue.size).toBe(0);
    tick();
    frames.flush();
    expect(painted).toEqual([2]);
  });

  it("discards canceled previews and allows a new stroke", () => {
    const { frames, queue, tick } = fixture();
    const painted: number[] = [];
    frames.schedule(() => painted.push(1));
    frames.cancel();
    expect(queue.size).toBe(0);
    tick();
    frames.flush();
    expect(painted).toEqual([]);
    frames.schedule(() => painted.push(2));
    tick();
    expect(painted).toEqual([2]);
  });
});
