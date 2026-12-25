import type { FeedChange, FeedEntry, ProjectFeed } from "@workspace/api/api";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FormatProvider } from "@workspace/ui/components/format-provider";
import { DEFAULT_FORMAT_PREFS } from "@workspace/ui/lib/formatters";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { customField } from "@/fields/custom-field-fixture";
import { LOW, SEEDED_SCALE, URGENT } from "@/fields/priority-fixture";

const clientApi = await import("@/lib/client-api");
const readFeed = mock<typeof clientApi.clientGetProjectFeed>();
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetProjectFeed: readFeed,
}));
const { ActivityList } = await import("./ActivityList");

afterEach(cleanup);
beforeEach(() => readFeed.mockReset());

const change = (overrides: Partial<FeedChange> = {}): FeedChange => ({
  kind: "change",
  id: 1,
  createdAt: "2026-03-01T10:00:00.000Z",
  projectId: 5,
  entityType: "track",
  entityId: 7,
  userId: "u1",
  action: "updated",
  changes: null,
  commentId: null,
  user: { id: "u1", name: "Ellis" } as FeedChange["user"],
  entityName: "Intro",
  comment: null,
  ...overrides,
});

const work = (
  overrides: Partial<Extract<FeedEntry, { kind: "work" }>> = {}
): FeedEntry => ({
  kind: "work",
  day: "2026-03-01",
  createdAt: "2026-03-01T10:00:00.000Z",
  entityType: "track",
  entityId: 7,
  entityName: "Low Tide",
  saves: 0,
  versions: [],
  addedBy: [],
  ...overrides,
});

const feedOf = (
  entries: FeedEntry[],
  rest: Partial<ProjectFeed> = {}
): ProjectFeed => ({ entries, names: {}, next: null, ...rest });

const VOCABULARIES = {
  statuses: [
    { id: 3, name: "Writing" },
    { id: 4, name: "Mixing" },
  ],
  priorityLevels: SEEDED_SCALE,
  customFields: [
    customField(1, "Mood", "select", [
      { id: "a1", label: "Dark" },
      { id: "b2", label: "Mellow" },
    ]),
    customField(4, "Cleared", "checkbox"),
  ],
};

const NAMES = {
  "track:282": "Harbour",
  "project:9": "Sketchbook",
  "project:5": "Low Tide",
  "user:u2": "Priya",
};

function list(feed: ProjectFeed, props: { excerpt?: boolean } = {}) {
  return (
    <FormatProvider prefs={DEFAULT_FORMAT_PREFS} zone="UTC" renderedAt={0}>
      <ActivityList
        feed={feed}
        projectId={5}
        vocabularies={VOCABULARIES}
        {...props}
      />
    </FormatProvider>
  );
}

/** What one entry says, without when it happened. */
function sentence(entry: FeedEntry, names: Record<string, string> = NAMES) {
  const { container, unmount } = render(list(feedOf([entry], { names })));
  const li = container.querySelector("li")!;
  li.querySelector("time")!.remove();
  const text = li.textContent!.replace(/\s+/g, " ").trim();
  unmount();
  return text;
}

const edited = (
  changes: Record<string, [unknown, unknown]>,
  on: Partial<FeedChange> = {}
) =>
  sentence(
    change({
      changes: Object.fromEntries(
        Object.entries(changes).map(([field, [from, to]]) => [
          field,
          { from, to },
        ])
      ),
      ...on,
    })
  );

const SET = { entityType: "session", entityName: "Intro v3" } as const;
const COLLECTION = { entityType: "collection", entityName: "EP" } as const;
const PROJECT = { entityType: "project", entityName: "Low Tide" } as const;

