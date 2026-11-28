import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { InstanceMachinesPage } from "@workspace/api/api";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import type { ComponentProps } from "react";

mock.module("next/navigation", () => ({
  usePathname: () => "/settings/instance/machines",
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown }) {
    return (
      <a href={String(href)} {...rest}>
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending: false }),
}));

const { AdminMachinesTable } = await import("./AdminMachinesTable");

const format = defaultFormatters("UTC");

const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3600 * 1000).toISOString();

const page = (
  items: InstanceMachinesPage["items"],
  total = items.length
): InstanceMachinesPage => ({ items, total });

const machine = (
  over: Partial<InstanceMachinesPage["items"][number]> = {}
): InstanceMachinesPage["items"][number] => ({
  id: "machine-0001-abcdef",
  name: "Studio Mac",
  platform: "macOS",
  appVersion: "0.10.0",
  lastSeenAt: hoursAgo(3),
  owner: { id: "u1", name: "Alex" },
  ...over,
});

afterEach(cleanup);

describe("AdminMachinesTable", () => {
  it("lists machines read-only with no action buttons", () => {
    render(
      <AdminMachinesTable
        data={page([machine()])}
        page={1}
        pageSize={20}
        format={format}
      />
    );

    expect(screen.getByText("Studio Mac")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when no machine has signed in", () => {
    render(
      <AdminMachinesTable
        data={page([])}
        page={1}
        pageSize={20}
        format={format}
      />
    );

    expect(screen.getByText(/No machine has signed in/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("pages when there are more machines than a page holds", () => {
    render(
      <AdminMachinesTable
        data={page([machine()], 45)}
        page={2}
        pageSize={20}
        format={format}
      />
    );

    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Prev/ }).getAttribute("href")
    ).toBe("/settings/instance/machines?page=1");
  });
});
