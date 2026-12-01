import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { ShareRoom } from "@/components/share/ShareRoom";

mock.module("server-only", () => ({}));

const { ShareRoomContext } = await import("@/components/share/ShareRoom");
const { ShareFooter } = await import("@/components/share/ShareFooter");

afterEach(cleanup);

describe("ShareFooter", () => {
  it("opens the external repository link in a new tab with noopener noreferrer", () => {
    render(
      <ShareRoomContext value={{ artwork: null } as unknown as ShareRoom}>
        <ShareFooter />
      </ShareRoomContext>
    );

    const link = screen.getByRole("link");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
