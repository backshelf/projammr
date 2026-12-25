import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const loadSharelink = mock(async (): Promise<unknown> => ({
  error: "Not signed in",
  status: 401,
}));
mock.module("@/lib/share-read", () => ({ loadSharelink }));

let session: { kind: string; user?: { id: string } } = { kind: "anonymous" };
mock.module("@/lib/session", () => ({
  getCachedSession: async () => session,
  sessionUser: (s: typeof session) => s.user ?? null,
}));
mock.module("@/actions/instance", () => ({ getInstance: mock() }));

const { default: SharePage, generateMetadata } = await import("./page");
const { SignInPrompt } = await import("@/components/auth/SignInPrompt");
const { CenteredPageShell } =
  await import("@/components/auth/CenteredPageShell");
const { ShareBackBar } = await import("@/components/share/ShareBackBar");
const { ShareRoomProvider } = await import("@/components/share/ShareRoom");

const { ShareUnlock } = await import("@/components/share/ShareUnlock");

const activeSharelink = {
  id: 1,
  name: "Demo mix",
  description: null,
  isDownloadsEnabled: false,
  tracks: [],
};

beforeEach(() => {
  session = { kind: "anonymous" };
  loadSharelink.mockReset();
  loadSharelink.mockResolvedValue({ error: "Not signed in", status: 401 });
});

describe("the share page", () => {
  it("shows the sign-in prompt to a reader the instance turns away", async () => {
    // The prompt is an async server component, which a client render cannot
    // resolve; what the page hands back is the thing to check.
    const page = await SharePage({ params: Promise.resolve({ token: "tok" }) });

    expect((page as React.ReactElement).type).toBe(SignInPrompt);
  });

  it("asks for the password of a locked link, naming nothing in it", async () => {
    loadSharelink.mockResolvedValue({
      error: "This share link asks for a password",
      status: 403,
      code: "password_required",
    });
    const params = Promise.resolve({ token: "tok" });
    const page = (await SharePage({ params })) as React.ReactElement;

    expect(page.type).toBe(ShareUnlock);
    expect(page.props).toEqual({ token: "tok" });
    expect((await generateMetadata({ params })).title).toBe(
      "This share link needs a password"
    );
  });

  it("omits ShareBackBar for signed-out and guest visitors on unavailable share pages", async () => {
    loadSharelink.mockResolvedValue({ error: "Not found", status: 404 });

    for (const kind of ["signed-out", "guest"]) {
      session = { kind };
      const page = (await SharePage({
        params: Promise.resolve({ token: "tok" }),
      })) as React.ReactElement<{ topStrip?: React.ReactElement }>;

      expect(page.type).toBe(CenteredPageShell);
      expect(page.props.topStrip).toBeUndefined();
    }
  });

  it("renders ShareBackBar for signed-in members on unavailable share pages", async () => {
    session = { kind: "member", user: { id: "user-1" } };
    loadSharelink.mockResolvedValue({ error: "Not found", status: 404 });

    const page = (await SharePage({
      params: Promise.resolve({ token: "tok" }),
    })) as React.ReactElement<{ topStrip?: React.ReactElement }>;

    expect(page.type).toBe(CenteredPageShell);
    expect(page.props.topStrip?.type).toBe(ShareBackBar);
  });

  it("omits ShareBackBar for signed-out visitors on active share rooms", async () => {
    session = { kind: "guest", user: { id: "guest-1" } };
    loadSharelink.mockResolvedValue(activeSharelink);

    const page = (await SharePage({
      params: Promise.resolve({ token: "tok" }),
    })) as React.ReactElement;

    expect(page.type).toBe(ShareRoomProvider);
  });

  it("wraps active share rooms with ShareBackBar for signed-in members", async () => {
    session = { kind: "member", user: { id: "user-1" } };
    loadSharelink.mockResolvedValue(activeSharelink);

    const page = (await SharePage({
      params: Promise.resolve({ token: "tok" }),
    })) as React.ReactElement<{ children: React.ReactElement[] }>;

    expect(page.type).toBe("div");
    expect(page.props.children[0]?.type).toBe(ShareBackBar);
    expect(
      (page.props.children[1]?.props as { children: React.ReactElement })
        .children.type
    ).toBe(ShareRoomProvider);
  });
});
