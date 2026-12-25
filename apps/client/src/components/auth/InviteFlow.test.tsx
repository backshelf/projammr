import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";

mock.module("@/lib/brand", () => ({ cachedBrand: async () => DEFAULT_BRAND }));

const signUpEmail = mock(async (): Promise<unknown> => ({
  data: null,
  error: {
    code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
    message: "User already exists. Use another email.",
  },
}));
const signInEmail = mock(async () => ({
  data: { token: "session-tok" },
  error: null,
}));
mock.module("@workspace/api/lib/auth-client", () => ({
  authClient: {
    signIn: { email: signInEmail },
    signUp: { email: signUpEmail },
  },
}));

const signOutMock = mock(async () => {});
mock.module("@/lib/sign-out", () => ({
  signOut: signOutMock,
}));

const acceptInvite = mock(
  async (): Promise<{ projectId: number } | { error: string }> => ({
    projectId: 1,
  })
);
const getInvitePreview = mock(async (): Promise<unknown> => ({
  projectName: "Night Drive",
  invitedByName: "Ada",
  role: "editor",
  email: "grace@example.com",
  accepted: false,
  expired: false,
  memberOf: null,
}));
mock.module("@/actions/members", () => ({ acceptInvite, getInvitePreview }));
mock.module("@/lib/server-data", () => ({
  cachedInstance: async () => ({
    registration: "closed",
    hasUsers: true,
    emailEnabled: false,
    version: "test",
    updateCheck: false,
    passwordMin: 12,
    passwordMax: 64,
    guestAccess: true,
    selfDeletion: true,
  }),
}));

import { signInUrlFor } from "@/lib/next-path";
import { sessionUser, type SessionState } from "@/lib/session-state";

let currentSession: SessionState = { kind: "signed-out" };
mock.module("@/lib/session", () => ({
  getCachedSession: async () => currentSession,
  sessionUser,
}));

const routerRefresh = mock();
const routerReplace = mock();
class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}
mock.module("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  useRouter: () => ({ refresh: routerRefresh, replace: routerReplace }),
}));
mock.module("sonner", () => ({
  toast: Object.assign(mock(), { success: mock(), error: mock() }),
}));
mock.module("@/components/dock/TopStrip", () => ({
  TopStrip: ({ back }: { back?: boolean }) => (
    <div data-testid="top-strip" data-back={String(Boolean(back))} />
  ),
  TopStripFallback: () => <div data-testid="top-strip-fallback" />,
}));

const { default: InviteFlow } = await import("./InviteFlow");
const { SignInPrompt } = await import("./SignInPrompt");
const { default: InvitePage } =
  await import("../../app/(app)/invite/[token]/page");

afterEach(() => {
  cleanup();
  currentSession = { kind: "signed-out" };
  acceptInvite.mockClear();
  acceptInvite.mockResolvedValue({ projectId: 1 });
  signInEmail.mockClear();
  signOutMock.mockClear();
  routerRefresh.mockClear();
  routerReplace.mockClear();
});

const renderFlow = (signedIn: boolean, signedInEmail?: string) =>
  render(
    <InviteFlow
      token="tok"
      email="grace@example.com"
      signedIn={signedIn}
      signedInEmail={signedInEmail}
    />,
    { wrapper: MotionProvider }
  );

const tabNames = () =>
  screen.queryAllByRole("tab").map((tab) => tab.textContent);

const emailField = () => screen.getByLabelText("Email") as HTMLInputElement;

describe("InviteFlow signed out", () => {
  it("leads with the register tab, omits guest/accept, and locks the invited email on both tabs", () => {
    renderFlow(false);

    expect(tabNames()).toEqual(["Register", "Sign in"]);
    expect(
      screen.getByRole("tab", { name: "Register" }).getAttribute("data-active")
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Accept invite" })).toBeNull();
    expect(emailField().value).toBe("grace@example.com");
    expect(emailField().readOnly).toBe(true);

    fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
    expect(emailField().value).toBe("grace@example.com");
    expect(emailField().readOnly).toBe(true);
  });

  it("auto-accepts the invite and navigates to the project right after sign-in", async () => {
    renderFlow(false);

    fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-horse-battery" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    });

    await waitFor(() => {
      expect(acceptInvite).toHaveBeenCalledWith("tok");
      expect(routerReplace).toHaveBeenCalledWith("/project/1");
      expect(routerRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it("falls back to the manual accept button with an inline error when auto-accept fails", async () => {
    acceptInvite.mockResolvedValueOnce({ error: "This invite has expired" });
    renderFlow(false);

    fireEvent.click(screen.getByRole("tab", { name: "Sign in" }));
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-horse-battery" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    });

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "This invite has expired"
      );
      expect(
        screen.getByRole("button", { name: "Accept invite" })
      ).not.toBeNull();
    });
    expect(routerReplace).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Accept invite" }));
    });

    await waitFor(() => {
      expect(acceptInvite).toHaveBeenCalledTimes(2);
      expect(routerReplace).toHaveBeenCalledWith("/project/1");
    });
  });
});

describe("registering an address that has an account", () => {
  it("points at signing in, not at another address", async () => {
    renderFlow(false);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Grace" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-horse-battery" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    });
    expect(
      await screen.findByText(
        "This address already has an account. Sign in with it instead."
      )
    ).not.toBeNull();
  });
});