describe("what an edit is called", () => {
  it.each([
    [
      edited({ title: ["Idea 4", "Intro"] }),
      "Ellis renamed the track Intro from “Idea 4” to “Intro”",
    ],
    [
      edited({ statusId: [3, 4] }),
      "Ellis moved the track Intro from Writing to Mixing",
    ],
    [
      edited({ priorityId: [LOW.id, URGENT.id] }),
      "Ellis set the priority of the track Intro to Urgent",
    ],
    [
      edited({ rootNote: [null, "F#"], scale: [null, "major"] }),
      "Ellis set the key of the track Intro to F# major",
    ],
    [
      edited({ tempo: ["120", "124"] }),
      "Ellis set the tempo of the track Intro to 124 BPM",
    ],
    [
      edited({ isrc: ["X", null] }),
      "Ellis cleared the ISRC of the track Intro",
    ],
    [
      edited({ trackId: [null, 282] }, SET),
      "Ellis linked the set Intro v3 to Harbour",
    ],
    [
      edited({ trackId: [282, null] }, SET),
      "Ellis unlinked the set Intro v3 from Harbour",
    ],
    [
      edited({ main: [false, true] }, SET),
      "Ellis made the set Intro v3 the main set",
    ],
    [
      edited({ labels: [["a"], ["a", "live"]] }),
      "Ellis added the label “live” to the track Intro",
    ],
    [
      edited({ versions: [["v2 mix.wav"], null] }),
      "Ellis removed the version “v2 mix.wav” from the track Intro",
    ],
    [
      edited({ versionMovedTo: ["v2 mix.wav", "Outro"] }),
      "Ellis moved the version “v2 mix.wav” from the track Intro to “Outro”",
    ],
    [
      edited({ versionMovedFrom: ["Outro", "v1 mix.wav"] }),
      "Ellis moved the version “v1 mix.wav” to the track Intro from “Outro”",
    ],
    [
      edited({ projectId: [9, 5] }),
      "Ellis moved the track Intro from Sketchbook to Low Tide",
    ],
    [
      edited({ owner: ["u1", "u2"] }, PROJECT),
      "Ellis handed the project Low Tide over to Priya",
    ],
    [
      edited({ status: [null, "Demo 10%"] }, PROJECT),
      "Ellis added the status “Demo 10%” to the project Low Tide",
    ],
    [
      edited({ cf_1: ["a1", "b2"] }),
      "Ellis set Mood on the track Intro to Mellow",
    ],
    [
      edited({ cf_4: [false, true] }),
      "Ellis set Cleared on the track Intro to Yes",
    ],
  ])("%s", (said, expected) => {
    expect(said).toBe(expected);
  });

  it("lists several edits made at once under one sentence", () => {
    expect(edited({ title: ["A", "Intro"], tempo: [null, "98"] })).toBe(
      "Ellis updated the track IntroRenamed from “A” to “Intro”Set the tempo to 98 BPM"
    );
  });

  it("never shows an id, a field's own name or a raw value, whatever a row holds", () => {
    const said = [
      edited({ trackId: [282, 99_999] }, SET),
      edited({ statusId: [3, 77_777] }),
      edited({ priorityId: [88_888, 66_666] }),
      edited({ projectId: [55_555, 5] }),
      edited({ owner: ["u1", "raw-user-id"] }, PROJECT),
      edited({ cf_999: ["raw", "values"] }),
      edited({ structure: [null, { tracks: [{ name: "raw" }] }] }, SET),
      edited({ someColumnFromLater: [44_444, 33_333] }),
      sentence(
        change({ action: "deleted", entityName: null, entityId: 22_222 })
      ),
      sentence(
        change({ action: "created", entityName: null, entityId: 22_222 })
      ),
      sentence(change({ user: null, changes: null })),
    ];
    for (const line of said) {
      expect(line).not.toMatch(
        /\d{5}|raw|cf_|Id\b|[a-z][A-Z]|[{}[\]]|null|undefined/
      );
    }
    expect(said[0]).toBe(
      "Ellis linked the set Intro v3 to a track since deleted"
    );
    expect(said[1]).toBe("Ellis changed the status of the track Intro");
    expect(said[5]).toBe("Ellis updated the track Intro");
    expect(said[8]).toBe("Ellis deleted a track");
    expect(said[9]).toBe("Ellis created a track since deleted");
    expect(said[10]).toBe("Someone updated the track Intro");
  });

  it("says what a tracklist gained and lost, with the titles a press away", () => {
    const before = ["One", "Two", "Three"];
    expect(edited({ tracks: [before, [...before, "Four"]] }, COLLECTION)).toBe(
      "Ellis added the track “Four” to the collection EP"
    );
    expect(
      edited({ trackOrder: [before, ["Three", "One", "Two"]] }, COLLECTION)
    ).toContain("Ellis reordered the tracks of the collection EP");

    const after = ["Two", "Three", "Four", "Two"];
    render(
      list(
        feedOf([
          change({
            ...COLLECTION,
            changes: {
              tracks: { from: before, to: after },
              trackOrder: { from: before, to: after },
            },
          }),
        ])
      )
    );
    expect(screen.getByText("Added 2 tracks")).toBeTruthy();
    expect(screen.getByText("Removed the track “One”")).toBeTruthy();
    expect(screen.queryByText("Four")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the tracks" }));
    expect(screen.getByText("Four")).toBeTruthy();
    expect(screen.queryByText("Three")).toBeNull();
  });
});

describe("the other entries", () => {
  it("counts a day's saves and names the versions that came with them", () => {
    expect(sentence(work({ saves: 16, versions: [9] }))).toBe(
      "Low Tide: 16 saves, new version v9"
    );
    expect(sentence(work({ versions: [2, 3], addedBy: ["Priya"] }))).toBe(
      "Low Tide: new versions v2, v3 from Priya"
    );
  });

  it("quotes a comment and links its moment, and links nothing deleted", () => {
    render(
      list(
        feedOf([
          change({
            action: "commented",
            commentId: 42,
            comment: {
              excerpt: "Too quiet here",
              positionMs: 112_000,
              version: 3,
              fromGuest: false,
            },
          }),
          change({ id: 2, action: "deleted", entityName: "Gone", entityId: 9 }),
        ])
      )
    );
    expect(screen.getByText("Too quiet here")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "1:52" }).getAttribute("href")
    ).toBe("/project/5/track/7?version=3&t=112&comment=42");
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Intro", "1:52", "Too quiet here"]
    );
  });

  it("says a comment came from a guest, ahead of the name they chose, and on which version", () => {
    const said = sentence(
      change({
        action: "commented",
        commentId: 43,
        user: { id: "g1", name: "Dana" } as FeedChange["user"],
        comment: {
          excerpt: "Love it",
          positionMs: null,
          version: 2,
          fromGuest: true,
        },
      })
    );
    expect(said).toBe("Guest Dana commented on the track Intro v2Love it");
  });
});

