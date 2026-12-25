import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { expectLabelInName } from "@workspace/test/label-in-name";
import { silentEngine } from "@/components/music-player/player-engine";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { ModalScopeProvider } from "@workspace/ui/lib/modal-scope";
import type { PeekPanelProps, PeekRow } from "./PeekPanel";

mock.module("server-only", () => ({}));
// next/link updates state as it mounts, outside any act() the test can wrap.
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));
const clientApi = await import("@/lib/client-api");
const { createPlayerStore } =
  await import("@/components/music-player/player-store");
const readActivity = mock<(...args: unknown[]) => Promise<unknown>>(
  async () => ({ entries: [], names: {}, next: null })
);
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetProjectFeed: readActivity,
}));
const { ProjectProvider } = await import("@/hooks/use-project-role");
const { PeekPanel } = await import("./PeekPanel");

afterEach(cleanup);

const rowA: PeekRow = { id: 1, title: "Blue Hour" };
const rowB: PeekRow = { id: 2, title: "Golden Hour" };

function setup(rename?: PeekPanelProps["rename"], row: PeekRow = rowA) {
  const onClose = mock<() => void>();
  const props = (next: PeekRow, nextRename = rename): PeekPanelProps => ({
    row: next,
    onClose,
    href: "/track/1",
    rename: nextRename,
  });
  const view = render(<PeekPanel {...props(row)} />, {
    wrapper: MotionProvider,
  });
  return {
    onClose,
    rerender: async (next: PeekRow, nextRename = rename) => {
      act(() => {
        view.rerender(<PeekPanel {...props(next, nextRename)} />);
      });
      await waitFor(() => {
        expect(screen.getByRole("dialog", { name: next.title })).toBeTruthy();
      });
    },
  };
}

const rename = (active: boolean) => ({
  active,
  onSave: mock(async () => true),
  onEnd: mock<() => void>(),
});

describe("PeekPanel rename", () => {
  it("shows the title as text with no editor when rename is omitted or inactive", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "Blue Hour" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    cleanup();

    setup(rename(false));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("replaces the visible title with the editor while keeping the dialog accessible name", () => {
    setup(rename(true));

    const input = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Title",
    });
    expect(input.value).toBe("Blue Hour");
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("dialog", { name: "Blue Hour" })).toBeTruthy();
  });

  it("saves through the caller's onSave", async () => {
    const r = rename(true);
    setup(r);

    const input = screen.getByRole("textbox", { name: "Title" });
    fireEvent.change(input, { target: { value: "Golden Hour" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(r.onSave).toHaveBeenCalledWith("Golden Hour");
    expect(r.onEnd).toHaveBeenCalledTimes(1);
  });

  it("ends the rename without closing the panel on Escape", async () => {
    const r = rename(true);
    const { onClose } = setup(r);

    await act(async () => {
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Title" }), {
        key: "Escape",
      });
    });

    expect(r.onEnd).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ends the rename when the peeked row changes", async () => {
    const r = rename(true);
    const { rerender } = setup(r);

    await rerender(rowB, r);

    expect(r.onEnd).toHaveBeenCalledTimes(1);
  });

  it("does not end a rename that opens together with a new row", async () => {
    const off = rename(false);
    const { rerender } = setup(off);
    const on = rename(true);

    await rerender(rowB, on);

    expect(on.onEnd).not.toHaveBeenCalled();
  });

  it("does not end the rename when the same row re-renders", async () => {
    const r = rename(true);
    const { rerender } = setup(r);

    await rerender({ ...rowA, subtitle: "Mara" }, r);

    expect(r.onEnd).not.toHaveBeenCalled();
  });
});

