import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let origin = "";
mock.module("@/hooks/use-origin", () => ({ useOrigin: () => origin }));

const { LinkReachNote } = await import("./LinkReachNote");

afterEach(cleanup);

describe("LinkReachNote", () => {
  it("says a localhost link opens on this computer only, and links to the docs", () => {
    origin = "http://localhost:3000";
    render(<LinkReachNote />);

    expect(screen.getByText(/Only this computer can open/)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /Who can open your links/ })
        .getAttribute("href")
    ).toEndWith("/docs/collaboration/share-links/#who-can-open-your-links");
  });

  it("says a private address keeps a link on the network", () => {
    origin = "https://192.168.1.20";
    render(<LinkReachNote />);

    expect(screen.getByText(/Only devices on your network/)).toBeTruthy();
  });

  it("says nothing on an address the internet can reach", () => {
    origin = "https://music.example.com";
    const { container } = render(<LinkReachNote />);

    expect(container.innerHTML).toBe("");
  });
});
