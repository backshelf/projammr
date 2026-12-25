import { describe, expect, it, mock } from "bun:test";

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
mock.module("@/components/dock/TopStrip", () => ({
  TopStrip: ({ back }: { back?: boolean }) => (
    <div data-testid="top-strip" data-back={String(Boolean(back))} />
  ),
  TopStripFallback: () => <div data-testid="top-strip-fallback" />,
}));
mock.module("@/components/auth/ConsentForm", () => ({
  ConsentForm: ({ clientId }: { clientId: string }) => (
    <p>consent for {clientId}</p>
  ),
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

const { default: ConsentPage } = await import("./page");

const visit = (query: Record<string, string>) =>
  ConsentPage({ searchParams: Promise.resolve(query) });

describe("/consent", () => {
  it("redirects a signed-out visitor to /sign-in with the OAuth query", async () => {
    session = { kind: "signed-out" };

    await expect(visit({ client_id: "cli", scope: "openid" })).rejects.toThrow(
      "redirect:/sign-in?client_id=cli&scope=openid"
    );
  });

  it("renders ConsentForm inside CenteredPageShell with a back TopStrip for signed-in members", async () => {
    session = { kind: "member" };

    const page = (await visit({
      client_id: "cli",
      scope: "openid",
    })) as React.ReactElement<{
      title: string;
      topStrip: React.ReactElement<{
        fallback: React.ReactElement;
        children: React.ReactElement<{ back?: boolean }>;
      }>;
    }>;

    expect(JSON.stringify(page)).toContain("Allow access");
    expect(JSON.stringify(page)).toContain("cli");
    expect(page.props.topStrip.props.children.props.back).toBe(true);
    expect(page.props.topStrip.props.fallback).toBeDefined();
  });
});
