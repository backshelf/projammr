import { act, fireEvent, render, screen } from "@testing-library/react";
import { stubGlobal } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AssetWithContext } from "@workspace/api/api";

import "./test-support";
import { useRequestRowDelete } from "./row-delete";

// `test-support` stubs the router, the copy dialog and the hotkey registry
// before the table is imported, so the table loads after it. The row actions
// need the music player and a download dialog, which are not what this suite
// is about.
mock.module("./AssetRowActions", () => ({
  AssetRowActions: ({ asset }: { asset: AssetWithContext }) => {
    const requestDelete = useRequestRowDelete();
    return requestDelete ? (
      <button onClick={() => requestDelete([asset.id], asset.name)}>
        Delete {asset.name}
      </button>
    ) : null;
  },
}));

const { AssetsTable } = await import("./AssetsTable");

function assetsOf(count: number, from = 1) {
  return Array.from({ length: count }, (_, index) => ({
    id: from + index,
    name: `take-${from + index}.wav`,
    size: 2048,
    createdAt: "2026-01-01T00:00:00.000Z",
    uploadedBy: null,
    attachments: [],
  })) as unknown as AssetWithContext[];
}

// happy-dom starts on about:blank, where `history.replaceState` is ignored, so
// the location is set through the window's own controller.
type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

function locate(search: string) {
  happyDOM.setURL(`http://localhost/project/1/tracks${search}`);
}

afterEach(() => happyDOM.setURL(START_URL));

/** Renders, then lets the table adopt the URL once it has hydrated. */
async function renderAssets(assets: AssetWithContext[], rowCount: number) {
  const result = render(
    <AssetsTable assets={assets} rowCount={rowCount} projectId={1} />
  );
  await act(async () => {});
  return result;
}

describe("AssetsTable", () => {
  it("renders each file's name, formatted size, and server total count", async () => {
    locate("");
    await renderAssets(assetsOf(2), 60);

    expect(screen.getByText("take-1.wav")).toBeTruthy();
    expect(screen.getByText("take-2.wav")).toBeTruthy();
    expect(screen.getAllByText("2 KB")).toHaveLength(2);
    expect(screen.getByText("60 rows")).toBeTruthy();
  });

  it("collapses multiple attachments behind a +N overflow pill that reveals the rest", async () => {
    locate("");
    const asset = {
      ...assetsOf(1)[0]!,
      attachments: [
        { kind: "track", id: 1, title: "Intro" },
        { kind: "track", id: 2, title: "Chorus" },
        { kind: "collection", id: 3, title: "LP One" },
      ],
    } as unknown as AssetWithContext;

    await renderAssets([asset], 1);

    expect(screen.getByRole("link", { name: "Intro" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Chorus" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "LP One" })).toBeNull();

    const pill = screen.getByRole("button", {
      name: "Show all 3 attachments",
    });
    await act(async () => {
      fireEvent.click(pill);
    });

    expect(screen.getByRole("link", { name: "LP One" })).toBeTruthy();
  });

  it("names what a file is on before deleting it", async () => {
    locate("");
    const asset = {
      ...assetsOf(1)[0]!,
      attachments: [
        { kind: "track", id: 1, title: "Intro" },
        { kind: "session", id: 3, title: "Demo" },
      ],
    } as unknown as AssetWithContext;
    await renderAssets([asset], 1);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Delete take-1.wav" })
      );
    });
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "The file comes off “Intro” (track) and “Demo” (set). If it is a version of a track, the version goes too, with its comments. This cannot be undone."
    );
  });

  it("renders a responsive mobile card list below md without a horizontal grid", async () => {
    stubGlobal("innerWidth", 375);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    locate("");
    const asset = {
      ...assetsOf(1)[0]!,
      uploadedBy: { id: "u1", name: "Alex", image: null },
      attachments: [{ kind: "track", id: 1, title: "Intro" }],
    } as unknown as AssetWithContext;

    const { container } = await renderAssets([asset], 1);

    expect(screen.queryByRole("grid")).toBeNull();
    expect(
      container.querySelector('[data-slot="assets-mobile-cards"]')
    ).not.toBeNull();
    expect(screen.getByRole("list", { name: "Files" })).toBeTruthy();
    expect(screen.getByText("take-1.wav")).toBeTruthy();
    expect(screen.getByText("WAV")).toBeTruthy();
    expect(screen.getByText("2 KB")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Intro" })).toBeTruthy();
    expect(screen.getByText(/Alex/)).toBeTruthy();
  });

  it("renders both desktop grid (hidden md:block) and mobile cards (md:hidden) in SSR HTML without duplicate ids", () => {
    const html = renderToStaticMarkup(
      <AssetsTable assets={assetsOf(1)} rowCount={1} projectId={1} />
    );
    const doc = new DOMParser().parseFromString(html, "text/html");

    const desktopSlot = doc
      .querySelector('[role="grid"]')
      ?.closest(".hidden.md\\:block");
    expect(desktopSlot).not.toBeNull();

    const mobileSlot = doc
      .querySelector('[data-slot="assets-mobile-cards"]')
      ?.closest(".md\\:hidden");
    expect(mobileSlot).not.toBeNull();

    const ids = Array.from(doc.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
