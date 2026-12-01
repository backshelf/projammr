import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { CommandPaletteProvider } from "@/components/command-palette/command-palette-context";
import {
  DockBridgeProvider,
  DockProjectRole,
  useSyncDockArt,
} from "@/components/dock/DockContext";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { DockTabId } from "@/lib/policies/shell";
import type { MemberRole } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type { ArtVars } from "@workspace/ui/lib/art";
import type { ComponentProps } from "react";

mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown; prefetch?: boolean }) {
    const props = { ...rest };
    delete props.prefetch;
    return (
      <a href={typeof href === "string" ? href : ""} {...props}>
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending: false }),
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: mock() }),
}));
mock.module("@/hooks/use-tab-context", () => ({
  useTabContext: () => ({
    projectId: 7,
    route: { kind: "track-all" },
    pathname: "/project/7/track/all",
  }),
}));

const { TabBar } = await import("./TabBar");

afterEach(cleanup);

function ArtSyncProbe({ vars }: { vars: ArtVars }) {
  useSyncDockArt(vars);
  return null;
}

function renderBar(
  dockTabs?: DockTabId[],
  options?: { role?: MemberRole; artVars?: ArtVars }
) {
  const policies = dockTabs
    ? { ...DEFAULT_POLICIES, shell: { ...DEFAULT_POLICIES.shell, dockTabs } }
    : DEFAULT_POLICIES;
  return render(
    <PoliciesProvider policies={policies}>
      <CommandPaletteProvider>
        <MotionProvider>
          <DockBridgeProvider>
            {options?.role && (
              <DockProjectRole projectId={7} role={options.role} />
            )}
            {options?.artVars && <ArtSyncProbe vars={options.artVars} />}
            <TabBar />
          </DockBridgeProvider>
        </MotionProvider>
      </CommandPaletteProvider>
    </PoliciesProvider>
  );
}

const tabNames = () =>
  Array.from(screen.getByRole("navigation", { name: "Sections" }).children).map(
    (tab) => tab.textContent
  );

describe("TabBar", () => {
  it("renders default and custom dock tabs in policy order", () => {
    const first = renderBar();
    expect(tabNames()).toEqual([
      "Home",
      "Collections",
      "Tracks",
      "Notes",
      "Search",
    ]);
    first.unmount();

    const second = renderBar(["search", "notes"]);
    expect(tabNames()).toEqual(["Search", "Notes"]);
    second.unmount();

    renderBar(["tracks"]);
    expect(tabNames()).toEqual(["Tracks"]);
  });

  it("marks only tabs with a long-press shortcut with a visual and accessible hint", () => {
    renderBar();

    const notes = screen.getByRole("link", { name: "Notes" });
    const tracks = screen.getByRole("link", { name: "Tracks" });

    expect(notes.querySelector('[data-slot="tab-shortcut-hint"]')).toBeTruthy();
    expect(notes.getAttribute("aria-description")).toBe("Hold for quick jump");
    expect(tracks.querySelector('[data-slot="tab-shortcut-hint"]')).toBeNull();
    expect(tracks.getAttribute("aria-description")).toBeNull();
  });

  it("bridges project role and entity artwork accent into TabBar", () => {
    renderBar(undefined, {
      role: "editor",
      artVars: {
        "--art-light": "oklch(0.5 0.16 210)",
        "--art-dark": "oklch(0.78 0.14 210)",
      } as ArtVars,
    });

    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(nav.style.getPropertyValue("--art-light")).toBe(
      "oklch(0.5 0.16 210)"
    );
    expect(nav.style.getPropertyValue("--art-dark")).toBe(
      "oklch(0.78 0.14 210)"
    );

    const collections = screen.getByRole("link", { name: "Collections" });
    const tracks = screen.getByRole("link", { name: "Tracks" });
    expect(
      collections.querySelector('[data-slot="tab-shortcut-hint"]')
    ).toBeTruthy();
    expect(
      tracks.querySelector('[data-slot="tab-shortcut-hint"]')
    ).toBeTruthy();

    // Every tab carries select-none and touch-callout suppression.
    for (const child of Array.from(nav.children)) {
      expect(child.className).toContain("select-none");
      expect(child.className).toContain("[-webkit-touch-callout:none]");
    }
  });

  it("highlights tapped inactive tab optimistically and scrolls active root to top on re-tap", () => {
    const scrollTo = mock(() => {});
    const scroller = document.createElement("div");
    scroller.setAttribute("data-scroll-root", "main");
    scroller.scrollTop = 300;
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
    document.body.append(scroller);

    try {
      renderBar();

      const tracks = screen.getByRole("link", { name: "Tracks" });
      const notes = screen.getByRole("link", { name: "Notes" });

      // Re-tap active tab scrolls active container to top.
      act(() => {
        fireEvent.click(tracks);
      });
      expect(scrollTo).toHaveBeenCalledWith({
        top: 0,
        behavior: expect.stringMatching(/smooth|instant/),
      });

      // Tapping inactive tab optimistically switches aria-current.
      act(() => {
        fireEvent.click(notes);
      });
      expect(notes.getAttribute("aria-current")).toBe("page");
      expect(tracks.getAttribute("aria-current")).toBeNull();
    } finally {
      scroller.remove();
    }
  });
});
