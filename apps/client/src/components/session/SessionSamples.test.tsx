import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";

const copied: string[] = [];
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => async (text: string) => {
    copied.push(text);
    return true;
  },
}));

const { SessionSamples } = await import("./SessionSamples");

type Sample = {
  path: string;
  kind: "project" | "outside" | "library";
  status: "present" | "missing" | "unknown";
  held: boolean;
  object: string | null;
  otherSessions: number;
};

const KICK = "/Users/demo/Samples/Kicks/Invented Kick 01.wav";
const CHOP = "/Users/demo/Samples/Vox/Invented Vocal Chop.wav";
const SNARE = "/Users/demo/Library/Invented Library Snare.wav";
const PAD = "C:\\Users\\demo\\Samples\\Invented Pad Loop.wav";

const sample = (path: string, overrides: Partial<Sample> = {}): Sample => ({
  path,
  kind: "project",
  status: "present",
  held: false,
  object: null,
  otherSessions: 0,
  ...overrides,
});

const renderSamples = (
  samples: Sample[],
  defaults = DEFAULT_SHELL.inventoryDefaults.samples,
  repoId: number | null = null
) =>
  render(
    <SessionSamples
      session={{ id: 7, projectId: 3, repoId, samples }}
      defaults={defaults}
    />
  );

const hrefOf = (link: HTMLElement) =>
  new URL(link.getAttribute("href") ?? "", "http://localhost");

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest("li");
  if (!row) throw new Error(`no row for ${name}`);
  return row;
};

afterEach(cleanup);

describe("SessionSamples", () => {
  it("links shared samples to the samples page using otherSessions and passing library=1 for library samples", () => {
    renderSamples([
      sample(KICK, { otherSessions: 2 }),
      sample(SNARE, { kind: "library", otherSessions: 1 }),
    ]);

    const kickLink = within(rowOf("Invented Kick 01.wav")).getByRole("link");
    expect(kickLink.textContent).toContain("in 2 other sets");
    const kickHref = hrefOf(kickLink);
    expect(kickHref.pathname).toBe("/project/3/samples");
    expect(kickHref.searchParams.get("sample")).toBe(KICK);
    expect(kickHref.searchParams.has("library")).toBe(false);

    const snareLink = within(rowOf("Invented Library Snare.wav")).getByRole(
      "link"
    );
    expect(snareLink.textContent).toContain("in 1 other set");
    const snareHref = hrefOf(snareLink);
    expect(snareHref.searchParams.get("library")).toBe("1");
    expect(snareHref.searchParams.get("sample")).toBe(SNARE);
  });

  it("writes its links against the viewer's samples-page defaults", () => {
    renderSamples(
      [
        sample(KICK, { otherSessions: 1 }),
        sample(SNARE, { kind: "library", otherSessions: 1 }),
      ],
      { show: "all", library: true, stock: false }
    );

    const [kick, snare] = screen.getAllByRole("link").map(hrefOf);
    expect(kick?.searchParams.get("library")).toBe("0");
    expect(snare?.searchParams.has("library")).toBe(false);
  });

  it("omits reach links when otherSessions is 0", () => {
    renderSamples([sample(KICK, { otherSessions: 0 })]);
    expect(screen.getByText("Invented Kick 01.wav")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("surfaces missing-sample and Collect All and Save warnings only when relevant", () => {
    const { unmount } = renderSamples([
      sample(KICK),
      sample(SNARE, { kind: "library" }),
      sample(PAD, { status: "unknown" }),
    ]);
    expect(screen.queryByText(/can't find/)).toBeNull();
    expect(screen.queryByText(/Collect All/)).toBeNull();
    unmount();

    renderSamples([
      sample(CHOP, { status: "missing" }),
      sample(KICK, { kind: "outside" }),
    ]);
    expect(
      screen.getByText("Live can't find 1 sample, listed first.")
    ).toBeTruthy();
    expect(
      screen.getByText(
        "1 sample lives outside the project. Collect All and Save in Live copies it in."
      )
    ).toBeTruthy();
  });

  it("does not offer Collect All and Save for a file Live cannot find", () => {
    renderSamples([sample(CHOP, { kind: "outside", status: "missing" })]);
    expect(screen.queryByText(/Collect All/)).toBeNull();
    expect(screen.getByText(/choose Locate/)).toBeTruthy();
  });

  it("lists missing files first, copies their paths, and folds the rest", async () => {
    const found = Array.from({ length: 14 }, (_, n) =>
      sample(`/Users/demo/Samples/Loop ${n}.wav`)
    );
    renderSamples([
      ...found,
      sample(CHOP, { status: "missing" }),
      sample(PAD, { status: "missing" }),
    ]);
    const rows = () =>
      screen.getAllByRole("listitem").map((row) => row.textContent ?? "");
    expect(rows()).toHaveLength(12);
    expect(rows()[0]).toContain("Invented Vocal Chop.wav");
    expect(rows()[1]).toContain("Invented Pad Loop.wav");

    fireEvent.click(
      screen.getByRole("button", { name: "Copy list of missing files" })
    );
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(copied).toEqual([`${CHOP}\n${PAD}`]);

    fireEvent.click(screen.getByRole("button", { name: "Show 4 more" }));
    expect(rows()).toHaveLength(16);
    expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
  });

  it("states repo status and offers download only for held samples when a repo exists", () => {
    const { unmount } = renderSamples([sample(KICK)]);
    expect(screen.queryByText("not pushed")).toBeNull();
    expect(screen.queryByText("on the hub")).toBeNull();
    unmount();

    renderSamples(
      [
        sample(KICK, { held: true, object: "ab".repeat(32) }),
        sample(CHOP),
        sample(SNARE, { kind: "outside" }),
        sample(PAD, { status: "missing" }),
      ],
      DEFAULT_SHELL.inventoryDefaults.samples,
      9
    );

    expect(
      within(rowOf("Invented Kick 01.wav")).getByText("on the hub")
    ).toBeTruthy();
    expect(
      within(rowOf("Invented Vocal Chop.wav")).getByRole("link", {
        name: "not pushed (see the repository)",
      })
    ).toBeTruthy();
    expect(
      within(rowOf("Invented Library Snare.wav")).getByText(
        "outside the project folder"
      )
    ).toBeTruthy();
    expect(
      within(rowOf("Invented Pad Loop.wav")).getByText("missing")
    ).toBeTruthy();

    const link = within(rowOf("Invented Kick 01.wav")).getByRole("link", {
      name: /Download/,
    });
    expect(link.getAttribute("href")).toBe(
      `/api/samples/${"ab".repeat(32)}?repo=9`
    );
    expect(link.className).toContain("coarse:min-h-11");
    expect(
      within(rowOf("Invented Vocal Chop.wav")).queryByRole("link", {
        name: /Download/,
      })
    ).toBeNull();
  });
});
