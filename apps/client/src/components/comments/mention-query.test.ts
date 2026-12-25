import { describe, expect, it } from "bun:test";
import { insertMention, matchMentions, mentionQueryAt } from "./mention-query";

const people = [
  { id: "1", name: "Olive Owner" },
  { id: "2", name: "Eddie Editor" },
];

describe("mentionQueryAt", () => {
  it("reads what follows an @ that starts a word, up to the caret", () => {
    expect(mentionQueryAt("hey @ol", 7)).toEqual({ at: 4, text: "ol" });
    expect(mentionQueryAt("hey @ol", 5)).toEqual({ at: 4, text: "" });
    expect(mentionQueryAt("@Olive O", 8)).toEqual({ at: 0, text: "Olive O" });
  });

  it("is nothing in an address, after a space, or on a later line", () => {
    expect(mentionQueryAt("me@host", 7)).toBeNull();
    expect(mentionQueryAt("meet @ five", 11)).toBeNull();
    expect(mentionQueryAt("@ol\nnext", 8)).toBeNull();
  });
});

describe("matchMentions", () => {
  it("matches the start of any word of a name", () => {
    expect(matchMentions(people, "")).toHaveLength(2);
    expect(matchMentions(people, "own")).toEqual([people[0]!]);
    expect(matchMentions(people, "eddie e")).toEqual([people[1]!]);
    expect(matchMentions(people, "zed")).toEqual([]);
  });

  it("stops offering a name that is finished", () => {
    expect(matchMentions(people, "Olive Owner ")).toEqual([]);
  });
});

describe("insertMention", () => {
  it("puts the whole name in place and the caret after it", () => {
    expect(
      insertMention("hey @ol now", { at: 4, text: "ol" }, "Olive Owner")
    ).toEqual({ content: "hey @Olive Owner now", caret: 17 });
    expect(insertMention("@", { at: 0, text: "" }, "Eddie Editor")).toEqual({
      content: "@Eddie Editor ",
      caret: 14,
    });
  });
});
