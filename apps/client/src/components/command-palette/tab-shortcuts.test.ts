import { describe, expect, it } from "bun:test";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import { NEW_NOTE_HREF } from "@/lib/utils";
import type { TabContext } from "@/components/dock/tabs";
import { tabQuickJumps } from "./tab-shortcuts";

const projectCtx: TabContext = {
  projectId: 7,
  route: { kind: "track-all" },
  pathname: "/project/7/track/all",
};

describe("tabQuickJumps", () => {
  it("gates Collections and Tracks long-press jumps to editors while keeping Home and Notes for viewers", () => {
    const viewerJumps = tabQuickJumps(DEFAULT_SHELL.dockTabs, projectCtx);
    expect(viewerJumps.map((j) => j.id)).toEqual(["home", "notes"]);
    expect(viewerJumps[1]).toMatchObject({
      href: NEW_NOTE_HREF,
      commandId: "new-note",
    });

    const editorJumps = tabQuickJumps(DEFAULT_SHELL.dockTabs, {
      ...projectCtx,
      canEdit: true,
    });
    expect(editorJumps.map((j) => j.id)).toEqual([
      "home",
      "collections",
      "tracks",
      "notes",
    ]);
  });

  it("omits tabs absent from the dock policy and deduplicates repeated tab ids", () => {
    expect(tabQuickJumps(["tracks", "studio", "search"], projectCtx)).toEqual(
      []
    );
    expect(tabQuickJumps(["notes", "notes"], projectCtx)).toHaveLength(1);
  });
});
