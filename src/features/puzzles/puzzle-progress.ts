export interface PuzzleProgress {
  puzzleId: string;
  stars: number;
  bestScore: number;
  attempts: number;
  completed: boolean;
  lastPlayedAt: string;
}

export type ProgressMap = Record<string, PuzzleProgress>;
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

// The old shared key also contains authenticated results and cannot be safely imported.
const GUEST_KEY = "hekayati_puzzle_guest_progress_v2";

export const emptyProgress = (puzzleId: string): PuzzleProgress => ({
  puzzleId,
  stars: 0,
  bestScore: 0,
  attempts: 0,
  completed: false,
  lastPlayedAt: "",
});

export function readGuestPuzzleProgress(storage: Storage): ProgressMap {
  try {
    const data: unknown = JSON.parse(storage.getItem(GUEST_KEY) ?? "{}");
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).filter(([id, item]) =>
      item && item.puzzleId === id && typeof item.lastPlayedAt === "string" &&
      Number.isInteger(item.stars) && item.stars >= 0 && item.stars <= 3 &&
      item.bestScore === item.stars && Number.isSafeInteger(item.attempts) &&
      item.attempts >= 0 && typeof item.completed === "boolean",
    ));
  } catch {
    return {};
  }
}

export function recordGuestPuzzleCompletion(
  storage: Storage,
  current: ProgressMap,
  puzzleId: string,
  stars: number,
  now = new Date().toISOString(),
): ProgressMap {
  const previous = { ...current, ...readGuestPuzzleProgress(storage) };
  const progress = Object.hasOwn(previous, puzzleId) ? previous[puzzleId] : emptyProgress(puzzleId);
  const bestScore = Math.max(progress.bestScore, stars);
  const next = { ...previous, [puzzleId]: {
    puzzleId,
    stars: bestScore,
    bestScore,
    attempts: progress.attempts + 1,
    completed: true,
    lastPlayedAt: now,
  } };
  try {
    storage.setItem(GUEST_KEY, JSON.stringify(next));
  } catch {
    // In restricted browsers, preserve the current session even without device storage.
  }
  return next;
}

export function visiblePuzzleProgress(
  snapshot: { scope: string; progress: ProgressMap },
  scope: string,
): ProgressMap {
  return snapshot.scope === scope ? snapshot.progress : {};
}