describe("reading further back", () => {
  const named = (id: number, entityName: string) => change({ id, entityName });
  const shown = () =>
    screen.getAllByRole("link").map((link) => link.textContent);

  it("loads older entries after the last, until there are none", async () => {
    render(list(feedOf([named(3, "C"), named(2, "B")], { next: "cursor" })));
    readFeed.mockResolvedValueOnce(feedOf([named(2, "B"), named(1, "A")]));

    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => expect(shown()).toEqual(["C", "B", "A"]));
    expect(readFeed.mock.calls[0]).toMatchObject([
      5,
      { before: "cursor", kind: undefined },
    ]);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("asks the server for one kind, rather than sifting what is loaded", async () => {
    render(list(feedOf([named(3, "C")], { next: "cursor" })));
    expect(
      screen.getByRole("option", { name: "Latest activity" })
    ).toBeTruthy();
    readFeed.mockResolvedValueOnce(feedOf([named(1, "Old one")]));

    fireEvent.change(screen.getByLabelText("Filter activity"), {
      target: { value: "archived" },
    });
    await waitFor(() => expect(shown()).toEqual(["Old one"]));
    expect(readFeed.mock.calls[0]![1]).toMatchObject({
      kind: "archived",
      before: undefined,
    });
  });

  it("keeps what is shown when a read fails, and offers it again", async () => {
    render(list(feedOf([named(3, "C")], { next: "cursor" })));
    readFeed.mockResolvedValueOnce({ error: "no" });
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(shown()).toEqual(["C"]);

    readFeed.mockResolvedValueOnce(feedOf([named(2, "B")]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(shown()).toEqual(["C", "B"]));
  });

  it("puts a refresh's news on top of the older entries already loaded", async () => {
    const { rerender } = render(
      list(feedOf([named(3, "C"), named(2, "B")], { next: "cursor" }))
    );
    readFeed.mockResolvedValueOnce(feedOf([named(1, "A")]));
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => expect(shown()).toEqual(["C", "B", "A"]));

    rerender(list(feedOf([named(4, "D"), named(3, "C")], { next: "newer" })));
    expect(shown()).toEqual(["D", "C", "B", "A"]);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("offers neither in an excerpt", () => {
    render(
      list(feedOf([named(3, "C")], { next: "cursor" }), { excerpt: true })
    );
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
    expect(screen.queryByLabelText("Filter activity")).toBeNull();
  });
});
