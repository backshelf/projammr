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
const { createInvite, removeMember, transferOwnership } =
  await import("@/actions/members");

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
  declinedAt: null,
} as ProjectInvite;

const DAY_MS = 86_400_000;

const chooseFor = async (name: string, item: string) => {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${name}` })
    );
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  });
};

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
const transferMock = transferOwnership as unknown as Mock<
  typeof transferOwnership
>;
const removeMemberMock = removeMember as unknown as Mock<typeof removeMember>;

describe("SettingsMembers", () => {
  it("defaults the invite role to the project's setting", async () => {
    viewerRole = "owner";
    await renderMembers([], { "project-sharing.inviteRole": "editor" });

    expect(
      screen.getByRole("combobox", { name: "Invite role" }).textContent
    ).toBe("editor");
  });

  it("lets an editor invite, and see the invites the server lists for them, when editors may", async () => {
    viewerRole = "editor";
    await renderMembers([], { "project-sharing.whoMayInvite": "editor" }, [
      invite,
    ]);

    expect(screen.getByRole("combobox", { name: "Invite role" })).toBeDefined();
    expect(screen.getByText("PENDING INVITES")).toBeDefined();
    expect(screen.getByText("cy@example.com")).toBeDefined();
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

  it("offers Leave, and no menu, on the caller's own row", async () => {
    viewerRole = "admin";
    await renderMembers([
      member(1, "u1", "Ada", "admin"),
      member(2, "u2", "Bo", "editor"),
    ]);

    expect(screen.getAllByRole("button", { name: "Leave" })).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Actions for Ada" })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Actions for Bo" })
    ).toBeDefined();
  });

  it("tells the only owner why they cannot leave, instead of offering it", async () => {
    viewerRole = "owner";
    await renderMembers([
      member(1, "u1", "Ada", "owner"),
      member(2, "u2", "Bo", "editor"),
    ]);
    expect(screen.queryByRole("button", { name: "Leave" })).toBeNull();
    expect(screen.getByText(/make someone else the owner first/)).toBeDefined();
    cleanup();

    await renderMembers([member(1, "u1", "Ada", "owner")]);
    expect(screen.queryByRole("button", { name: "Leave" })).toBeNull();
    expect(screen.getByText(/archive or delete it/)).toBeDefined();
  });

  it("hands ownership over from a worded menu, for the owner alone", async () => {
    viewerRole = "owner";
    transferMock.mockResolvedValue({} as never);
    const roster = [
      member(1, "u1", "Ada", "owner"),
      member(2, "u2", "Bo", "editor"),
    ];
    await renderMembers(roster);
    await chooseFor("Bo", "Make owner");
    expect(transferMock).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Transfer ownership" })
      );
    });
    expect(transferMock).toHaveBeenCalledWith(1, "u2");
    cleanup();

    viewerRole = "admin";
    await renderMembers([
      member(1, "u1", "Ada", "admin"),
      member(2, "u2", "Bo", "editor"),
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions for Bo" }));
    });
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent)
    ).toEqual(["Remove from project"]);
  });

  it("shows a member's address when the server sent it", async () => {
    viewerRole = "admin";
    const bo = member(2, "u2", "Bo", "editor");
    await renderMembers([
      { ...bo, user: { ...bo.user!, email: "bo@example.com" } },
    ]);
    expect(screen.getByText("bo@example.com")).toBeDefined();
  });

  it("says what each role can do where one is chosen", async () => {
    viewerRole = "owner";
    await renderMembers([]);
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Invite role" }));
    });
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "adminCan do all an editor can, and manage members",
      "editorCan add, change and delete music, and make share links",
      "viewerCan open, play and comment on everything",
    ]);
  });

  it("marks an invite that is over, and renews it on the link it already has", async () => {
    viewerRole = "admin";
    const past = new Date(Date.now() - DAY_MS).toISOString();
    createInviteMock.mockResolvedValue({
      ...invite,
      renewed: true,
    });
    await renderMembers([], {}, [
      { ...invite, expiresAt: past },
      {
        ...invite,
        id: 10,
        email: "di@example.com",
        token: "u",
        declinedAt: past,
      },
      { ...invite, id: 11, email: "ed@example.com", token: "v" },
    ]);

    expect(screen.getByText(/^Expired /)).toBeDefined();
    expect(screen.getByText("Declined")).toBeDefined();
    expect(screen.getAllByRole("button", { name: "Copy link" })).toHaveLength(
      1
    );
    const [renew] = screen.getAllByRole("button", {
      name: "Renew and copy link",
    });
    await act(async () => {
      fireEvent.click(renew!);
    });
    expect(createInviteMock).toHaveBeenCalledWith(1, {
      email: "cy@example.com",
      role: "viewer",
    });
    expect(copyWithDialogMock).toHaveBeenCalledWith(
      `${window.location.origin}/invite/t`,
      { success: "Invite link copied" }
    );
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

      await chooseFor("Bo", "Remove from project");
      expect(screen.getByText("Remove Bo?")).toBeDefined();
      expect(removeMemberMock).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      });
      expect(removeMemberMock).not.toHaveBeenCalled();

      await chooseFor("Bo", "Remove from project");
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
      });
      expect(removeMemberMock).toHaveBeenCalledWith(1, "u2");
    });

    it("removes at once when member removals are switched off", async () => {
      viewerRole = "owner";
      removeMemberMock.mockResolvedValue({} as never);
      await renderMembers(roster(), {}, [], false);

      await chooseFor("Bo", "Remove from project");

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
    expect(screen.queryByRole("button", { name: /^Actions for / })).toBeNull();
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
          expiresAt: "9999-12-31T00:00:00.000Z",
          declinedAt: null,
        } as unknown as ProjectInvite,
      ],
      false
    );

    expect(
      screen.queryByRole("button", { name: "Actions for Owner Person" })
    ).toBeNull();

    await chooseFor("Bo", "Remove from project");
    expect(removeMemberMock).toHaveBeenCalledWith(1, "u3");
    const menuOfBo = screen.getByRole("button", {
      name: "Actions for Bo",
    }) as HTMLButtonElement;
    expect(menuOfBo.disabled).toBe(false);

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
        renewed: false,
      } as Awaited<ReturnType<typeof createInvite>>);

      await renderMembers([], {}, [], true, false);

      fireEvent.change(screen.getByLabelText("Email address"), {
        target: { value: "maya@example.com" },
      });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Create invite link" })
        );
      });

      expect(writeClipboardTextMock).toHaveBeenCalledWith(
        `${window.location.origin}/invite/tok-auto`
      );
      const status = screen.getByRole("status");
      expect(status.textContent).toContain("maya@example.com");
      expect(status.textContent).toContain(
        "Invite link copied. Send it to them yourself."
      );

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
        renewed: false,
      } as Awaited<ReturnType<typeof createInvite>>);

      await renderMembers([], {}, [], true, false);

      fireEvent.change(screen.getByLabelText("Email address"), {
        target: { value: "blocked@example.com" },
      });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Create invite link" })
        );
      });

      const status = screen.getByRole("status");
      expect(status.textContent).toContain("blocked@example.com");
      expect(status.textContent).toContain(
        "Copy the invite link and send it to them yourself."
      );

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      });
      expect(copyWithDialogMock).toHaveBeenCalledWith(
        `${window.location.origin}/invite/tok-blocked`,
        { success: "Invite link copied" }
      );
    });

    it("says an address already had an invite, and that its link is the same", async () => {
      viewerRole = "owner";
      createInviteMock.mockResolvedValueOnce({ ...invite, renewed: true });
      await renderMembers([], {}, [], true, false);
      expect(screen.getByText("INVITE SOMEONE")).toBeDefined();
      expect(screen.getByText(/you'll send the link yourself/)).toBeDefined();

      fireEvent.change(screen.getByLabelText("Email address"), {
        target: { value: "cy@example.com" },
      });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Create invite link" })
        );
      });
      expect(screen.getByRole("status").textContent).toContain(
        "They already had an invite. The link is the same as before"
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
        renewed: false,
      } as Awaited<ReturnType<typeof createInvite>>);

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
