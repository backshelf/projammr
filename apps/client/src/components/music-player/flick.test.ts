import { flickCommits } from "@/components/music-player/flick";
import { describe, expect, it } from "bun:test";

/** How far the mini-player's strip can travel before it is at its stop. */
const REACH = 48;

describe("flickCommits", () => {
  it("commits a slow drag that reached the stop or a fast flick past the distance threshold", () => {
    expect(flickCommits(REACH, 0.05, REACH)).toBe(true);
    expect(flickCommits(44, 1.2, REACH)).toBe(true);
  });

  it("refuses short slow drags, fast twitches under the distance, and exact boundary values", () => {
    expect(flickCommits(20, 0.05, REACH)).toBe(false);
    expect(flickCommits(20, 1.2, REACH)).toBe(false);
    expect(flickCommits(40, 0.6, 400)).toBe(false);
  });
});
