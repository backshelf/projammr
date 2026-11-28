import { describe, expect, it, mock } from "bun:test";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}
class NotFoundError extends Error {}

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  notFound: () => {
    throw new NotFoundError("NOT_FOUND");
  },
}));

const Page = (await import("./[[...tab]]/page")).default;

async function redirectOf(tab?: string[]): Promise<string> {
  try {
    await Page({ params: Promise.resolve(tab === undefined ? {} : { tab }) });
  } catch (error) {
    if (error instanceof RedirectError) return error.url;
    throw error;
  }
  throw new Error("the page rendered instead of redirecting");
}

describe("the admin URLs", () => {
  it("redirects /admin, renames /admin/registration, and preserves prototype-property tab names safely", async () => {
    expect(await redirectOf()).toBe("/settings/instance");
    expect(await redirectOf(["registration"])).toBe(
      "/settings/instance/instance-access"
    );
    expect(await redirectOf(["users"])).toBe("/settings/instance/users");
    expect(await redirectOf(["constructor"])).toBe(
      "/settings/instance/constructor"
    );
  });

  it("returns 404 for paths deeper than one tab", async () => {
    await expect(
      Page({ params: Promise.resolve({ tab: ["users", "extra"] }) })
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
