import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { RulerCommit, RulerSave } from "@workspace/ui/lib/commit-ruler";

const routerReplace = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({
    replace: routerReplace,
    push: mock(),
    refresh: mock(),
  }),
  usePathname: () => "/project/5/track/10",
  useSearchParams: () => new URLSearchParams("studio=history&session=812"),
}));

const { HistoryRuler } = await import("./HistoryRuler");

const COMMITS: RulerCommit[] = [
  {
    id: 1,
    kind: "user",
    message: "first",
    authorName: "Alex",
    machineName: "Studio",
    committedAt: "2026-09-12T10:00:00.000Z",
    saveId: 80,
    baselineSaveId: null,
  },
  {
    id: 2,
    kind: "user",
    message: "second",
    authorName: "Alex",
    machineName: "Studio",
    committedAt: "2026-09-14T10:00:00.000Z",
    saveId: 90,
    baselineSaveId: 80,
  },
];

const SAVES: RulerSave[] = [
  { id: 80, fileUpdatedAt: "2026-09-12T10:00:00.000Z", machineName: "Studio" },
  { id: 90, fileUpdatedAt: "2026-09-14T10:00:00.000Z", machineName: "Studio" },
];

afterEach(() => {
  cleanup();
  routerReplace.mockClear();
});

describe("HistoryRuler", () => {
  it("uses shallow history.replaceState instead of router.replace when shallow is true", () => {
    const historyUrls: string[] = [];
    const origReplaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = ((
      data: unknown,
      unused: string,
      url?: string | URL | null
    ) => {
      if (typeof url === "string") historyUrls.push(url);
      origReplaceState(data, unused, url);
    }) as typeof window.history.replaceState;

    try {
      render(
        <HistoryRuler
          commits={COMMITS}
          saves={SAVES}
          marked={{ from: 80, to: 90 }}
          historyHref="/project/5/track/10?studio=history&session=812"
          now="2026-09-15T00:00:00.000Z"
          shallow
        />
      );

      const buttons = screen.getAllByRole("button");
      expect(buttons.length).toBeGreaterThanOrEqual(2);
      // Click first mark to anchor, shift-click second mark to compare 80 -> 90.
      fireEvent.click(buttons[0]!);
      fireEvent.click(buttons[1]!, { shiftKey: true });

      expect(routerReplace).not.toHaveBeenCalled();
      expect(historyUrls.at(-1)).toBe(
        "/project/5/track/10?studio=history&session=812&from=80&to=90"
      );

      fireEvent.keyDown(buttons[1]!, { key: "Escape" });
      expect(routerReplace).not.toHaveBeenCalled();
      expect(historyUrls.at(-1)).toBe(
        "/project/5/track/10?studio=history&session=812"
      );
    } finally {
      window.history.replaceState = origReplaceState;
    }
  });
});
