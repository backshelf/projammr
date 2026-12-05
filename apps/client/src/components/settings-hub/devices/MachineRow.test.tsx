import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { Machine } from "@workspace/api/api";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactNode } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("./use-machine-mutation", () => ({
  useMachineMutation: () => mock(async () => {}),
}));

const { MachineRow } = await import("./MachineRow");

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <MotionProvider>
        <ul>{children}</ul>
      </MotionProvider>
    </PoliciesProvider>
  );
}

afterEach(cleanup);

describe("MachineRow", () => {
  it("collapses pushedRepos past 8 items behind an expandable searchable toggle with 44px coarse targets", () => {
    const pushedRepos = Array.from({ length: 50 }, (_, index) => ({
      id: index + 1,
      name: index === 42 ? "Needle Track Set" : `Studio Repo ${index + 1}`,
      projectId: 7,
    }));
    const machine = {
      id: "m1",
      name: "spenbook",
      platform: "macOS",
      appVersion: "0.4.0",
      online: true,
      lastSeenAt: "2026-06-01T00:00:00.000Z",
      openSession: null,
      neverHere: [],
      repoIds: pushedRepos.map((r) => r.id),
      pushedRepos,
    } as unknown as Machine;

    render(<MachineRow machine={machine} />, { wrapper: Wrapper });

    const initialLinks = screen.getAllByRole("link");
    expect(initialLinks).toHaveLength(8);
    expect(initialLinks[0]!.className).toContain("coarse:min-h-11");

    const toggle = screen.getByRole("button", {
      name: "Show all 50 repositories",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.className).toContain("coarse:min-h-11");

    fireEvent.click(toggle);
    expect(screen.getAllByRole("link")).toHaveLength(50);

    const search = screen.getByRole("searchbox", {
      name: "Filter repositories pushed from spenbook",
    });
    fireEvent.change(search, { target: { value: "needle" } });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Needle Track Set" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.getAllByRole("link")).toHaveLength(8);
  });
});
