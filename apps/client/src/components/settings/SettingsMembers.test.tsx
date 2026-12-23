import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock, type Mock } from "bun:test";
import type {
  MemberRole,
  ProjectInvite,
  ProjectMember,
} from "@workspace/api/api";

mock.module("@/lib/browser-api", () => ({
  browserApi: { GET: mock(), PATCH: mock() },
}));

mock.module("@/actions/members", () => ({
  createInvite: mock(),
  leaveProject: mock(),
  removeMember: mock(),
  revokeInvite: mock(),
  transferOwnership: mock(),
  updateMemberRole: mock(),
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: mock() }),
}));

const copyWithDialogMock = mock(async () => true);
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => copyWithDialogMock,
}));

const writeClipboardTextMock = mock(async () => true);
mock.module("@/lib/copy-text", () => ({
  copyText: writeClipboardTextMock,
}));

const RANK: Record<MemberRole, number> = {
  viewer: 0,
  editor: 1,
  admin: 2,
  owner: 3,
};

let viewerRole: MemberRole = "owner";

mock.module("@/hooks/use-project-role", () => ({
  useProjectRole: () => ({
    role: viewerRole,
    can: (min: MemberRole) => RANK[viewerRole] >= RANK[min],
  }),
}));

mock.module("sonner", () => ({ toast: { success: mock(), error: mock() } }));

const { default: SettingsMembers } = await import("./SettingsMembers");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");
const { PoliciesProvider } = await import("@/lib/policies/provider");
const { DEFAULT_POLICIES } = await import("@/lib/policies/policies");
const { createInvite, removeMember } = await import("@/actions/members");

afterEach(() => {
  cleanup();
  createInviteMock.mockReset();
  removeMemberMock.mockReset();
  copyWithDialogMock.mockClear();
  copyWithDialogMock.mockResolvedValue(true);
  writeClipboardTextMock.mockClear();
  writeClipboardTextMock.mockResolvedValue(true);
});

const member = (
  id: number,
  userId: string,
  name: string,
  role: MemberRole
): ProjectMember =>
  ({
    id,
    userId,
    role,
    user: { id: userId, name, image: null },
  }) as ProjectMember;

const invite = {
  id: 9,
  email: "cy@example.com",
  role: "viewer",
  token: "t",
  expiresAt: "2030-01-01T00:00:00.000Z",
  invitedByName: "Ada",
} as ProjectInvite;

const renderMembers = async (
  members: ProjectMember[],
  settings: Record<string, unknown> = {},
  invites: ProjectInvite[] = [],
  confirmMemberRemoval = true,
  emailEnabled = false
) => {
  await act(async () => {
    render(
      <PoliciesProvider
        policies={{
          ...DEFAULT_POLICIES,
          feedback: {
            ...DEFAULT_POLICIES.feedback,
            confirmDeletes: {
              ...DEFAULT_POLICIES.feedback.confirmDeletes,
              member: confirmMemberRemoval,
            },
          },
        }}
      >
        <SettingsProvider initial={effectiveSettings(settings, "v1")}>
          <SettingsMembers
            projectId={1}
            projectName="Night Signals"
            currentUserId="u1"
            members={members}
            invites={invites}
            emailEnabled={emailEnabled}
          />
        </SettingsProvider>
      </PoliciesProvider>
    );
  });
};

const createInviteMock = createInvite as unknown as Mock<typeof createInvite>;
const removeMemberMock = removeMember as unknown as Mock<typeof removeMember>;

