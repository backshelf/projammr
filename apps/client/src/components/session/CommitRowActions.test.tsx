import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  expectLabelInName,
  getAccessibleName,
} from "@workspace/test/label-in-name";
import type { LogCommit, LogSave } from "@workspace/ui/lib/commit-log";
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

describe("CommitRowActions", () => {
  it("offers Download with samples only when the hub holds at least one", () => {
    const { unmount } = renderCommit(false, {
      samplesReferenced: 3,
      samplesHeld: 0,
    });
    expect(screen.queryByRole("link", { name: /with samples/ })).toBeNull();
    unmount();

    renderCommit(false, { samplesReferenced: 15, samplesHeld: 12 });
    const link = screen.getByRole("link", { name: /Download with samples/ });
    expectLabelInName(link);
    expect(link.getAttribute("href")).toBe("/api/commits/14/archive");
    expect(getAccessibleName(link)).toContain("12 of 15 samples included");
  });

  it("links set download and compare while preserving existing history query params", () => {
    renderCommit(true, {}, null, `${HISTORY}?commits=500`);
    expect(
      screen
        .getByRole("link", { name: "Compare commit a1b2c3d4" })
        .getAttribute("href")
    ).toBe(`${HISTORY}?commits=500&from=31&to=40`);
    expect(
      screen
        .getByRole("link", { name: /Download set as of commit a1b2c3d4/ })
        .getAttribute("href")
    ).toBe("/api/commits/14/set");
  });

  it("offers Restore to an editor (saying where to get dit without a tracked machine, deep-linking once tracked)", () => {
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
    fireEvent.click(
      screen.getByRole("button", { name: "Restore on this computer" })
    );
    expect(
      screen.getByRole("link", { name: "Get dit" }).getAttribute("href")
    ).toBe("/device");
    unmount();

    renderCommit(true, {}, "studio");
    const restore = screen.getByRole("button", {
      name: "Restore on this computer",
    }) as HTMLButtonElement;
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    expect(window.location.href).toContain("projammr://dit/checkout/14");
  });

  it("never offers Restore to a viewer, even when a machine tracks the repo", async () => {
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: mock(async () => {}) },
    });
    try {
      renderCommit(false, {}, "studio");
      expect(
        screen.queryByRole("button", { name: "Restore on this computer" })
      ).toBeNull();
      const copyButton = screen.getByRole("button", {
        name: "Copy dit command for commit a1b2c3d4",
      });
      expectLabelInName(copyButton);
      fireEvent.click(copyButton);
      expect(
        await screen.findByRole("button", {
          name: "Copied dit command for commit a1b2c3d4",
        })
      ).toBe(copyButton);
      expectLabelInName(copyButton);
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: origClipboard,
      });
    }
  });

  it("hides desktop-only Restore and folds secondary commit actions into a menu on coarse pointers", () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      renderCommit(true, { samplesReferenced: 2, samplesHeld: 2 }, "studio");
      expect(
        screen.queryByRole("button", { name: "Restore on this computer" })
      ).toBeNull();
      expect(
        screen.getByRole("link", { name: "Compare commit a1b2c3d4" })
      ).toBeTruthy();
      expect(
        screen.getByRole("button", {
          name: "More actions for commit a1b2c3d4",
        })
      ).toBeTruthy();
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
