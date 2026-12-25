import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const playInContext = mock(async () => {});
const queueNext = mock(async () => {});
const queueLast = mock(async () => {});

mock.module("@/components/music-player/use-playback", () => ({
  usePlayback: () => ({
    isLoaded: false,
    showPause: false,
    loading: false,
    playsOn: true,
    toggle: mock(async () => {}),
    playInContext,
    queueNext,
    queueLast,
  }),
}));

const { ActionItems } = await import("./RowActions");
import type { ActionPrimitives, RowActionsConfig } from "./RowActions";

afterEach(() => {
  cleanup();
  for (const fn of [playInContext, queueNext, queueLast]) fn.mockClear();
});

const primitives: ActionPrimitives = {
  Item: ({ onSelect, variant, children }) => (
    <button
      type="button"
      role="menuitem"
      data-variant={variant}
      onClick={() => onSelect?.(new Event("select"))}
    >
      {children}
    </button>
  ),
  Separator: () => <hr role="separator" />,
  Sub: ({ children }) => <div>{children}</div>,
  SubTrigger: ({ children }) => <div role="menuitem">{children}</div>,
  SubContent: ({ children }) => <div>{children}</div>,
};

function renderMenu(
  config: RowActionsConfig,
  target = { count: 1, label: "track" }
) {
  return render(
    <div role="menu">
      <ActionItems config={config} target={target} primitives={primitives} />
    </div>
  );
}

describe("ActionItems playback wiring", () => {
  it("dispatches track and collection playback actions on single rows", () => {
    renderMenu({
      playback: { kind: "track", id: 1, title: "Intro", collectionId: 5 },
      onCopyLink: mock(),
    });

    fireEvent.click(screen.getByRole("menuitem", { name: "Play from here" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Play next" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to queue" }));
    expect(playInContext).toHaveBeenCalledTimes(1);
    expect(queueNext).toHaveBeenCalledTimes(1);
    expect(queueLast).toHaveBeenCalledTimes(1);

    cleanup();
    renderMenu(
      {
        playback: { kind: "collection", id: 3, title: "LP" },
        onCopyLink: mock(),
      },
      { count: 1, label: "collection" }
    );
    expect(
      screen.getByRole("menuitem", { name: "Play collection" })
    ).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: "Queue collection" })
    ).toBeTruthy();
  });

  it("pins one row, not a selection, and says which way it goes", () => {
    const onToggle = mock();
    renderMenu({ pin: { pinned: false, onToggle } });
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    expect(onToggle).toHaveBeenCalledTimes(1);

    cleanup();
    renderMenu({ pin: { pinned: true, onToggle }, onCopyLink: mock() });
    expect(screen.getByRole("menuitem", { name: "Unpin" })).toBeTruthy();

    cleanup();
    renderMenu(
      { pin: { pinned: false, onToggle }, onDelete: mock() },
      { count: 2, label: "tracks" }
    );
    expect(screen.queryByRole("menuitem", { name: "Pin" })).toBeNull();
  });

  it("offers no playback on a row with no audio, and keeps the rest", () => {
    renderMenu(
      {
        playback: { kind: "track", id: 1, title: "Intro", noAudio: true },
        onOpenPage: mock(),
      },
      { count: 1, label: "track" }
    );

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(["Open"]);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("omits single-row playback items on multi-row selections", () => {
    renderMenu(
      {
        playback: { kind: "track", id: 1, title: "Intro" },
        onMove: mock(),
        onDelete: mock(),
      },
      { count: 3, label: "tracks" }
    );

    expect(screen.queryByRole("menuitem", { name: /Play/ })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "Delete 3 tracks" })
    ).toBeTruthy();
  });
});