describe("InviteFlow signed in", () => {
  it("renders Accept in place of the forms with a Back to projects link", () => {
    renderFlow(true);

    expect(
      screen.getByRole("button", { name: "Accept invite" })
    ).not.toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Back to projects" })
        .getAttribute("href")
    ).toBe("/projects");
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });

  it("refreshes the shell router after accepting an invite so AppSidebar and Dock include the new project", async () => {
    renderFlow(true);

    fireEvent.click(screen.getByRole("button", { name: "Accept invite" }));

    await Promise.resolve();
    await Promise.resolve();

    expect(acceptInvite).toHaveBeenCalledWith("tok");
    expect(routerReplace).toHaveBeenCalledWith("/project/1");
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders the inline mismatch switch card and signs out on click when signed-in email differs", async () => {
    renderFlow(true, "other@example.com");

    expect(screen.queryByRole("button", { name: "Accept invite" })).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Back to projects" })
        .getAttribute("href")
    ).toBe("/projects");
    expect(screen.getAllByText("other@example.com").length).toBeGreaterThan(0);
    expect(screen.getAllByText("grace@example.com").length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Sign out and use grace@example.com",
        })
      );
    });

    expect(signOutMock).toHaveBeenCalledTimes(1);
  });

  it("treats email comparison case-insensitively", () => {
    renderFlow(true, "GRACE@EXAMPLE.COM");

    expect(
      screen.getByRole("button", { name: "Accept invite" })
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Sign out and use grace@example.com",
      })
    ).toBeNull();
  });
});

