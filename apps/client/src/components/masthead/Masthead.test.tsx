import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { Masthead } from "@/components/masthead/Masthead";
import { mastheadTitle } from "@/components/masthead/masthead-title";
import { TrackRunningOrder } from "@/components/track/TrackRunningOrder";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

afterEach(cleanup);

describe("Breadcrumbs", () => {
  it("hides the redundant current-page leaf on phones while keeping compact pseudo-element hit targets", () => {
    const { container } = render(
      <MotionProvider>
        <Breadcrumbs
          crumbs={[
            { label: "Spencer Raymond", href: "/project/1" },
            { label: "Covers & Remixes", href: "/project/1/collection/2" },
            {
              label: "Roses (Gretta Ray cover)",
              href: "/project/1/collection/2/track/3",
            },
          ]}
        />
      </MotionProvider>
    );

    const items = container.querySelectorAll('[data-slot="breadcrumb-item"]');
    const seps = container.querySelectorAll(
      '[data-slot="breadcrumb-separator"]'
    );
    expect(items).toHaveLength(3);
    expect(seps).toHaveLength(2);

    // Parent crumbs stay visible at every width; the trailing current-page
    // crumb and its preceding slash hide on phones where the <h1> names it.
    expect(items[0]?.className).not.toContain("phone:hidden");
    expect(items[1]?.className).not.toContain("phone:hidden");
    expect(items[2]?.className).toContain("phone:hidden");
    expect(seps[0]?.className).not.toContain("phone:hidden");
    expect(seps[1]?.className).toContain("phone:hidden");

    // Links expand hit area via `::after` rather than inflating line-height.
    for (const link of screen.getAllByRole("link")) {
      expect(link.className).not.toContain("min-h-11");
      expect(link.className).toContain("coarse:after:");
    }
  });

  it("keeps a single-crumb trail visible on phones", () => {
    const { container } = render(
      <MotionProvider>
        <Breadcrumbs
          crumbs={[{ label: "Spencer Raymond", href: "/project/1" }]}
        />
      </MotionProvider>
    );

    const items = container.querySelectorAll('[data-slot="breadcrumb-item"]');
    expect(items).toHaveLength(1);
    expect(items[0]?.className).not.toContain("phone:hidden");
  });
});

describe("TrackRunningOrder", () => {
  it("uses compact chevron boxes with expanded touch halos so the eyebrow stays tight", () => {
    render(
      <TrackRunningOrder
        projectId={1}
        collectionId={2}
        trackId={20}
        siblings={[
          { id: 10, title: "Intro" },
          { id: 20, title: "Roses (Gretta Ray cover)" },
          { id: 30, title: "Outro" },
        ]}
      />
    );

    const prev = screen.getByRole("link", { name: "Previous: Intro" });
    const next = screen.getByRole("link", { name: "Next: Outro" });

    for (const link of [prev, next]) {
      expect(link.className).not.toContain("size-11");
      expect(link.className).toContain("coarse:after:");
    }
  });
});

describe("Masthead", () => {
  it("drops the title and byline to full width on phones when a cover is present", () => {
    const { container } = render(
      <MotionProvider>
        <Masthead
          cover={<div data-testid="sleeve">art</div>}
          eyebrow="Track 3 of 98"
          barcode={{ value: "TRK-0043", kind: "Track" }}
          title="Roses (Gretta Ray cover)"
          byline={<span>Spencer Raymond</span>}
        />
      </MotionProvider>
    );

    const coverSlot = container.querySelector('[data-slot="masthead-cover"]');
    expect(coverSlot).not.toBeNull();
    expect(coverSlot?.className).toContain("empty:hidden");
    expect(coverSlot?.className).toContain("phone:row-span-1");

    const heading = screen.getByRole("heading", {
      name: "Roses (Gretta Ray cover)",
    });
    expect(heading.parentElement?.className).toContain(
      "phone:peer-[:not(:empty)]:col-span-full"
    );
    expect(mastheadTitle(false)).toContain("phone:max-w-none");
  });

  it("names the page's kind without a plus, which on this page adds something", () => {
    const { container } = render(
      <MotionProvider>
        <Masthead eyebrow="Track" title="Halogen" />
      </MotionProvider>
    );
    expect(container.textContent).toBe("TrackHalogen");
  });
});
