import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const { resetTokenStands } = await import("./reset-token");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const answering = (answer: () => Response) => {
  const asked = mock<(url: string, init: RequestInit) => Promise<Response>>(
    async () => answer()
  );
  globalThis.fetch = asked as unknown as typeof fetch;
  return asked;
};
const redirectTo = (location: string) => () =>
  new Response(null, { status: 302, headers: { location } });

describe("resetTokenStands", () => {
  it("asks about the token without following the answer", async () => {
    const asked = answering(
      redirectTo("https://app.test/reset-password?token=a%2Fb")
    );
    expect(await resetTokenStands("a/b")).toBe(true);
    const [url, init] = asked.mock.calls[0]!;
    expect(new URL(url).pathname).toBe("/api/auth/reset-password/a%2Fb");
    expect(init.redirect).toBe("manual");
  });

  it("turns down a token that was used or ran out", async () => {
    answering(redirectTo("/reset-password?error=INVALID_TOKEN"));
    expect(await resetTokenStands("used")).toBe(false);
  });

  it("lets the form through when the token could not be checked", async () => {
    answering(() => new Response(null, { status: 429 }));
    expect(await resetTokenStands("t")).toBe(true);
    answering(() => {
      throw new TypeError("refused");
    });
    expect(await resetTokenStands("t")).toBe(true);
  });
});