describe("SettingsMembers", () => {
  it("defaults the invite role to the project's setting", async () => {
    viewerRole = "owner";
    await renderMembers([], { "project-sharing.inviteRole": "editor" });

    expect(
      screen.getByRole("combobox", { name: "Invite role" }).textContent
    ).toBe("editor");
  });

  it("lets an editor invite, without the pending list, when editors may", async () => {
    viewerRole = "editor";
    await renderMembers([], { "project-sharing.whoMayInvite": "editor" }, [
      invite,
    ]);

    expect(screen.getByRole("combobox", { name: "Invite role" })).toBeDefined();
    expect(screen.queryByText("PENDING INVITES")).toBeNull();
  });

  it("falls back to the highest role an editor may grant", async () => {
    viewerRole = "editor";
    await renderMembers([], {
      "project-sharing.whoMayInvite": "editor",
      "project-sharing.inviteRole": "admin",
    });

    expect(
      screen.getByRole("combobox", { name: "Invite role" }).textContent
    ).toBe("editor");
  });

  it("shows an editor neither the form nor the pending list when admins invite", async () => {
    viewerRole = "editor";
    await renderMembers([], { "project-sharing.whoMayInvite": "admin" }, [
      invite,
    ]);

    expect(screen.queryByRole("combobox", { name: "Invite role" })).toBeNull();
    expect(screen.queryByText("PENDING INVITES")).toBeNull();
  });

  it("shows an admin the form and the pending list", async () => {
    viewerRole = "admin";
    await renderMembers([], {}, [invite]);

    expect(screen.getByRole("combobox", { name: "Invite role" })).toBeDefined();
    expect(screen.getByText("PENDING INVITES")).toBeDefined();
  });

  it("offers Leave, not Remove, on the caller's own row", async () => {
    viewerRole = "owner";
    await renderMembers([
      member(1, "u1", "Ada", "owner"),
      member(2, "u2", "Bo", "editor"),
    ]);

    expect(screen.getAllByRole("button", { name: "Leave" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Remove Ada" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Bo" })).toBeDefined();
  });

  describe("removing a member", () => {
    const roster = () => [
      member(1, "u1", "Ada", "owner"),
      member(2, "u2", "Bo", "editor"),
    ];

    it("asks first, keeps on cancel, and removes only once confirmed", async () => {
      viewerRole = "owner";
      removeMemberMock.mockResolvedValue({} as never);
      await renderMembers(roster());

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove Bo" }));
      });
      expect(screen.getByText("Remove Bo?")).toBeDefined();
      expect(removeMemberMock).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      });
      expect(removeMemberMock).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove Bo" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
      });
      expect(removeMemberMock).toHaveBeenCalledWith(1, "u2");
    });

    it("removes at once when member removals are switched off", async () => {
      viewerRole = "owner";
      removeMemberMock.mockResolvedValue({} as never);
      await renderMembers(roster(), {}, [], false);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove Bo" }));
      });

      expect(screen.queryByText("Remove Bo?")).toBeNull();
      expect(removeMemberMock).toHaveBeenCalledWith(1, "u2");
    });
  });

  it("offers Leave to a viewer, who can remove nobody", async () => {
    viewerRole = "viewer";
    await renderMembers([
      member(1, "u1", "Ada", "viewer"),
      member(2, "u2", "Bo", "owner"),
    ]);

    expect(screen.getAllByRole("button", { name: "Leave" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
  });

  it("hides Remove on the project owner when viewed by an admin and unlocks pending state on rejected revoke/remove", async () => {
    viewerRole = "admin";
    const { revokeInvite } = await import("@/actions/members");
    const revokeMock = revokeInvite as Mock<typeof revokeInvite>;
    revokeMock.mockRejectedValueOnce(new Error("network"));
    removeMemberMock.mockRejectedValueOnce(new Error("network"));

    await renderMembers(
      [
        member(1, "u1", "Ada", "admin"),
        member(2, "u2", "Owner Person", "owner"),
        member(3, "u3", "Bo", "editor"),
      ],
      {},
      [
        {
          id: 99,
          email: "guest@example.com",
          role: "viewer",
          token: "tok",
          invitedByName: "Ada",
          expiresAt: "2026-12-31T00:00:00.000Z",
        } as unknown as ProjectInvite,
      ],
      false
    );

    expect(
      screen.queryByRole("button", { name: "Remove Owner Person" })
    ).toBeNull();

    const removeBo = screen.getByRole("button", {
      name: "Remove Bo",
    }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(removeBo);
    });
    expect(removeBo.disabled).toBe(false);

    const revokeBtn = screen.getByRole("button", {
      name: "Revoke invite for guest@example.com",
    }) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(revokeBtn);
    });
    expect(revokeBtn.disabled).toBe(false);
  });

  describe("post-invite share bar", () => {
    it("auto-copies the invite link and confirms it inline when email delivery is off", async () => {
      viewerRole = "owner";
      createInviteMock.mockResolvedValueOnce({
        id: 42,
        email: "maya@example.com",
        role: "editor",
        token: "tok-auto",
        expiresAt: "2030-01-01T00:00:00.000Z",
        invitedByName: "Ada",
      } as ProjectInvite);

      await renderMembers([], {}, [], true, false);

      fireEvent.change(screen.getByLabelText("Email address"), {
        target: { value: "maya@example.com" },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Invite" }));
      });

      expect(writeClipboardTextMock).toHaveBeenCalledWith(
        `${window.location.origin}/invite/tok-auto`
      );
      const status = screen.getByRole("status");
      expect(status.textContent).toContain("maya@example.com");
      expect(status.textContent).toContain("invite link copied to clipboard");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      });
      expect(copyWithDialogMock).toHaveBeenCalledWith(
        `${window.location.origin}/invite/tok-auto`,
        { success: "Invite link copied" }
      );
    });

    it("handles blocked clipboard writes gracefully while keeping Copy link usable", async () => {
      viewerRole = "owner";
      writeClipboardTextMock.mockResolvedValueOnce(false);
      createInviteMock.mockResolvedValueOnce({
        id: 43,
        email: "blocked@example.com",
        role: "editor",
        token: "tok-blocked",
        expiresAt: "2030-01-01T00:00:00.000Z",
        invitedByName: "Ada",
      } as ProjectInvite);

      await renderMembers([], {}, [], true, false);

      fireEvent.change(screen.getByLabelText("Email address"), {
        target: { value: "blocked@example.com" },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Invite" }));
      });

      const status = screen.getByRole("status");
      expect(status.textContent).toContain("blocked@example.com");
      expect(status.textContent).toContain(
        "Email delivery is off — copy the invite link to share it."
      );

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      });
      expect(copyWithDialogMock).toHaveBeenCalledWith(
        `${window.location.origin}/invite/tok-blocked`,
        { success: "Invite link copied" }
      );
    });

    it("reports email delivery without auto-copying when emailEnabled is true", async () => {
      viewerRole = "owner";
      createInviteMock.mockResolvedValueOnce({
        id: 44,
        email: "mailed@example.com",
        role: "editor",
        token: "tok-mailed",
        expiresAt: "2030-01-01T00:00:00.000Z",
        invitedByName: "Ada",
      } as ProjectInvite);

      await renderMembers([], {}, [], true, true);

      fireEvent.change(screen.getByLabelText("Email address"), {
        target: { value: "mailed@example.com" },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Invite" }));
      });

      expect(writeClipboardTextMock).not.toHaveBeenCalled();
      const status = screen.getByRole("status");
      expect(status.textContent).toContain("mailed@example.com");
      expect(status.textContent).toContain("Invite email sent");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      });
      expect(copyWithDialogMock).toHaveBeenCalledWith(
        `${window.location.origin}/invite/tok-mailed`,
        { success: "Invite link copied" }
      );
    });
  });
});
