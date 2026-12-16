import { expect, test } from "bun:test";
import {
  readGuestPuzzleProgress, recordGuestPuzzleCompletion, visiblePuzzleProgress,
} from "../src/features/puzzles/puzzle-progress";

function storageFixture() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
}

test("guest storage never imports the previous shared account and guest cache", () => {
  const storage = storageFixture();
  storage.setItem("hekayati_puzzle_progress_v1", JSON.stringify({
    private: { puzzleId: "private", stars: 3, bestScore: 3, attempts: 11, completed: true },
  }));
  expect(readGuestPuzzleProgress(storage)).toEqual({});
  recordGuestPuzzleCompletion(storage, {}, "personal", 2);
  expect(Object.keys(readGuestPuzzleProgress(storage))).toEqual(["personal"]);
});

test("cached guest results preserve the best score and count zero-star completions", () => {
  const storage = storageFixture();
  const first = recordGuestPuzzleCompletion(storage, {}, "pattern", 0, "2026-12-16T00:00:00Z");
  expect(first.pattern).toMatchObject({ stars: 0, attempts: 1, completed: true });
  recordGuestPuzzleCompletion(storage, {}, "pattern", 3);
  recordGuestPuzzleCompletion(storage, {}, "pattern", 1);
  expect(readGuestPuzzleProgress(storage).pattern).toMatchObject({
    stars: 3, bestScore: 3, attempts: 3, completed: true,
  });
});

test("switching or signing out cannot render the previous account snapshot", () => {
  const progress = recordGuestPuzzleCompletion(storageFixture(), {}, "pattern", 2);
  const snapshot = { scope: "user:first", progress };
  expect(visiblePuzzleProgress(snapshot, "user:first")).toBe(progress);
  expect(visiblePuzzleProgress(snapshot, "user:second")).toEqual({});
  expect(visiblePuzzleProgress(snapshot, "guest")).toEqual({});
  expect(visiblePuzzleProgress(snapshot, "pending")).toEqual({});
});

test("storage failures do not prevent a guest from finishing a puzzle", () => {
  const storage = {
    getItem() { throw new Error("Storage blocked"); },
    setItem() { throw new Error("Storage blocked"); },
  };
  const first = recordGuestPuzzleCompletion(storage, {}, "pattern", 2);
  const second = recordGuestPuzzleCompletion(storage, first, "pattern", 1);
  expect(second.pattern).toMatchObject({ attempts: 2, bestScore: 2, completed: true });
});
