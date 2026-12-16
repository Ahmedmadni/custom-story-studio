import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { recordPuzzleCompletion as recordPuzzleCompletionServer } from "@/features/games/progress.functions";
import {
  emptyProgress,
  readGuestPuzzleProgress,
  recordGuestPuzzleCompletion,
  visiblePuzzleProgress,
  type ProgressMap,
} from "./puzzle-progress";

const guestStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
};

function usePuzzleProgressSnapshot(puzzleId?: string) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id;
  const scope = authLoading ? "pending" : userId ? `user:${userId}` : "guest";
  const [snapshot, setSnapshot] = useState({ scope: "pending", progress: {} as ProgressMap });
  const [loadedScope, setLoadedScope] = useState("");
  const fetchGeneration = useRef(0);
  const mutationRevision = useRef(0);
  const progress = visiblePuzzleProgress(snapshot, scope);

  useEffect(() => {
    if (authLoading) return;
    const generation = ++fetchGeneration.current;
    const revision = mutationRevision.current;
    const invalidate = () => { ++fetchGeneration.current; };
    if (!userId) {
      setSnapshot({ scope, progress: readGuestPuzzleProgress(guestStorage) });
      setLoadedScope(scope);
      return invalidate;
    }

    void (async () => {
      try {
        const query = supabase
          .from("game_progress")
          .select("game_key, best_score, rounds_played, last_played_at")
          .eq("user_id", userId);
        const { data } = await (puzzleId === undefined
          ? query.like("game_key", "puzzle_%")
          : query.eq("game_key", `puzzle_${puzzleId}`));
        if (generation !== fetchGeneration.current || revision !== mutationRevision.current || !data) return;
        const next: ProgressMap = Object.fromEntries(data.flatMap((row) => {
          if (!row.game_key.startsWith("puzzle_")) return [];
          const id = row.game_key.slice("puzzle_".length);
          const stars = row.best_score ?? 0;
          const attempts = row.rounds_played ?? 0;
          return [[id, {
            puzzleId: id, stars, bestScore: stars, attempts,
            completed: attempts > 0, lastPlayedAt: row.last_played_at ?? "",
          }]];
        }));
        setSnapshot({ scope, progress: next });
      } catch {
        // Fail closed: never substitute guest or another account's results.
      } finally {
        if (generation === fetchGeneration.current) setLoadedScope(scope);
      }
    })();
    return invalidate;
  }, [authLoading, userId, puzzleId, scope]);

  return {
    scope, progress, userId, authLoading,
    loading: authLoading || loadedScope !== scope,
    setSnapshot, setLoadedScope, fetchGeneration, mutationRevision,
  };
}

export function useAllPuzzleProgress() {
  const { progress, loading, userId } = usePuzzleProgressSnapshot();
  return { progress, loading, isSignedIn: Boolean(userId) };
}

export function usePuzzleProgress(puzzleId: string) {
  const { scope, progress, userId, authLoading, setSnapshot, setLoadedScope, fetchGeneration, mutationRevision } =
    usePuzzleProgressSnapshot(puzzleId);
  const recordCompletionServer = useServerFn(recordPuzzleCompletionServer);

  async function recordCompletion(stars: number) {
    if (authLoading || !puzzleId || !Number.isFinite(stars)) return;
    const safeStars = Math.max(0, Math.min(3, Math.round(stars)));

    if (userId) {
      const generation = fetchGeneration.current;
      const saved = await recordCompletionServer({ data: { puzzleId, stars: safeStars } });
      if (generation !== fetchGeneration.current) return;
      // An earlier read or mutation cannot overwrite the completed result.
      ++mutationRevision.current;
      const next = { puzzleId, ...saved, completed: saved.attempts > 0 };
      setSnapshot((state) => {
        const current = visiblePuzzleProgress(state, scope);
        if ((current[puzzleId]?.attempts ?? 0) > next.attempts) return state;
        return { scope, progress: { ...current, [puzzleId]: next } };
      });
      setLoadedScope(scope);
    } else {
      const next = recordGuestPuzzleCompletion(guestStorage, progress, puzzleId, safeStars);
      setSnapshot({ scope, progress: next });
    }
  }

  return {
    progress: Object.hasOwn(progress, puzzleId) ? progress[puzzleId] : emptyProgress(puzzleId),
    recordCompletion, isSignedIn: Boolean(userId), authLoading, scope,
  };
}
