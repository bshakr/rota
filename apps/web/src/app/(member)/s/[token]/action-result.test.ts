import { describe, expect, it } from "vitest";

import { coverErrorFallback } from "./action-result";

describe("coverErrorFallback", () => {
  it("has a sentence for each stand-in rejection", () => {
    expect(coverErrorFallback({ error: "cover_away" }, "x")).toBe("That housemate is away for this turn.");
    expect(coverErrorFallback({ error: "stand_in_turn" }, "x")).toBe(
      "Someone is standing in for this turn, so it can't be taken back. It can still be handed on.",
    );
    expect(coverErrorFallback({ error: "away_for_turn" }, "x")).toBe(
      "You're away, so your stand-in looks after this turn.",
    );
  });

  it("falls back to the caller's sentence for anything else", () => {
    expect(coverErrorFallback({ error: "past_shift" }, "Try again.")).toBe("Try again.");
  });
});
