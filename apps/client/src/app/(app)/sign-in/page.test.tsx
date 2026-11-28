import { describe, expect, it, mock } from "bun:test";

let session: { kind: string } = { kind: "member" };
mock.module("@/lib/session", () => ({ getCachedSession: async () => session }));
mock.module("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
mock.module("@/components/auth/SignInPrompt", () => ({
  SignInPrompt: () => <p>sign in</p>,
}));

const { default: SignInPage } = await import("./page");

const visit = (query: Record<string, string>) =>
  SignInPage({ searchParams: Promise.resolve(query) });

const redirectedTo = async (query: Record<string, string>) => {
  try {
    await visit(query);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("the page did not redirect");
};

describe("/sign-in", () => {
  it("redirects a signed-in member to a safe next path and sanitises unsafe/missing next to /", async () => {
    session = { kind: "member" };
    expect(await redirectedTo({ next: "/device?user_code=ABCD1234" })).toBe(
      "redirect:/device?user_code=ABCD1234"
    );
    expect(await redirectedTo({})).toBe("redirect:/");
    for (const unsafe of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "/..//evil.example",
    ]) {
      expect(await redirectedTo({ next: unsafe })).toBe("redirect:/");
    }
  });

  it("renders instead of redirecting for signed OAuth resumption queries and signed-out visitors", async () => {
    session = { kind: "member" };
    expect(
      await visit({ next: "/device", client_id: "mcp", sig: "x" })
    ).toBeTruthy();

    session = { kind: "signed-out" };
    expect(await visit({ next: "/device?user_code=ABCD1234" })).toBeTruthy();
  });
});
