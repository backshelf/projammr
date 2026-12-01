import { cleanup, render, screen, within } from "@testing-library/react";
import type { SampleUsage } from "@workspace/api/api";
import { afterEach, describe, expect, it } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import { SessionSamples } from "./SessionSamples";

type Sample = {
  path: string;
  kind: "project" | "outside" | "library";
  status: "present" | "missing" | "unknown";
  held: boolean;
  object: string | null;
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
  ...overrides,
});

const used = (
  path: string,
  sessions: number,
  kind: SampleUsage["kind"] = "project"
): SampleUsage => ({ path, kind, sessions, sessionIds: [], missing: false });

const renderSamples = (
  samples: Sample[],
  usage?: SampleUsage[],
  defaults = DEFAULT_SHELL.inventoryDefaults.samples,
  repoId: number | null = null
) =>
  render(
    <SessionSamples
      session={{ id: 7, projectId: 3, repoId, samples }}
      usage={usage}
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
  it("links shared samples to the samples page excluding this session and passing library=1 for library samples", () => {
    renderSamples(
      [sample(KICK), sample(SNARE, { kind: "library" })],
      [used(KICK, 3), used(SNARE, 2, "library")]
    );

    const kickLink = within(rowOf("Invented Kick 01.wav")).getByRole("link");
    expect(kickLink.textContent).toContain("in 2 other sets");
    const kickHref = hrefOf(kickLink);
    expect(kickHref.pathname).toBe("/project/3/samples");
    expect(kickHref.searchParams.get("sample")).toBe(KICK);
    expect(kickHref.searchParams.has("library")).toBe(false);

    const snareHref = hrefOf(
      within(rowOf("Invented Library Snare.wav")).getByRole("link")
    );
    expect(snareHref.searchParams.get("library")).toBe("1");
    expect(snareHref.searchParams.get("sample")).toBe(SNARE);
  });

  it("writes its links against the viewer's samples-page defaults", () => {
    renderSamples(
      [sample(KICK), sample(SNARE, { kind: "library" })],
      [used(KICK, 2), used(SNARE, 2, "library")],
      { show: "all", library: true, stock: false }
    );

    const [kick, snare] = screen.getAllByRole("link").map(hrefOf);
    expect(kick?.searchParams.get("library")).toBe("0");
    expect(snare?.searchParams.has("library")).toBe(false);
  });

  it("omits reach links when only this session uses the sample or usage did not load", () => {
    const { unmount } = renderSamples([sample(KICK)], [used(KICK, 1)]);
    expect(screen.queryByRole("link")).toBeNull();
    unmount();

    renderSamples([sample(KICK)], undefined);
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
    expect(screen.getByText("Live can't find 1 sample")).toBeTruthy();
    expect(
      screen.getByText(
        "Collect All and Save in Live brings these into the project."
      )
    ).toBeTruthy();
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
      undefined,
      DEFAULT_SHELL.inventoryDefaults.samples,
      9
    );

    expect(
      within(rowOf("Invented Kick 01.wav")).getByText("on the hub")
    ).toBeTruthy();
    expect(
      within(rowOf("Invented Vocal Chop.wav")).getByText("not pushed")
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
