import { describe, expect, it } from "bun:test";

import type { MemberRole } from "@workspace/api/api";
import { savedViewActions } from "./saved-view-actions";

const canFor =
  (role: MemberRole) =>
  (minRole: MemberRole): boolean => {
    const rank: Record<MemberRole, number> = {
      viewer: 0,
      editor: 1,
      admin: 2,
      owner: 3,
    };
    return rank[role] >= rank[minRole];
  };

const OWNED = { ownerId: "me" };
const OTHERS = { ownerId: "them" };

describe("savedViewActions", () => {
  it("enforces owner/editor/admin permissions across own and shared views", () => {
    expect(savedViewActions(OWNED, "me", canFor("editor"))).toEqual({
      share: true,
      delete: true,
    });
    expect(savedViewActions(OWNED, "me", canFor("viewer"))).toEqual({
      share: false,
      delete: false,
    });
    expect(savedViewActions(OTHERS, "me", canFor("admin"))).toEqual({
      share: false,
      delete: true,
    });
    expect(savedViewActions(OTHERS, "me", canFor("editor"))).toEqual({
      share: false,
      delete: false,
    });
  });

  it("fails closed when the caller id is empty or the role is null", () => {
    expect(savedViewActions(OWNED, "", canFor("admin"))).toEqual({
      share: false,
      delete: false,
    });
    expect(savedViewActions(OWNED, "me", null)).toEqual({
      share: false,
      delete: false,
    });
  });
});
