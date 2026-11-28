import { describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";

let pending = false;

mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    className,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown }) {
    return (
      <a
        href={typeof href === "string" ? href : JSON.stringify(href)}
        className={className}
        data-forwarded={JSON.stringify(rest)}
      >
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending }),
}));

const { AppLink } = await import("./AppLink");

describe("AppLink", () => {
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
});
