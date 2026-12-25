import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));
mock.module("@/components/music-player/use-playback", () => ({
  usePlayback: () => ({
    isLoaded: false,
    showPause: false,
    loading: false,
    toggle: mock(async () => {}),
    playInContext: mock(async () => {}),
    queueNext: mock(async () => {}),
    queueLast: mock(async () => {}),
  }),
}));

const { RowCard } = await import("./RowCard");

afterEach(cleanup);

const ROW = {
  id: 10,
  href: "/project/1/track/10",
  title: "Midnight Echo",
  subtitle: "Alex",
  fields: [],
  play: { kind: "track" as const, id: 10, title: "Midnight Echo" },
  children: [{ id: 101, title: "Demo session" }],
  rowIndex: 0,
};

function holdTouch(target: Element) {
  fireEvent.pointerDown(target, {
    pointerType: "touch",
    clientX: 24,
    clientY: 24,
  });
}

describe("RowCard long-press", () => {
  it("suppresses iOS touch callout on AppLink and ignores long-press on nested buttons", async () => {
    const onOpenActions = mock<(id: number) => void>();
    const onToggleExpand = mock<(id: number) => void>();

    const { container } = render(
      <div role="list">
        <RowCard
          row={ROW}
          entityLabel="track"
          onOpenActions={onOpenActions}
          onToggleExpand={onToggleExpand}
          expanded={false}
        />
      </div>
    );

    const link = screen.getByRole("link", { name: /Midnight Echo/ });
    expect(link.className).toContain("[-webkit-touch-callout:none]");

    // Pressing nested interactive controls must not arm long-press.
    const playButton = screen.getByRole("button", {
      name: "Play track Midnight Echo",
    });
    const expandButton = screen.getByRole("button", {
      name: /^Show .* of track Midnight Echo$/,
    });
    const actionsButton = screen.getByRole("button", {
      name: "Actions for track Midnight Echo",
    });

    for (const btn of [playButton, expandButton, actionsButton]) {
      holdTouch(btn);
      expect(container.querySelector("[data-pressing]")).toBeNull();
      fireEvent.pointerUp(btn);
    }
    expect(onOpenActions).not.toHaveBeenCalled();

    // Long-pressing the card body/link arms pressing state and opens actions.
    holdTouch(link);
    expect(container.querySelector("[data-pressing]")).not.toBeNull();
    await waitFor(() => {
      expect(onOpenActions).toHaveBeenCalledWith(10);
    });
    fireEvent.pointerUp(link);
    fireEvent.click(link);
  });

  it("says what a bare number is, where the card has no label for it", () => {
    render(
      <div role="list">
        <RowCard
          row={{
            ...ROW,
            fields: [
              { id: "bpm", label: "BPM", value: "120", cardValue: "120 BPM" },
              { id: "collections", label: "Collections", value: "Longshore" },
            ],
          }}
          entityLabel="track"
        />
      </div>
    );
    expect(screen.getByText(/Alex/).parentElement!.textContent).toBe(
      "Alex·120 BPM·Longshore"
    );
  });

  it("gives a disclosed track its own play button and status", () => {
    render(
      <div role="list">
        <RowCard
          row={{
            ...ROW,
            childrenLabel: "2 tracks",
            children: [
              {
                id: 5,
                title: "Intro",
                href: "/project/1/track/5",
                status: {
                  id: 3,
                  name: "Mixing",
                  percentage: 60,
                  colourHex: "var(--ink-soft)",
                },
                play: { kind: "track", id: 5, title: "Intro" },
              },
              {
                id: 6,
                title: "Outro",
                play: { kind: "track", id: 6, title: "Outro", noAudio: true },
              },
            ],
          }}
          entityLabel="collection"
          onToggleExpand={() => {}}
          expanded
        />
      </div>
    );
    const toggle = screen.getByRole("button", {
      name: "Hide 2 tracks of collection Midnight Echo",
    });
    expect(toggle.textContent).toBe("2 tracks");
    expect(
      screen.getByRole("button", { name: "Play track Intro" })
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /Intro/ }).textContent).toBe(
      "IntroMIXING"
    );
    expect(screen.queryByRole("button", { name: /Outro/ })).toBeNull();
  });

  it("renders a 64px lazy-loaded thumbnail img with async decoding", () => {
    const { container } = render(
      <div role="list">
        <RowCard
          row={{ ...ROW, image: "./images/cover.jpg" }}
          entityLabel="track"
        />
      </div>
    );

    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/media/images/cover.jpg?w=64");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
  });

  it("renders touch-sized ReorderControls alongside the drag handle in reorder mode", () => {
    const onMoveUp = mock();
    const onMoveDown = mock();

    render(
      <div role="list">
        <RowCard
          row={ROW}
          entityLabel="track"
          dragHandle={{
            attributes: {
              role: "button",
              tabIndex: 0,
              "aria-disabled": false,
              "aria-pressed": undefined,
              "aria-roledescription": "sortable",
              "aria-describedby": "",
            },
            listeners: undefined,
          }}
          reorder={{
            index: 1,
            count: 3,
            onMoveUp,
            onMoveDown,
          }}
        />
      </div>
    );

    const up = screen.getByRole("button", { name: "Move Midnight Echo up" });
    const down = screen.getByRole("button", {
      name: "Move Midnight Echo down",
    });
    const drag = screen.getByRole("button", {
      name: "Drag to reorder Midnight Echo",
    });

    expect(up.className).toContain("size-11");
    expect(down.className).toContain("size-11");
    expect(drag).toBeTruthy();

    fireEvent.click(up);
    fireEvent.click(down);
    expect(onMoveUp).toHaveBeenCalledTimes(1);
    expect(onMoveDown).toHaveBeenCalledTimes(1);
  });

  it("places ReorderControls on a second row below sm and inline at sm+ while keeping non-reorder cards single-row", () => {
    const dragHandle = {
      attributes: {
        role: "button",
        tabIndex: 0,
        "aria-disabled": false,
        "aria-pressed": undefined,
        "aria-roledescription": "sortable",
        "aria-describedby": "",
      },
      listeners: undefined,
    };

    const { container, rerender } = render(
      <div role="list">
        <RowCard
          row={ROW}
          entityLabel="track"
          dragHandle={dragHandle}
          reorder={{
            index: 1,
            count: 3,
            onMoveUp: () => {},
            onMoveDown: () => {},
          }}
        />
      </div>
    );

    const rowInner = container.querySelector(
      '[role="listitem"] > div'
    ) as HTMLElement;
    const controls = container.querySelector(
      '[data-slot="reorder-controls"]'
    ) as HTMLElement;
    const drag = screen.getByRole("button", {
      name: "Drag to reorder Midnight Echo",
    });
    const link = screen.getByRole("link", { name: /Midnight Echo/ });

    expect(rowInner.className).toContain("grid");
    expect(rowInner.className).toContain("grid-cols-[auto_minmax(0,1fr)_auto]");
    expect(rowInner.className).toContain("sm:flex");
    expect(link.className).toContain("col-start-2");
    expect(link.className).toContain("row-start-1");
    expect(drag.className).toContain("col-start-3");
    expect(drag.className).toContain("row-start-1");
    expect(drag.className).toContain("size-11");
    expect(controls.className).toContain("row-start-2");
    expect(controls.className).toContain("col-start-2");
    expect(controls.className).toContain("coarse:gap-1");
    expect(controls.parentElement?.className).toContain("contents");
    expect(controls.parentElement?.className).toContain("sm:flex");

    // Nothing to play yet: the thumb stays, with no control over it.
    rerender(
      <div role="list">
        <RowCard
          row={{ ...ROW, play: { ...ROW.play, noAudio: true } }}
          entityLabel="track"
        />
      </div>
    );
    expect(screen.queryByRole("button", { name: /^Play/ })).toBeNull();

    // Without a thumbnail, Identity starts in column 1 and drag handle in column 2.
    rerender(
      <div role="list">
        <RowCard
          row={{ ...ROW, play: undefined, image: undefined }}
          entityLabel="track"
          dragHandle={dragHandle}
          reorder={{
            index: 0,
            count: 2,
            onMoveUp: () => {},
            onMoveDown: () => {},
          }}
        />
      </div>
    );

    const noThumbInner = container.querySelector(
      '[role="listitem"] > div'
    ) as HTMLElement;
    const noThumbControls = container.querySelector(
      '[data-slot="reorder-controls"]'
    ) as HTMLElement;
    const noThumbDrag = screen.getByRole("button", {
      name: "Drag to reorder Midnight Echo",
    });
    const noThumbLink = screen.getByRole("link", { name: /Midnight Echo/ });

    expect(noThumbInner.className).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(noThumbLink.className).toContain("col-start-1");
    expect(noThumbDrag.className).toContain("col-start-2");
    expect(noThumbControls.className).toContain("col-start-1");
    expect(noThumbControls.className).toContain("row-start-2");

    // Non-reorder cards keep their single-row flex layout unchanged.
    rerender(
      <div role="list">
        <RowCard row={ROW} entityLabel="track" onOpenActions={() => {}} />
      </div>
    );

    const normalInner = container.querySelector(
      '[role="listitem"] > div'
    ) as HTMLElement;
    expect(normalInner.className).toContain("flex");
    expect(normalInner.className).not.toContain("grid-cols-");
  });

  it("keeps keyboard focus on the active reorder button and shifts to its sibling at boundaries", () => {
    const dragHandle = {
      attributes: {
        role: "button",
        tabIndex: 0,
        "aria-disabled": false,
        "aria-pressed": undefined,
        "aria-roledescription": "sortable",
        "aria-describedby": "",
      },
      listeners: undefined,
    };

    const { rerender } = render(
      <div role="list">
        <RowCard
          row={ROW}
          entityLabel="track"
          dragHandle={dragHandle}
          reorder={{
            index: 1,
            count: 3,
            onMoveUp: () => {},
            onMoveDown: () => {},
          }}
        />
      </div>
    );

    const moveUp = screen.getByRole("button", {
      name: "Move Midnight Echo up",
    });
    moveUp.focus();
    fireEvent.click(moveUp);

    rerender(
      <div role="list">
        <RowCard
          row={ROW}
          entityLabel="track"
          dragHandle={dragHandle}
          reorder={{
            index: 0,
            count: 3,
            onMoveUp: () => {},
            onMoveDown: () => {},
          }}
        />
      </div>
    );

    expect(
      screen
        .getByRole("button", { name: "Move Midnight Echo up" })
        .hasAttribute("disabled")
    ).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Midnight Echo down" })
    );
  });
});
