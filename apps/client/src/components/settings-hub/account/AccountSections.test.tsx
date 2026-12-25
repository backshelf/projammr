import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { WIDEST_PASSWORD_RULE } from "@workspace/ui/lib/password-rule";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactNode } from "react";

type ApiReply = { data?: unknown; error?: unknown };

const getApi = mock<(path: string) => Promise<ApiReply>>(async () => ({
  data: { deleted: [], blocking: [] },
}));
const deleteUser = mock(async (): Promise<ApiReply> => ({ data: {} }));
const deleteApi = mock<(path: string, init: unknown) => Promise<ApiReply>>(
  async () => ({})
);
const sendVerificationEmail = mock(async (): Promise<ApiReply> => ({
  data: { status: true },
}));
const updateUser = mock(async (): Promise<ApiReply> => ({
  data: { status: true },
}));
const clearImageCacheMock = mock(async () => {});

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/lib/browser-api", () => ({
  browserApi: { GET: getApi, POST: mock(), PATCH: mock(), DELETE: deleteApi },
}));
mock.module("@workspace/api/lib/auth-client", () => ({
  authClient: {
    deleteUser,
    updateUser,
    sendVerificationEmail,
    useSession: () => ({ data: null }),
    listSessions: mock(async () => ({ data: [] })),
  },
}));
mock.module("@/lib/sign-out", () => ({
  clearImageCache: clearImageCacheMock,
  signOut: mock(async () => {}),
}));
mock.module("sonner", () => ({
  toast: { success: mock(), error: mock() },
}));

const { AccountSections } = await import("./AccountSections");

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <MotionProvider>{children}</MotionProvider>
    </PoliciesProvider>
  );
}

