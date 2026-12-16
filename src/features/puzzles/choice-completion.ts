export function choiceCompletionStars(answered: number, total: number, score: number): number | undefined {
  if (total < 1 || answered !== total) return undefined;
  const ratio = score / total;
  return ratio >= 0.85 ? 3 : ratio >= 0.6 ? 2 : ratio > 0 ? 1 : 0;
}
