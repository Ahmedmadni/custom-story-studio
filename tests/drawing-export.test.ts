import { describe, expect, it } from "bun:test";
import { composeArtwork } from "../src/features/games/drawing/export-artwork";
import { PAPER, PAPER_HEIGHT, type Mark } from "../src/features/games/drawing/paint";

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
