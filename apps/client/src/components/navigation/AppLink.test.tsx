import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";

let pending = false;
const prefetch = mock();

mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    className,
    children,
    prefetch: linkPrefetch,
    ...rest
  }: ComponentProps<"a"> & { href: unknown; prefetch?: unknown }) {
    return (
      <a
        href={typeof href === "string" ? href : JSON.stringify(href)}
        className={className}
        data-forwarded={JSON.stringify({ prefetch: linkPrefetch })}
        {...rest}
      >
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending }),
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ prefetch }),
}));

const notice = Object.assign(mock(), { dismiss: mock() });
mock.module("sonner", () => ({ toast: notice }));

const { AppLink } = await import("./AppLink");

describe("AppLink", () => {
  afterEach(() => {
    cleanup();
    prefetch.mockClear();
  });

  it("marks the link while pending and clears it after", () => {
    pending = true;
    const pendingHtml = renderToStaticMarkup(
      <AppLink href="/project/1">Project</AppLink>
    );
    expect(pendingHtml).toContain('data-pending=""');

    pending = false;
    const doneHtml = renderToStaticMarkup(
      <AppLink href="/project/1">Project</AppLink>
    );
    expect(doneHtml).not.toContain("data-pending");
  });

  it("defaults prefetch to false and lets callers opt back in", () => {
    const defaultHtml = renderToStaticMarkup(
      <AppLink href="/project/1">Project</AppLink>
    );
    const defaultForwarded = JSON.parse(
      defaultHtml.match(/data-forwarded="([^"]+)"/)![1]!.replace(/&quot;/g, '"')
    );
    expect(defaultForwarded.prefetch).toBe(false);

    const optInHtml = renderToStaticMarkup(
      <AppLink href="/project/1" prefetch>
        Project
      </AppLink>
    );
    const optInForwarded = JSON.parse(
      optInHtml.match(/data-forwarded="([^"]+)"/)![1]!.replace(/&quot;/g, '"')
    );
    expect(optInForwarded.prefetch).toBe(true);
  });

  it("warms the route once on hover or focus when prefetch is intent without viewport prefetching", () => {
    const onMouseEnter = mock();
    const onFocus = mock();

    const { rerender } = render(
      <AppLink
        href="/settings/personal"
        prefetch="intent"
        onMouseEnter={onMouseEnter}
        onFocus={onFocus}
      >
        Settings
      </AppLink>
    );

    const link = screen.getByRole("link", { name: "Settings" });
    expect(JSON.parse(link.getAttribute("data-forwarded")!).prefetch).toBe(
      false
    );
    expect(prefetch).not.toHaveBeenCalled();

    fireEvent.mouseEnter(link);
    fireEvent.mouseEnter(link);
    fireEvent.focus(link);

    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith("/settings/personal");
    expect(onMouseEnter).toHaveBeenCalledTimes(2);
    expect(onFocus).toHaveBeenCalledTimes(1);

    rerender(
      <AppLink href="/profile" prefetch="intent">
        Profile
      </AppLink>
    );
    fireEvent.focus(screen.getByRole("link", { name: "Profile" }));
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(prefetch).toHaveBeenLastCalledWith("/profile");
  });

  it("ignores touch pointerEnter events for intent prefetching", () => {
    const onPointerEnter = mock();

    render(
      <AppLink
        href="/settings/personal"
        prefetch="intent"
        onPointerEnter={onPointerEnter}
      >
        Settings
      </AppLink>
    );

    const link = screen.getByRole("link", { name: "Settings" });
    fireEvent.pointerEnter(link, { pointerType: "touch" });
    expect(prefetch).not.toHaveBeenCalled();
    expect(onPointerEnter).toHaveBeenCalledTimes(1);

    fireEvent.pointerEnter(link, { pointerType: "mouse" });
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith("/settings/personal");
  });
});

describe("AppLink with no connection", () => {
  beforeEach(() => {
    // The test DOM opens on about:blank, whose links have no origin to share.
    window.location.href = "https://projammr.test/projects";
  });
  afterEach(() => {
    cleanup();
    unstubAllGlobals();
    notice.mockClear();
    document.body.removeAttribute("data-offline");
  });

  /** Renders a link and answers a click on it: whether the link followed it. */
  function follow(onClick: () => void) {
    render(
      <AppLink href="/project/1" onClick={onClick}>
        Project
      </AppLink>
    );
    const link = screen.getByRole("link", { name: "Project" });
    return () => fireEvent.click(link);
  }

  it("keeps the page, says so and offers to try again", async () => {
    let answers = false;
    stubGlobal("fetch", async () => {
      if (!answers) throw new TypeError("Failed to fetch");
      return new Response(null);
    });
    document.body.setAttribute("data-offline", "");
    const onClick = mock();

    // `fireEvent` answers false once the default action is prevented.
    expect(follow(onClick)()).toBe(false);
    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(notice.mock.calls[0]![0]).toBe("You're offline");
    expect(onClick).not.toHaveBeenCalled();

    answers = true;
    notice.mock.calls[0]![1].action.onClick();
    await waitFor(() => expect(onClick).toHaveBeenCalledTimes(1));
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("follows the click when the server answers after all, and asks nothing while connected", async () => {
    const probe = mock(async () => new Response(null));
    stubGlobal("fetch", probe);
    const onClick = mock();
    const click = follow(onClick);

    expect(click()).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();

    document.body.setAttribute("data-offline", "");
    click();
    await waitFor(() => expect(onClick).toHaveBeenCalledTimes(2));
    expect(notice).not.toHaveBeenCalled();
  });
});
