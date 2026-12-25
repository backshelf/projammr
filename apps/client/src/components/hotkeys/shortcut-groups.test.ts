import { shortcutGroups } from "@/components/hotkeys/shortcut-groups";
import type { ListedCommand } from "@/components/commands/types";
import { describe, expect, it } from "bun:test";

const command = (
  id: string,
  group: ListedCommand["group"],
  key: string,
  extra: Partial<ListedCommand> = {}
) =>
  ({
    id,
    label: id,
    group,
    keys: [key],
    available: true,
    run: () => {},
    ...extra,
  }) as ListedCommand;

const names = (groups: ReturnType<typeof shortcutGroups>) =>
  groups.map(([group]) => group);

describe("shortcutGroups", () => {
  it("puts the page's own groups before the ones that work anywhere, and other pages' last", () => {
    const listed = [
      command("search", "General", "/"),
      command("next-row", "Table", "j", { scope: "table" }),
      command("next-card", "Board", "l", { scope: "board", available: false }),
    ];
    expect(names(shortcutGroups(listed))).toEqual([
      "Table",
      "General",
      "Board",
    ]);
  });

  it("reads the ten seek digits as one line until one of them is rebound", () => {
    const tenths = Array.from({ length: 10 }, (_, tenth) =>
      command(`seek-to-${tenth}`, "Playback", String(tenth))
    );
    const [[, merged] = []] = shortcutGroups(tenths);
    expect(merged).toEqual([
      {
        id: "seek-to-tenth",
        label: "Seek to 0–90%",
        combos: ["0", "9"],
        available: true,
      },
    ]);

    const rebound = tenths.with(5, command("seek-to-5", "Playback", "shift+5"));
    const [[, separate] = []] = shortcutGroups(rebound);
    expect(separate).toHaveLength(10);
  });

  it("filters by every typed word, across a line's group and label", () => {
    const listed = [
      command("t", "Go to", "g t", { label: "Tracks" }),
      command("n", "New", "n t", { label: "Track" }),
    ];
    expect(names(shortcutGroups(listed, "new track"))).toEqual(["New"]);
    expect(names(shortcutGroups(listed, "track"))).toEqual(["Go to", "New"]);
    expect(shortcutGroups(listed, "reverb")).toEqual([]);
  });
});
