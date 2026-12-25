import { afterEach, describe, expect, it, mock } from "bun:test";
import { act } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { useAfterHydration } from "./use-after-hydration";

function Unread({ count }: { count: number }) {
  return <p>{useAfterHydration(count, 0)} unread</p>;
}

describe("useAfterHydration", () => {
  let root: Root | undefined;
  afterEach(() => act(() => root?.unmount()));

  it("hydrates as the server rendered and then shows what the browser already knew", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Unread count={0} />);
    const mismatched = mock();

    await act(async () => {
      root = hydrateRoot(container, <Unread count={37} />, {
        onRecoverableError: mismatched,
      });
    });

    expect(mismatched).not.toHaveBeenCalled();
    expect(container.textContent).toBe("37 unread");
  });

  it("follows the value once hydrated", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Unread count={0} />);
    await act(async () => {
      root = hydrateRoot(container, <Unread count={1} />);
    });
    await act(async () => root!.render(<Unread count={2} />));
    expect(container.textContent).toBe("2 unread");
  });
});
