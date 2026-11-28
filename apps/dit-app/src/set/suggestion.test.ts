import { describe, expect, test } from "bun:test";

import type { Clause } from "../ipc";
import {
  following,
  isOn,
  toggled,
  typed,
  untouched,
  written,
  type Composer,
} from "./suggestion";

const tracks: Clause = { kind: "tracks", text: "+1 track" };
const eq: Clause = { kind: "devices", text: "+EQ Eight on Bass" };
const tempo: Clause = { kind: "tempo", text: "tempo 120 \u2192 124" };
const clauses = [tracks, eq, tempo];

const afterClicks = (...clicks: Clause[]): Composer =>
  clicks.reduce(
    (box, clause) => toggled(following(box, clauses), clauses, clause),
    untouched(clauses)
  );

describe("commit suggestion composer", () => {
  test("starts with all clauses on and toggles first, middle, last, all, and re-enabled clauses", () => {
    const box = untouched(clauses);
    expect(box.text).toBe("+1 track, +EQ Eight on Bass, tempo 120 \u2192 124");
    expect(clauses.map((c) => isOn(box, c))).toEqual([true, true, true]);

    expect(afterClicks(tracks).text).toBe(
      "+EQ Eight on Bass, tempo 120 \u2192 124"
    );
    expect(afterClicks(eq).text).toBe("+1 track, tempo 120 \u2192 124");
    expect(clauses.map((c) => isOn(afterClicks(eq), c))).toEqual([
      true,
      false,
      true,
    ]);
    expect(afterClicks(tempo).text).toBe("+1 track, +EQ Eight on Bass");
    expect(afterClicks(tracks, eq, tempo).text).toBe("");
    expect(afterClicks(eq, eq).text).toBe(
      "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124"
    );
  });

  test("preserves typed/written text over suggestion updates and strips/appends commas cleanly on chip toggles", () => {
    const edited = typed(untouched(clauses), "tightened the kick, +1 track");
    expect(clauses.map((c) => isOn(edited, c))).toEqual([true, false, false]);
    expect(following(edited, [{ kind: "scenes", text: "+2 scenes" }])).toBe(
      edited
    );

    expect(
      toggled(typed(untouched(clauses), "a, +EQ Eight on Bass, b"), clauses, eq)
        .text
    ).toBe("a, b");
    expect(
      toggled(typed(untouched(clauses), "a, +EQ Eight on Bass"), clauses, eq)
        .text
    ).toBe("a");
    expect(
      toggled(typed(untouched(clauses), "+EQ Eight on Bass, b"), clauses, eq)
        .text
    ).toBe("b");
    expect(
      toggled(typed(untouched(clauses), "+EQ Eight on Bass"), clauses, eq).text
    ).toBe("");
    expect(
      toggled(typed(afterClicks(eq), "kick tightened"), clauses, eq).text
    ).toBe("kick tightened, +EQ Eight on Bass");
    expect(toggled(typed(untouched(clauses), ""), clauses, tempo).text).toBe(
      "tempo 120 \u2192 124"
    );

    const draft = written("half a thought");
    expect(draft.edited).toBe(true);
    expect(following(draft, clauses)).toBe(draft);
  });

  test("follows live suggestion changes while untouched, keeps active drops, and forgets vanished drops", () => {
    const box = untouched(clauses);
    expect(following(box, clauses)).toBe(box);
    expect(
      following(box, [tracks, { kind: "scenes", text: "+2 scenes" }]).text
    ).toBe("+1 track, +2 scenes");

    const dropped = afterClicks(eq);
    expect(following(dropped, [eq, tempo, tracks]).text).toBe(
      "tempo 120 \u2192 124, +1 track"
    );
    const gone = following(dropped, [tracks, tempo]);
    expect(gone.dropped).toEqual([]);
    expect(following(gone, clauses).text).toBe(
      "+1 track, +EQ Eight on Bass, tempo 120 \u2192 124"
    );
  });
});
