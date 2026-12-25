import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  expectLabelInName,
  getAccessibleName,
} from "@workspace/test/label-in-name";
import {
  ditCheckoutCommand,
  type LogCommit,
  type LogSave,
} from "@workspace/ui/lib/commit-log";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { toast } from "sonner";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import { DeepLinkProvider } from "@/components/deep-link/DeepLinkProvider";
import { CommitRowActions } from "./CommitRowActions";
import { SaveRowActions } from "./SaveRowActions";

afterEach(cleanup);

const HISTORY = "/project/1/session/9/history";

const commit: LogCommit = {
  id: 14,
  hash: "a1b2c3d4".padEnd(64, "0"),
  shortId: "a1b2c3d4",
  message: "add strings",
  kind: "user",
  branch: "main",
  committedAt: "2026-06-01T10:00:00.000Z",
  machineName: "studio",
  authorName: "Alex",
  saveId: 40,
  baselineSaveId: 31,
  chips: [],
  chipsKnown: true,
  saves: [],
  samplesReferenced: 0,
  samplesHeld: 0,
  timeInSet: null,
};

const renderCommit = (
  canEdit: boolean,
  over: Partial<LogCommit> = {},
  restoreOn: string | null = null,
  historyHref = HISTORY
) =>
  render(
    <CopyTextProvider>
      <CommitRowActions
        commit={{ ...commit, ...over }}
        historyHref={historyHref}
        canEdit={canEdit}
        restoreOn={restoreOn}
      />
    </CopyTextProvider>
  );

const openMenu = () =>
  fireEvent.click(
    screen.getByRole("button", { name: "More actions for commit a1b2c3d4" })
  );
const menuItem = (name: RegExp) => screen.findByRole("menuitem", { name });

describe("CommitRowActions", () => {
  it("shows Compare on the row and keeps the rest in one menu", async () => {
    renderCommit(true, { samplesReferenced: 2, samplesHeld: 2 }, "studio");
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("aria-label"))
    ).toEqual(["Compare commit a1b2c3d4"]);

    openMenu();
    await menuItem(/Download set/);
    expect(screen.getAllByRole("menuitem")).toHaveLength(4);
  });

  it("offers Download with samples only when the hub holds at least one", async () => {
    const { unmount } = renderCommit(false, {
      samplesReferenced: 3,
      samplesHeld: 0,
    });
    openMenu();
    await menuItem(/Download set/);
    expect(screen.queryByRole("menuitem", { name: /with samples/ })).toBeNull();
    unmount();

    renderCommit(false, { samplesReferenced: 15, samplesHeld: 12 });
    openMenu();
    const link = await menuItem(/Download with samples/);
    expectLabelInName(link);
    expect(link.getAttribute("href")).toBe("/api/commits/14/archive");
    expect(getAccessibleName(link)).toContain("12 of 15 samples included");
  });

  it("says on Download set and Restore how many samples would not come along", async () => {
    const { unmount } = renderCommit(
      true,
      { samplesReferenced: 3, samplesHeld: 1 },
      "studio"
    );
    openMenu();
    for (const name of [/Download set/, /Restore on this computer/]) {
      expect((await menuItem(name)).textContent).toContain(
        "2 of its samples are not stored here"
      );
    }
    unmount();

    renderCommit(true, { samplesReferenced: 2, samplesHeld: 2 }, "studio");
    openMenu();
    await menuItem(/Download set/);
    expect(screen.queryByText(/not stored here/)).toBeNull();
  });

  it("links set download and compare while preserving existing history query params", async () => {
    renderCommit(true, {}, null, `${HISTORY}?commits=500`);
    expect(
      screen
        .getByRole("link", { name: "Compare commit a1b2c3d4" })
        .getAttribute("href")
    ).toBe(`${HISTORY}?commits=500&from=31&to=40`);
    openMenu();
    expect((await menuItem(/Download set/)).getAttribute("href")).toBe(
      "/api/commits/14/set"
    );
  });

  it("offers Restore to an editor (saying where to get dit without a tracked machine, deep-linking once tracked)", async () => {
    const { unmount } = render(
      <DeepLinkProvider>
        <CopyTextProvider>
          <CommitRowActions
            commit={commit}
            historyHref={HISTORY}
            canEdit
            restoreOn={null}
          />
        </CopyTextProvider>
      </DeepLinkProvider>
    );
    openMenu();
    fireEvent.click(await menuItem(/Restore on this computer/));
    expect(
      (await screen.findByRole("link", { name: "Get dit" })).getAttribute(
        "href"
      )
    ).toBe("/device");
    unmount();

    renderCommit(true, {}, "studio");
    openMenu();
    const restore = await menuItem(/Restore on this computer/);
    expect(restore.textContent).toContain("Restores on studio");
    fireEvent.click(restore);
    expect(window.location.href).toContain("projammr://dit/checkout/14");
  });

  it("never offers Restore to a viewer, who can still copy the command", async () => {
    const origClipboard = navigator.clipboard;
    const writeText = mock(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      renderCommit(false, {}, "studio");
      openMenu();
      const copy = await menuItem(/Copy dit command/);
      expect(screen.queryByRole("menuitem", { name: /Restore/ })).toBeNull();
      expectLabelInName(copy);
      fireEvent.click(copy);
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(ditCheckoutCommand(commit.hash))
      );
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: origClipboard,
      });
    }
  });

  it("leaves Restore out on a touch device, which has no dit to answer it", async () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      renderCommit(true, { samplesReferenced: 2, samplesHeld: 2 }, "studio");
      openMenu();
      await menuItem(/Download set/);
      expect(screen.queryByRole("menuitem", { name: /Restore/ })).toBeNull();
    } finally {
      window.matchMedia = orig;
    }
  });
});

const save = (contentState: LogSave["contentState"]): LogSave => ({
  id: 7,
  fileUpdatedAt: "2026-06-01T10:00:00.000Z",
  machineName: "studio",
  source: "dit",
  contentState,
  chips: [],
  previousId: 5,
});

describe("SaveRowActions", () => {
  it("downloads a stored save's set and compares it while preserving query params", () => {
    render(
      <SaveRowActions
        save={save("stored")}
        historyHref={`${HISTORY}?commits=500&checkpoints=1`}
        retentionDays={90}
      />
    );
    expect(
      screen.getByRole("link", { name: "Download set" }).getAttribute("href")
    ).toBe("/api/saves/7/set");
    expect(
      screen.getByRole("link", { name: "Compare" }).getAttribute("href")
    ).toBe(`${HISTORY}?commits=500&checkpoints=1&from=5&to=7`);
  });

  it("disables the download of a pruned save yet keeps it focusable and comparable", () => {
    render(
      <SaveRowActions
        save={save("pruned")}
        historyHref={HISTORY}
        retentionDays={90}
      />
    );
    const button = screen.getByRole("button", {
      name: "Download set, unavailable",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("link", { name: "Compare" })).toBeTruthy();
  });

  it("announces the unavailable download reason via toast.info on coarse touch taps", () => {
    const origMatchMedia = window.matchMedia;
    const origInfo = toast.info;
    const infoSpy = mock();
    toast.info = infoSpy as unknown as typeof toast.info;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;

    try {
      render(
        <SaveRowActions
          save={save("pruned")}
          historyHref={HISTORY}
          retentionDays={90}
        />
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Download set, unavailable" })
      );
      expect(infoSpy).toHaveBeenCalledWith(
        "Content of uncommitted saves is kept for 90 days; this one has expired."
      );
    } finally {
      window.matchMedia = origMatchMedia;
      toast.info = origInfo;
    }
  });
});
