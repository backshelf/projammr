import { describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

const { isSignedOut } = await import("@/lib/session-state");

let session: { kind: string } = { kind: "member" };
mock.module("@/lib/session", () => ({
  getCachedSession: async () => session,
  isSignedOut,
}));
mock.module("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
mock.module("@/components/auth/DeviceApproval", () => ({
  DeviceApproval: ({ initialCode }: { initialCode?: string }) => (
    <p>approval for {initialCode ?? "no code"}</p>
  ),
}));
mock.module("@/components/dit/DitSetup", () => ({
  DitSetup: () => <p>the setup steps</p>,
}));
mock.module("@/components/dock/TopStrip", () => ({
  TopStrip: ({ back }: { back?: boolean }) => (
    <div data-testid="top-strip" data-back={String(Boolean(back))} />
  ),
  TopStripFallback: () => <div data-testid="top-strip-fallback" />,
}));
mock.module("@/components/auth/CenteredPageShell", () => ({
  CenteredPageShell: ({
    title,
    topStrip,
    children,
  }: {
    title: string;
    topStrip?: React.ReactNode;
    children: React.ReactNode;
  }) => (
    <section>
      {topStrip}
      <h1>{title}</h1>
      {children}
    </section>
  ),
}));

const { default: DevicePage } = await import("./page");

const visit = (query: Record<string, string>) =>
  DevicePage({ searchParams: Promise.resolve(query) });

describe("/device", () => {
  it("sends a signed-out visitor through sign-in and back to the same code", async () => {
    session = { kind: "signed-out" };

    await expect(visit({ user_code: "ABCD1234" })).rejects.toThrow(
      `redirect:/sign-in?next=${encodeURIComponent("/device?user_code=ABCD1234")}`
    );
  });

  it("treats a share-page guest as signed out", async () => {
    session = { kind: "guest" };

    await expect(visit({})).rejects.toThrow(
      `redirect:/sign-in?next=${encodeURIComponent("/device")}`
    );
  });

  it("shows a member with no code the setup steps, not a lone code box", async () => {
    session = { kind: "member" };

    const html = renderToStaticMarkup(await visit({}));

    expect(html).toContain("the setup steps");
    expect(html).not.toContain("approval for");
  });

  it("hands a signed-in member's code to the approval with a back TopStrip", async () => {
    session = { kind: "member" };

    const page = (await visit({
      user_code: "ABCD1234",
    })) as React.ReactElement<{
      title: string;
      topStrip: React.ReactElement<{
        fallback: React.ReactElement;
        children: React.ReactElement<{ back?: boolean }>;
      }>;
    }>;

    expect(JSON.stringify(page)).toContain("ABCD1234");
    expect(JSON.stringify(page)).toContain("Connect dit");
    expect(page.props.topStrip.props.children.props.back).toBe(true);
    expect(page.props.topStrip.props.fallback).toBeDefined();
  });
});