const USER = {
  id: "u1",
  name: "Grace",
  email: "grace@example.com",
  image: null,
  emailVerified: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as Parameters<typeof AccountSections>[0]["user"];

beforeEach(() => {
  getApi.mockReset();
  deleteUser.mockReset();
  deleteUser.mockResolvedValue({ data: {} });
  updateUser.mockReset();
  updateUser.mockResolvedValue({ data: { status: true } });
  clearImageCacheMock.mockClear();
});

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

describe("AccountSections DeleteAccountSection", () => {
  it("keeps Delete account disabled while deletion-plan is loading or failed", async () => {
    let resolvePlan!: (reply: ApiReply) => void;
    getApi.mockImplementation((path: string) =>
      path === "/api/me/deletion-plan"
        ? new Promise<ApiReply>((resolve) => {
            resolvePlan = resolve;
          })
        : Promise.resolve({ data: [] })
    );

    render(
      <AccountSections
        apps={null}
        user={USER}
        hasSaves={false}
        emailEnabled={true}
        passwordRule={{ passwordMin: 12, passwordMax: 64 }}
        selfDeletion={true}
      />,
      { wrapper: Wrapper }
    );

    const deleteButton = screen.getByRole("button", {
      name: "Delete account",
    }) as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(true);

    // Resolving with an error keeps Delete account disabled and shows an alert.
    await act(async () => {
      resolvePlan({ error: { message: "Server down" } });
    });

    expect(deleteButton.disabled).toBe(true);
    expect(await screen.findByRole("alert")).not.toBeNull();
  });

  it("clears image/share caches and navigates to / after no-mail self-deletion succeeds", async () => {
    getApi.mockImplementation(async (path: string) =>
      path === "/api/me/deletion-plan"
        ? { data: { deleted: [], blocking: [] } }
        : { data: [] }
    );
    const assign = mock();
    stubGlobal("location", { ...window.location, assign });

    render(
      <AccountSections
        apps={null}
        user={USER}
        hasSaves={false}
        emailEnabled={false}
        passwordRule={{ passwordMin: 12, passwordMax: 64 }}
        selfDeletion={true}
      />,
      { wrapper: Wrapper }
    );

    const passwordInput = document.getElementById(
      "delete-account-password"
    ) as HTMLInputElement;
    expect(passwordInput).not.toBeNull();
    fireEvent.change(passwordInput, { target: { value: "supersecret12" } });

    const deleteButton = screen.getByRole("button", {
      name: "Delete account",
    }) as HTMLButtonElement;
    await waitFor(() => {
      expect(deleteButton.disabled).toBe(false);
    });

    await act(async () => {
      fireEvent.click(deleteButton);
    });

    const confirmInput = await screen.findByLabelText("Type DELETE to confirm");
    fireEvent.change(confirmInput, { target: { value: "DELETE" } });

    const dialogConfirm = screen
      .getAllByRole("button", { name: "Delete account" })
      .at(-1)!;
    await act(async () => {
      fireEvent.click(dialogConfirm);
    });

    expect(deleteUser).toHaveBeenCalledTimes(1);
    expect(clearImageCacheMock).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/");
  });
});

describe("AccountSections AvatarUploader", () => {
  it("prevents duplicate avatar removal calls on rapid double-click", async () => {
    let resolveRemove!: (reply: ApiReply) => void;
    updateUser.mockImplementation(
      () =>
        new Promise<ApiReply>((resolve) => {
          resolveRemove = resolve;
        })
    );

    render(
      <AccountSections
        apps={null}
        user={{ ...USER, image: "/media/images/avatar.png" }}
        hasSaves={false}
        emailEnabled={false}
        passwordRule={WIDEST_PASSWORD_RULE}
        selfDeletion={false}
      />,
      { wrapper: Wrapper }
    );

    const removeBtn = screen.getByRole("button", { name: /Remove/i });
    fireEvent.click(removeBtn);
    fireEvent.click(removeBtn);

    expect(updateUser).toHaveBeenCalledTimes(1);
    expect((removeBtn as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      resolveRemove({ data: { status: true } });
      await Promise.resolve();
    });

    expect((removeBtn as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("AccountSections form accessibility", () => {
  it("renders unique ids and expected autoComplete tokens when ChangeEmailSection and ChangePasswordSection render together", () => {
    getApi.mockImplementation(async (path: string) =>
      path === "/api/me/deletion-plan"
        ? { data: { deleted: [], blocking: [] } }
        : { data: [] }
    );

    const { container } = render(
      <AccountSections
        apps={null}
        user={USER}
        hasSaves={false}
        emailEnabled={false}
        passwordRule={WIDEST_PASSWORD_RULE}
        selfDeletion={true}
      />,
      { wrapper: Wrapper }
    );

    const ids = Array.from(container.querySelectorAll("[id]")).map(
      (el) => el.id
    );
    expect(new Set(ids).size).toBe(ids.length);

    expect(screen.getByLabelText("Name").getAttribute("autocomplete")).toBe(
      "name"
    );
    expect(
      screen.getByLabelText("New email").getAttribute("autocomplete")
    ).toBe("email");
    expect(
      screen.getByLabelText("New password").getAttribute("autocomplete")
    ).toBe("new-password");

    const currentPasswordInputs = screen.getAllByLabelText("Current password");
    expect(currentPasswordInputs).toHaveLength(3);
    for (const input of currentPasswordInputs) {
      expect(input.getAttribute("autocomplete")).toBe("current-password");
    }
    expect(new Set(currentPasswordInputs.map((el) => el.id)).size).toBe(3);
  });
});

describe("AccountSections email", () => {
  const mounted = (emailEnabled: boolean) =>
    render(
      <AccountSections
        apps={null}
        user={{ ...USER, emailVerified: false }}
        hasSaves={false}
        emailEnabled={emailEnabled}
        passwordRule={WIDEST_PASSWORD_RULE}
        selfDeletion={false}
      />,
      { wrapper: Wrapper }
    );

  it("says nothing of an unverified address where no mail could verify it", () => {
    mounted(false);
    expect(document.body.textContent).toContain("Currently grace@example.com.");
    expect(
      screen.queryByRole("button", { name: "Send verification email" })
    ).toBeNull();
  });

  it("offers to send the verification email again where there is mail", async () => {
    mounted(true);
    expect(document.body.textContent).toContain("(unverified)");

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Send verification email" })
      );
    });

    expect(sendVerificationEmail).toHaveBeenCalledWith({
      email: "grace@example.com",
      callbackURL: "/settings/personal/account",
    });
    expect(screen.getByRole("status").textContent).toContain("Sent.");
  });
});

describe("AccountSections connected apps", () => {
  const app = {
    clientId: "c1",
    name: "Claude",
    scopes: ["read", "write"],
    connectedAt: "2026-01-01T00:00:00.000Z",
    lastSignInAt: "2026-01-02T00:00:00.000Z",
  };
  const mounted = (apps: Parameters<typeof AccountSections>[0]["apps"]) =>
    render(
      <AccountSections
        apps={apps}
        user={USER}
        hasSaves={false}
        emailEnabled={false}
        passwordRule={WIDEST_PASSWORD_RULE}
        selfDeletion={false}
      />,
      { wrapper: Wrapper }
    );

  it("is left out where no app is connected and none may be", () => {
    mounted({ enabled: false, apps: [] });
    expect(document.getElementById("account-apps")).toBeNull();
  });

  it("disconnects an app once confirmed, and drops it from the list", async () => {
    mounted({ enabled: true, apps: [app] });
    expect(document.body.textContent).toContain("Can read and change");

    fireEvent.click(screen.getByRole("button", { name: "Disconnect Claude" }));
    expect(deleteApi).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Disconnect" })
      );
    });

    expect(deleteApi).toHaveBeenCalledWith("/api/me/apps/{clientId}", {
      params: { path: { clientId: "c1" } },
    });
    await waitFor(() =>
      expect(document.body.textContent).toContain("No AI assistant")
    );
  });
});
