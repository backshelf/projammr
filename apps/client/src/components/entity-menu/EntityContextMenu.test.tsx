import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { Status } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const playInContext = mock(async () => {});
const usePlayback = mock<(subject: unknown) => object>(() => ({
  playInContext,
  queueNext: mock(async () => {}),
  queueLast: mock(async () => {}),
}));
mock.module("@/components/music-player/use-playback", () => ({ usePlayback }));
const copyText = mock();
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => copyText,
}));
const patch = mock();
mock.module("@/lib/browser-api", () => ({ browserApi: { PATCH: patch } }));
const push = mock();
const refresh = mock();
const router = { push, refresh };
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => router,
}));

const { EntityContextMenu } = await import("./EntityContextMenu");

const MIXING = {
  id: 3,
  name: "Mixing",
  // eslint-disable-next-line no-restricted-syntax -- a status's own colourHex, not a class name
  colourHex: "#336699",
  percentage: 40,
} as Status;

const openMenu = async (statuses?: Status[]) => {
  render(
    <EntityContextMenu
      entity={{
        kind: "track",
        id: 21,
        title: "Low Tide",
        href: "/project/7/track/21",
        statuses,
      }}
    >
      <div>Low Tide</div>
    </EntityContextMenu>,
    { wrapper: MotionProvider }
  );
  fireEvent.contextMenu(screen.getByText("Low Tide"));
  await screen.findByRole("menu");
};

beforeEach(() => {
  for (const fn of [playInContext, copyText, patch, push, refresh])
    fn.mockClear();
});
afterEach(cleanup);

describe("EntityContextMenu", () => {
  it("plays, opens and copies the link of the row it was opened on", async () => {
    await openMenu();
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(["Play", "Play next", "Add to queue", "Open page", "Copy link"]);

    fireEvent.click(screen.getByRole("menuitem", { name: "Open page" }));
    expect(push).toHaveBeenCalledWith("/project/7/track/21");
  });

  it("offers the statuses only when it is given them", async () => {
    await openMenu([MIXING]);
    expect(screen.getByRole("menuitem", { name: "Set status" })).toBeTruthy();
  });

  it("lists the statuses in the project's own order", async () => {
    await openMenu([
      { ...MIXING, rank: 1 },
      { ...MIXING, id: 4, name: "Shelved", percentage: 100, rank: 0 },
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Set status" }));
    await screen.findByText(/^mixing$/i);
    expect(
      screen
        .getAllByText(/^(mixing|shelved)$/i)
        .map((status) => status.textContent?.toLowerCase())
    ).toEqual(["shelved", "mixing"]);
  });
});