describe("PeekPanel modal scope", () => {
  it("leaves the page's keys live while open by pushing no modal scope", () => {
    const push = mock<() => () => void>(() => () => {});

    render(
      <ModalScopeProvider push={push}>
        <PeekPanel row={rowA} onClose={mock()} href="/track/1" />
      </ModalScopeProvider>,
      { wrapper: MotionProvider }
    );

    expect(screen.getByRole("dialog", { name: "Blue Hour" })).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("PeekPanel play and statusEdit", () => {
  it("renders a play control when play is provided and lets statusEdit update status", async () => {
    const store = createPlayerStore({
      createEngine: () => silentEngine,
      persist: null,
    });
    const onSelect = mock(async () => true);

    render(
      <MotionProvider>
        <PlayerStoreContext value={store}>
          <PeekPanel
            row={{
              id: 1,
              title: "Blue Hour",
              status: {
                id: 1,
                name: "Idea",
                percentage: 10,
                colourHex: "var(--ink-soft)",
              },
            }}
            onClose={mock()}
            href="/track/1"
            play={{ kind: "track", id: 1, title: "Blue Hour" }}
            statusEdit={{
              statuses: [
                {
                  id: 1,
                  projectId: 1,
                  name: "Idea",
                  percentage: 10,
                  rank: 0,
                  description: null,
                  colourHex: "var(--ink-soft)",
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                },
                {
                  id: 2,
                  projectId: 1,
                  name: "Mixing",
                  percentage: 60,
                  rank: 0,
                  description: null,
                  colourHex: "var(--ink-soft)",
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                },
              ],
              onSelect,
            }}
          />
        </PlayerStoreContext>
      </MotionProvider>
    );

    expect(
      screen.getByRole("button", { name: /play blue hour/i })
    ).toBeTruthy();

    const statusTrigger = screen.getByRole("button", {
      name: /idea — change status/i,
    });
    expectLabelInName(statusTrigger);

    await act(async () => {
      fireEvent.click(statusTrigger);
    });
    await act(async () => {
      const option = screen.getByRole("option", { name: "Mixing" });
      fireEvent.pointerDown(option);
      fireEvent.click(option);
    });

    expect(onSelect).toHaveBeenCalledWith(2);
    store.destroy();
  });

  it("preserves Set status in the accessible name when no status is set", () => {
    render(
      <MotionProvider>
        <PeekPanel
          row={{ id: 1, title: "Blue Hour" }}
          onClose={mock()}
          href="/track/1"
          statusEdit={{
            statuses: [
              {
                id: 1,
                projectId: 1,
                name: "Idea",
                percentage: 10,
                rank: 0,
                description: null,
                colourHex: "var(--ink-soft)",
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
            ],
            onSelect: mock(async () => true),
          }}
        />
      </MotionProvider>
    );

    const statusTrigger = screen.getByRole("button", {
      name: /set status — change status/i,
    });
    expectLabelInName(statusTrigger);
  });

  it("spaces header action buttons for coarse touch halos and pads top safe area", () => {
    setup();
    const prevBtn = screen.getByRole("button", { name: "Previous record" });
    const closeBtn = screen.getByRole("button", { name: "Close panel" });

    expect(prevBtn.parentElement?.className).toContain("coarse:gap-2");
    expect(closeBtn.parentElement?.className).toContain("coarse:gap-2");
    expect(prevBtn.parentElement?.parentElement?.className).toContain(
      "env(safe-area-inset-top)"
    );
  });

  it("reflows the metadata grid to two columns with tightened padding and full-width spans on phones", () => {
    setup(undefined, {
      id: 1,
      title: "Blue Hour",
      fields: [
        { id: "bpm", label: "BPM", value: "124", mono: true },
        { id: "key", label: "Key", value: "F minor" },
        { id: "notes", label: "Summary", value: "Full-width field", span: 3 },
      ],
    });

    const bpmCell = screen.getByText("124").closest("div.min-w-0")!;
    const grid = bpmCell.parentElement!;
    expect(grid.className).toContain("grid-cols-3");
    expect(grid.className).toContain("phone:grid-cols-2");
    expect(grid.className).toContain("phone:px-4");

    const fullSpanCell = screen
      .getByText("Full-width field")
      .closest("div.min-w-0")!;
    expect(fullSpanCell.className).toContain("col-span-3");
    expect(fullSpanCell.className).toContain("phone:col-span-2");
  });
});

describe("PeekPanel details and activity", () => {
  const track: PeekRow = {
    id: 1,
    title: "Blue Hour",
    fields: [
      { id: "bpm", label: "BPM", value: "124" },
      { id: "key", label: "Key", value: null },
      {
        id: "isrc",
        label: "ISRC",
        value: null,
        edit: { field: "isrc", type: "text", value: null },
      },
    ],
  };

  function renderAs(role: "viewer" | "editor", props: Partial<PeekPanelProps>) {
    return render(
      <ProjectProvider project={{ id: 7, name: "P", role }}>
        <PeekPanel row={track} onClose={() => {}} href="/track/1" {...props} />
      </ProjectProvider>,
      { wrapper: MotionProvider }
    );
  }

  it("leaves empty fields out until Add details, which offers the ones it can fill and saves them", async () => {
    const onSave = mock(async () => true);
    renderAs("editor", { fieldEdit: { kind: "track", onSave } });
    expect(screen.getByText("124")).toBeTruthy();
    expect(screen.queryByText("Key")).toBeNull();
    expect(screen.queryByText("ISRC")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add details: ISRC" }));
    // Nothing here can set a key, so an empty one stays out.
    expect(screen.queryByText("Key")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Edit ISRC/ }));
    const input = screen.getByRole("textbox", { name: "ISRC" });
    fireEvent.change(input, { target: { value: "GBABC2600001" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(onSave).toHaveBeenCalledWith("isrc", "GBABC2600001");
  });

  it("offers no details to someone who cannot save them", () => {
    renderAs("viewer", {});
    expect(screen.queryByRole("button", { name: /Add details/ })).toBeNull();
    expect(screen.queryByText("ISRC")).toBeNull();
  });

  it("closes with what lately happened to the row", async () => {
    readActivity.mockResolvedValueOnce({
      names: {},
      next: null,
      entries: [
        {
          kind: "change",
          id: 1,
          createdAt: "2026-01-02T00:00:00Z",
          projectId: 7,
          entityType: "track",
          entityId: 1,
          userId: "u",
          action: "commented",
          changes: null,
          commentId: 4,
          user: { id: "u", name: "Ada" },
          entityName: "Blue Hour",
          comment: {
            excerpt: "Hats are too loud",
            positionMs: null,
            version: null,
          },
        },
      ],
    });
    renderAs("viewer", { activity: { projectId: 7, kind: "track" } });
    expect(await screen.findByText("Hats are too loud")).toBeTruthy();
    expect(readActivity).toHaveBeenLastCalledWith(
      7,
      expect.objectContaining({ entityType: "track", entityId: 1, limit: 4 })
    );
  });
});
