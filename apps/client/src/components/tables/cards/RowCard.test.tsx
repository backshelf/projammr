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
      name: "Expand track Midnight Echo",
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
});