describe("the invite page", () => {
  const renderPage = async () =>
    render(await InvitePage({ params: Promise.resolve({ token: "tok" }) }), {
      wrapper: MotionProvider,
    });

  it("holds the register form to the instance's password rule", async () => {
    await renderPage();

    expect(screen.getByText("At least 12 characters")).not.toBeNull();
  });

  it("shows the sign-in prompt to a caller the instance turns away", async () => {
    getInvitePreview.mockResolvedValueOnce({
      error: "Not signed in",
      status: 401,
    });
    const page = await InvitePage({
      params: Promise.resolve({ token: "tok" }),
    });

    expect((page as React.ReactElement).type).toBe(SignInPrompt);
  });

  it("treats an anonymous share-page guest session as signed out", async () => {
    currentSession = {
      kind: "guest",
      user: {
        id: "guest-1",
        name: "Guest",
        email: "guest@anonymous.local",
        isAnonymous: true,
      } as Extract<SessionState, { kind: "guest" }>["user"],
      session: { id: "sess-1" } as Extract<
        SessionState,
        { kind: "guest" }
      >["session"],
    };

    await renderPage();

    expect(tabNames()).toEqual(["Register", "Sign in"]);
    expect(screen.queryByRole("button", { name: "Accept invite" })).toBeNull();
  });

  it("shows the Accept invite button for a signed-in member session with a matching email", async () => {
    currentSession = {
      kind: "member",
      user: {
        id: "user-1",
        name: "Grace",
        email: "grace@example.com",
        isAnonymous: false,
      } as Extract<SessionState, { kind: "member" }>["user"],
      session: { id: "sess-2" } as Extract<
        SessionState,
        { kind: "member" }
      >["session"],
    };

    await renderPage();

    expect(
      screen.getByRole("button", { name: "Accept invite" })
    ).not.toBeNull();
    expect(tabNames()).toEqual([]);
  });

  it("shows the inline mismatch switch card when signed in as a different email", async () => {
    currentSession = {
      kind: "member",
      user: {
        id: "user-2",
        name: "Maya",
        email: "maya.personal@example.com",
        isAnonymous: false,
      } as Extract<SessionState, { kind: "member" }>["user"],
      session: { id: "sess-3" } as Extract<
        SessionState,
        { kind: "member" }
      >["session"],
    };

    await renderPage();

    expect(screen.queryByRole("button", { name: "Accept invite" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Sign out and use grace@example.com" })
    ).not.toBeNull();
    expect(
      screen.getByText("Ada invited you to Night Drive as an editor.")
    ).not.toBeNull();
    expect(screen.getByTestId("top-strip").getAttribute("data-back")).toBe(
      "true"
    );
    expect(
      screen
        .getByRole("link", { name: "Back to projects" })
        .getAttribute("href")
    ).toBe("/projects");
  });

  const used = (over: object) => ({
    projectName: "Night Drive",
    invitedByName: "Ada",
    role: "editor",
    email: "grace@example.com",
    accepted: true,
    expired: false,
    memberOf: null,
    ...over,
  });

  it("takes a member who opens a used or expired invite to the project", async () => {
    for (const state of [{}, { accepted: false, expired: true }]) {
      getInvitePreview.mockResolvedValueOnce(used({ ...state, memberOf: 7 }));
      const error = await InvitePage({
        params: Promise.resolve({ token: "tok" }),
      }).then(
        () => null,
        (thrown: unknown) => thrown
      );
      expect((error as RedirectError).url).toBe("/project/7");
    }
  });

  it("offers a signed-out reader of a dead invite the way in, back to it", async () => {
    for (const preview of [
      used({}),
      used({ accepted: false, expired: true }),
      { error: "Not found", status: 404 },
    ]) {
      getInvitePreview.mockResolvedValueOnce(preview);
      await renderPage();
      expect(
        screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
      ).toBe(signInUrlFor("/invite/tok"));
      cleanup();
    }
  });

  it("says what the role can do", async () => {
    await renderPage();
    expect(
      screen.getByText(
        /as an editor\. You can add, change and delete music, and make share links\./
      )
    ).not.toBeNull();
  });

  it("omits TopStrip and /projects links when signed out on active, invalid, accepted, and expired invites", async () => {
    await renderPage();
    expect(screen.queryByTestId("top-strip")).toBeNull();
    expect(screen.queryByRole("link", { name: "Back to projects" })).toBeNull();
    cleanup();

    getInvitePreview.mockResolvedValueOnce({ error: "Not found", status: 404 });
    await renderPage();
    expect(screen.queryByTestId("top-strip")).toBeNull();
    expect(screen.queryByRole("link", { name: "Back to projects" })).toBeNull();
    cleanup();

    getInvitePreview.mockResolvedValueOnce({
      projectName: "Night Drive",
      invitedByName: "Ada",
      role: "editor",
      email: "grace@example.com",
      accepted: true,
      expired: false,
      memberOf: null,
    });
    await renderPage();
    expect(screen.queryByTestId("top-strip")).toBeNull();
    expect(screen.queryByRole("link", { name: "Back to projects" })).toBeNull();
    cleanup();

    getInvitePreview.mockResolvedValueOnce({
      projectName: "Night Drive",
      invitedByName: "Ada",
      role: "editor",
      email: "grace@example.com",
      accepted: false,
      expired: true,
      memberOf: null,
    });
    await renderPage();
    expect(screen.queryByTestId("top-strip")).toBeNull();
    expect(screen.queryByRole("link", { name: "Back to projects" })).toBeNull();
  });

  it("shows TopStrip back and a Back to projects link on invalid, accepted, and expired invites when signed in", async () => {
    currentSession = {
      kind: "member",
      user: {
        id: "user-1",
        name: "Grace",
        email: "grace@example.com",
        isAnonymous: false,
      } as Extract<SessionState, { kind: "member" }>["user"],
      session: { id: "sess-2" } as Extract<
        SessionState,
        { kind: "member" }
      >["session"],
    };

    getInvitePreview.mockResolvedValueOnce({ error: "Not found", status: 404 });
    await renderPage();
    expect(screen.getByTestId("top-strip").getAttribute("data-back")).toBe(
      "true"
    );
    expect(
      screen
        .getByRole("link", { name: "Back to projects" })
        .getAttribute("href")
    ).toBe("/projects");
    cleanup();

    getInvitePreview.mockResolvedValueOnce({
      projectName: "Night Drive",
      invitedByName: "Ada",
      role: "editor",
      email: "grace@example.com",
      accepted: true,
      expired: false,
      memberOf: null,
    });
    await renderPage();
    expect(screen.getByTestId("top-strip").getAttribute("data-back")).toBe(
      "true"
    );
    expect(
      screen
        .getByRole("link", { name: "Back to projects" })
        .getAttribute("href")
    ).toBe("/projects");
    cleanup();

    getInvitePreview.mockResolvedValueOnce({
      projectName: "Night Drive",
      invitedByName: "Ada",
      role: "editor",
      email: "grace@example.com",
      accepted: false,
      expired: true,
      memberOf: null,
    });
    await renderPage();
    expect(screen.getByTestId("top-strip").getAttribute("data-back")).toBe(
      "true"
    );
    expect(
      screen
        .getByRole("link", { name: "Back to projects" })
        .getAttribute("href")
    ).toBe("/projects");
  });
});
