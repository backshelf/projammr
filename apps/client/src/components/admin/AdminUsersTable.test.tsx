import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { InstanceUsersPage } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const refreshMock = mock(() => {});
const updateInstanceUserMock = mock(async () => ({ ok: true }));
const createResetLinkMock = mock(async () => ({
  url: "https://example.test/reset-password?token=abc",
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: mock(() => {}),
    replace: mock(() => {}),
    refresh: refreshMock,
  }),
  usePathname: () => "/settings/instance/users",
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
mock.module("@/actions/admin", () => ({
  updateInstanceUser: updateInstanceUserMock,
  createResetLink: createResetLinkMock,
}));

const { hasUndo, undoLast } = await import("@/lib/action-toast");
const { AdminUsersTable } = await import("./AdminUsersTable");

const USERS_PAGE: InstanceUsersPage = {
  page: 1,
  pageSize: 20,
  rowCount: 2,
  rows: [
    {
      id: "admin-1",
      name: "Alex Admin",
      email: "alex@example.test",
      instanceRole: "admin",
      disabled: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      lastSeenAt: "2026-06-01T10:00:00.000Z",
      storageBytes: 2048,
      projectCount: 3,
    },
    {
      id: "user-2",
      name: "Sam Member",
      email: "sam@example.test",
      instanceRole: "user",
      disabled: false,
      createdAt: "2026-01-02T00:00:00.000Z",
      lastSeenAt: null,
      storageBytes: 1024,
      projectCount: 1,
    },
  ],
};

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  refreshMock.mockClear();
  updateInstanceUserMock.mockClear();
  createResetLinkMock.mockClear();
});

const item = (name: string) => screen.getByRole("menuitem", { name });

/** Opens an account's menu, and picks `action` from it when one is given. */
async function choose(user: string, action?: string) {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${user}` })
    );
  });
  if (!action) return;
  await act(async () => {
    fireEvent.click(item(action));
  });
}

describe("AdminUsersTable", () => {
  it("holds back what would leave no admin, and says why", async () => {
    render(<AdminUsersTable data={USERS_PAGE} />, { wrapper: MotionProvider });

    await choose("Alex Admin");
    expect(
      screen.getByText("The instance needs at least one admin who can sign in.")
    ).toBeTruthy();
    expect(item("Remove admin").getAttribute("aria-disabled")).toBe("true");
    expect(item("Disable").getAttribute("aria-disabled")).toBe("true");
    expect(item("Create reset link").getAttribute("aria-disabled")).not.toBe(
      "true"
    );
  });

  it("renders a responsive mobile card list with an action sheet below md", async () => {
    stubGlobal("innerWidth", 375);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const { container } = render(<AdminUsersTable data={USERS_PAGE} />, {
      wrapper: MotionProvider,
    });
    await act(async () => {});

    expect(screen.queryByRole("table")).toBeNull();
    expect(
      container.querySelector('[data-slot="admin-users-mobile-cards"]')
    ).not.toBeNull();
    expect(screen.getByRole("list", { name: "Users" })).toBeTruthy();
    expect(screen.getByText("Alex Admin")).toBeTruthy();
    expect(screen.getByText("alex@example.test")).toBeTruthy();
    expect(screen.getByText("3 projects")).toBeTruthy();
    expect(
      screen.getByText("The instance needs at least one admin who can sign in.")
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Sam Member" })
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Disable" }));
    });

    expect(updateInstanceUserMock).toHaveBeenCalledWith("user-2", {
      disabled: true,
    });
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("clears busyUserId in finally when updateInstanceUser or createResetLink rejects", async () => {
    updateInstanceUserMock.mockRejectedValueOnce(new Error("network"));
    createResetLinkMock.mockRejectedValueOnce(new Error("network"));

    render(<AdminUsersTable data={USERS_PAGE} />, {
      wrapper: MotionProvider,
    });

    const trigger = () =>
      screen.getByRole("button", {
        name: "Actions for Sam Member",
      }) as HTMLButtonElement;
    await choose("Sam Member", "Disable");
    expect(trigger().disabled).toBe(false);
    await choose("Sam Member", "Create reset link");
    expect(trigger().disabled).toBe(false);
  });

  it("asks before making someone an admin, then offers Undo", async () => {
    render(<AdminUsersTable data={USERS_PAGE} />, { wrapper: MotionProvider });

    await choose("Sam Member", "Make admin");
    expect(updateInstanceUserMock).not.toHaveBeenCalled();
    expect(screen.getByText("Make Sam Member an admin?")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Make admin" }));
    });
    expect(updateInstanceUserMock).toHaveBeenCalledWith("user-2", {
      instanceRole: "admin",
    });
    expect(refreshMock).not.toHaveBeenCalled();

    expect(hasUndo()).toBe(true);
    await act(async () => undoLast());
    expect(updateInstanceUserMock).toHaveBeenLastCalledWith("user-2", {
      instanceRole: "user",
    });
  });

  it("filters users by name or email and sorts by project count", async () => {
    render(<AdminUsersTable data={USERS_PAGE} />, { wrapper: MotionProvider });
    await act(async () => {});

    fireEvent.change(screen.getByLabelText("Search users"), {
      target: { value: "sam@example" },
    });
    expect(screen.getByText("Sam Member")).toBeTruthy();
    expect(screen.queryByText("Alex Admin")).toBeNull();

    fireEvent.change(screen.getByLabelText("Search users"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Sort users"), {
      target: { value: "name" },
    });
    expect(screen.getByText("Alex Admin")).toBeTruthy();
    expect(screen.getByText("Sam Member")).toBeTruthy();
  });

  it("renders both desktop table (hidden md:block) and mobile cards (md:hidden) in SSR HTML without duplicate ids", () => {
    const html = renderToStaticMarkup(
      <MotionProvider>
        <AdminUsersTable data={USERS_PAGE} />
      </MotionProvider>
    );
    const doc = new DOMParser().parseFromString(html, "text/html");

    const desktopSlot = doc.querySelector(".hidden.md\\:block");
    expect(desktopSlot?.querySelector("table")).not.toBeNull();

    const mobileCards = doc.querySelector(
      '[data-slot="admin-users-mobile-cards"]'
    );
    expect(mobileCards?.className).toContain("md:hidden");
    expect(mobileCards?.textContent).toContain("Alex Admin");

    const ids = Array.from(doc.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
