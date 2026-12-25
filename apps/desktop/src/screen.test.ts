import { describe, expect, test } from "bun:test";

import type {
  AdoptOffer,
  Adopting,
  AuthState,
  MergeConflictSnapshot,
  OpenSet,
  PendingRestore,
} from "./ipc";
import { isRestoring, screenOf } from "./screen";
import { base, signedIn } from "./test-support";

const offer = base.adoptOffer as AdoptOffer;
const open = base.open as OpenSet;
const merge = base.merge as MergeConflictSnapshot;
const adopting: Adopting = {
  folder: "/Users/me/Music/science Project",
  name: "science Project",
  setCount: 2,
  sets: [{ name: "science123", state: "saving" }],
};
const pendingRestore: PendingRestore = {
  commitId: 4412,
  message: "added strings",
  set: "science",
  branch: "restore-a1b2c3d",
  repoName: "science Project",
  cloneFolderName: "science Project",
  daw: null,
  projectId: 4,
  needsClone: false,
  problem: null,
};

describe("screen routing", () => {
  test("screenOf enforces precedence: sign-in > machine-name > restore > nav > merge > adopting > adopt > set > repos", () => {
    for (const state of [
      "signed-out",
      "signing-in",
      "revoked",
      "keychain-locked",
    ] as AuthState[]) {
      const snap = signedIn({
        auth: { state, host: null, pending: null },
        pendingRestore,
        merge,
        adoptOffer: offer,
      });
      for (const nav of ["home", "repos", "settings", "sign-out"] as const) {
        expect(screenOf(snap, nav).kind, `${state}/${nav}`).toBe("sign-in");
      }
    }

    expect(
      screenOf(
        signedIn({
          machine: { name: null, refused: "Studio Mac" },
          pendingRestore,
          merge,
          adoptOffer: offer,
        }),
        "sign-out"
      )
    ).toEqual({ kind: "sign-out" });

    expect(
      screenOf(
        signedIn({
          machine: { name: null, refused: "Studio Mac" },
          pendingRestore,
          merge,
          adoptOffer: offer,
        }),
        "settings"
      )
    ).toEqual({ kind: "machine-name", refused: "Studio Mac" });

    for (const nav of ["home", "repos", "settings"] as const) {
      expect(
        screenOf(
          signedIn({ pendingRestore, merge, adoptOffer: offer, open }),
          nav
        )
      ).toEqual({ kind: "restore", pending: pendingRestore });
    }

    // Settings and Repos remain reachable even when snapshot.merge is active.
    expect(
      screenOf(signedIn({ merge, adoptOffer: offer, open }), "settings").kind
    ).toBe("settings");
    expect(
      screenOf(signedIn({ merge, adoptOffer: offer, open }), "repos").kind
    ).toBe("repos");
    expect(
      screenOf(signedIn({ merge, adoptOffer: offer, open }), "home")
    ).toEqual({ kind: "merge", merge });

    expect(
      screenOf(signedIn({ adopting, adoptOffer: offer, open }), "settings").kind
    ).toBe("settings");
    expect(screenOf(signedIn({ open }), "repos").kind).toBe("repos");
    expect(
      screenOf(signedIn({ adopting, adoptOffer: offer, open }), "home").kind
    ).toBe("adopting");
    expect(screenOf(signedIn({ adoptOffer: offer, open }), "home")).toEqual({
      kind: "adopt",
      offer,
    });
    expect(screenOf(signedIn({ open }), "home")).toEqual({ kind: "set", open });
    expect(screenOf(signedIn({ open: null }), "home").kind).toBe("repos");
  });

  test("isRestoring is true only while fetching or writing", () => {
    expect(isRestoring({ state: "fetching", objects: 0 })).toBe(true);
    expect(isRestoring({ state: "writing", file: "a.als" })).toBe(true);
    expect(isRestoring({ state: "idle" })).toBe(false);
    expect(isRestoring({ state: "opened", file: "a.als", note: null })).toBe(
      false
    );
    expect(
      isRestoring({
        state: "failed",
        message: "no",
        suggestion: null,
        existing: null,
      })
    ).toBe(false);
  });
});
