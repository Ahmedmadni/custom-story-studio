import { expect, test } from "bun:test";
import { choiceCompletionStars } from "../src/features/puzzles/choice-completion";

test("partial and out-of-range rounds never produce a completion", () => {
  expect(choiceCompletionStars(0, 8, 0)).toBeUndefined();
  expect(choiceCompletionStars(7, 8, 7)).toBeUndefined();
  expect(choiceCompletionStars(9, 8, 8)).toBeUndefined();
});

test("the last answer counts, including zero-star completed attempts", () => {
  expect(choiceCompletionStars(8, 8, 7)).toBe(3);
  expect(choiceCompletionStars(8, 8, 5)).toBe(2);
  expect(choiceCompletionStars(8, 8, 1)).toBe(1);
  expect(choiceCompletionStars(8, 8, 0)).toBe(0);
});
