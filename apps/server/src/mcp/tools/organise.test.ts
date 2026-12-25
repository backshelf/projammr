import {
  beforeAll,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
} from "bun:test";
import { and, eq, inArray } from "drizzle-orm";
import pg from "pg";
import { app } from "../../app.js";
import { db } from "../../db/index.js";
import { getProjectActivity } from "../../db/queries/activity-feed.js";
import { levelByName } from "../../db/queries/priority-levels.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { relationTypeByName } from "../../db/queries/track-relation-types.js";
import { activity } from "../../db/schema/activity.js";
import { tracks } from "../../db/schema/tracks.js";
import { baseUrl, cookieHeaders, setupSuite } from "../../test/fixtures.js";
import {
  callTool,
  ensureMcpServerListening,
  listToolNames,
  listTools,
  mintMcpToken,
} from "../../test/mcp.js";

const suite = setupSuite("MCP organise tools");
const { owner, editor, viewer } = suite;

beforeAll(ensureMcpServerListening);

async function latestActivity(entityType: string, entityId: number) {
  const rows = await getProjectActivity(suite.projectId, {
    entityType: entityType as never,
    entityId,
  });
  return rows[0];
}

type ToolResult = { status: number; body: unknown };
type ToolResultBody = {
  result?: {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: { type: "text"; text: string }[];
  };
};

function resultOf(res: ToolResult): ToolResultBody["result"] {
  return (res.body as ToolResultBody).result;
}

/** The row a successful call's `structuredContent` carries. */
function rowFrom(res: ToolResult): Record<string, unknown> {
  const row = resultOf(res)?.structuredContent;
  if (!row) throw new Error(`no structuredContent in ${JSON.stringify(res)}`);
  return row;
}

/** The text of a failed call's `isError` result, for asserting on its message. */
function errorText(res: ToolResult): string {
  expect(resultOf(res)?.isError).toBe(true);
  return resultOf(res)?.content?.[0]?.text ?? "";
}

describe("create_track / create_collection", () => {
  it("creates tracks and collections with project defaults and logs activity", async () => {
    suite.requireProject();
    const token = await mintMcpToken(editor, ["read", "write"]);
    const status = await suite.mkStatus("MCP Default Status");

    const [track, collection] = await withProjectPolicyForTest(
      suite.projectId,
      {
        defaults: {
          artists: ["Default Artist"],
          explicit: true,
          collectionStatusId: status.id,
        },
      },
      async () => [
        rowFrom(
          await callTool(token, "create_track", {
            title: "Defaulted MCP Track",
            projectId: suite.projectId,
          })
        ),
        rowFrom(
          await callTool(token, "create_collection", {
            title: "Defaulted MCP Collection",
            projectId: suite.projectId,
          })
        ),
      ]
    );

    expect(track!.artists).toEqual(["Default Artist"]);
    expect(track!.explicit).toBe(true);
    expect(collection!.statusId).toBe(status.id);
    expect((await latestActivity("track", track!.id as number))?.action).toBe(
      "created"
    );
    expect(
      (await latestActivity("collection", collection!.id as number))?.action
    ).toBe("created");
  });

  it("has no create_session or create_project tool", async () => {
    suite.requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const names = await listToolNames(token);
    expect(names).not.toContain("create_session");
    expect(names).not.toContain("create_project");
  });
});

describe("update_* and delete_* entity tools", () => {
  it("patches tracks, collections, sessions (normalizing key), and projects, and deletes entities", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Old Title");
    const collectionId = await suite.mkCollection("Old Collection");
    const session = await suite.mkSession();
    const token = await mintMcpToken(editor, ["read", "write"]);

    expect(
      rowFrom(
        await callTool(token, "update_track", {
          id: trackId,
          title: "Updated Title",
        })
      ).title
    ).toBe("Updated Title");
    expect((await latestActivity("track", trackId))?.action).toBe("updated");

    expect(
      rowFrom(
        await callTool(token, "update_collection", {
          id: collectionId,
          title: "Updated Collection",
        })
      ).title
    ).toBe("Updated Collection");

    expect(
      rowFrom(
        await callTool(token, "update_session", {
          id: session.id,
          name: "Renamed session",
          rootNote: "A♯",
          scale: "major",
        })
      )
    ).toMatchObject({
      name: "Renamed session",
      rootNote: "A#",
      scale: "Major",
    });
    expect(
      errorText(
        await callTool(token, "update_session", {
          id: session.id,
          rootNote: "X",
        })
      )
    ).toContain("Not a note");

    expect(
      rowFrom(
        await callTool(token, "update_project", {
          id: suite.projectId,
          name: "Renamed project",
        })
      ).name
    ).toBe("Renamed project");

    expect(
      resultOf(await callTool(token, "delete_track", { id: trackId }))?.isError
    ).toBeUndefined();
    expect((await latestActivity("track", trackId))?.action).toBe("deleted");
    expect(
      resultOf(await callTool(token, "delete_collection", { id: collectionId }))
        ?.isError
    ).toBeUndefined();
    expect(
      resultOf(await callTool(token, "delete_session", { id: session.id }))
        ?.isError
    ).toBeUndefined();
  });

  it("enforces 404 isolation for missing or unreachable rows and role gates on writes/project delete", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Viewer target");
    const other = await suite.throwawayProject();
    const foreignTrackId = await foreignTrack(other);
    const editorToken = await mintMcpToken(editor, ["read", "write"]);
    const viewerToken = await mintMcpToken(viewer, ["read", "write"]);

    expect(
      errorText(
        await callTool(editorToken, "update_track", {
          id: 999_999_999,
          title: "Missing",
        })
      )
    ).toContain("404");
    expect(
      errorText(
        await callTool(editorToken, "update_track", {
          id: foreignTrackId,
          title: "Foreign",
        })
      )
    ).toContain("404");
    expect(
      errorText(
        await callTool(viewerToken, "update_track", {
          id: trackId,
          title: "Nope",
        })
      )
    ).toContain("403");
    expect(
      errorText(
        await callTool(editorToken, "delete_project", { id: suite.projectId })
      )
    ).toContain("403");
  });
});

describe("bulk_update", () => {
  it("patches many tracks at once", async () => {
    suite.requireProject();
    const a = await suite.mkTrack("Bulk A");
    const b = await suite.mkTrack("Bulk B");
    const token = await mintMcpToken(editor, ["read", "write"]);
    const res = await callTool(token, "bulk_update", {
      kind: "track",
      projectId: suite.projectId,
      selection: { ids: [a, b] },
      patch: { priority: "High" },
    });
    expect(rowFrom(res).updated).toBe(2);
    expect(await priorityNameOf(a)).toBe("High");
    expect(await priorityNameOf(b)).toBe("High");
  });
});

/** The name of the level a track holds, read back through its detail route. */
async function priorityNameOf(trackId: number): Promise<string> {
  const res = await suite.request("owner", `/tracks/${trackId}`);
  return ((await res.json()) as { priority: { name: string } }).priority.name;
}

describe("priority levels by name", () => {
  it("resolves priority levels by name on create/update and rejects unknown names", async () => {
    suite.requireProject();
    const token = await mintMcpToken(editor, ["read", "write"]);

    const named = rowFrom(
      await callTool(token, "create_track", {
        title: "Named Priority",
        artists: [],
        projectId: suite.projectId,
        priority: "Urgent",
      })
    );
    expect(await priorityNameOf(named.id as number)).toBe("Urgent");

    const unnamed = rowFrom(
      await callTool(token, "create_track", {
        title: "Default Priority",
        artists: [],
        projectId: suite.projectId,
      })
    );
    expect(await priorityNameOf(unnamed.id as number)).toBe("None");

    const collectionId = await suite.mkCollection("Priority By Name");
    await callTool(token, "update_collection", {
      id: collectionId,
      priority: "Medium",
    });
    const detail = (await (
      await suite.request("owner", `/collections/${collectionId}`)
    ).json()) as { priority: { name: string } };
    expect(detail.priority.name).toBe("Medium");

    const bad = await callTool(token, "update_track", {
      id: unnamed.id,
      priority: "Someday",
    });
    expect(errorText(bad)).toContain('No priority level named "Someday"');
    expect(await priorityNameOf(unnamed.id as number)).toBe("None");
  });
});

describe("labels", () => {
  it("sets labels by name, lists, and deletes them", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Labelled");
    const token = await mintMcpToken(editor, ["read", "write"]);
    const res = await callTool(token, "set_labels", {
      kind: "track",
      id: trackId,
      names: ["Mix ready"],
    });
    const labels = rowFrom(res) as unknown as { id: number; name: string }[];
    expect(labels.map((l) => l.name)).toContain("Mix ready");
    expect((await latestActivity("track", trackId))?.action).toBe("updated");

    const viewerToken = await mintMcpToken(viewer, ["read"]);
    expect(
      resultOf(
        await callTool(viewerToken, "list_labels", {
          projectId: suite.projectId,
        })
      )?.isError
    ).toBeUndefined();

    expect(
      resultOf(
        await callTool(token, "delete_label", {
          projectId: suite.projectId,
          labelId: labels[0]!.id,
        })
      )?.isError
    ).toBeUndefined();
  });
});

describe("custom fields", () => {
  let fieldCounter = 0;

  async function mkField(body: Record<string, unknown>) {
    const res = await app.request(
      `${baseUrl}/projects/${suite.projectId}/fields`,
      {
        method: "POST",
        headers: cookieHeaders(owner.cookie),
        body: JSON.stringify({
          ...body,
          name: `${body.name} ${fieldCounter++}`,
        }),
      }
    );
    expect(res.status).toBe(201);
    return (await res.json()) as {
      id: number;
      name: string;
      options: { id: string; label: string }[];
    };
  }

  it("set_field sets/clears by name, validates type/existence, and refuses viewers", async () => {
    suite.requireProject();
    const mood = await mkField({
      kind: "track",
      name: "Mood",
      type: "select",
      options: [{ label: "Loud" }, { label: "Soft" }],
    });
    const tempo = await mkField({
      kind: "collection",
      name: "Tempo",
      type: "number",
    });
    const soft = mood.options[1]!;
    const trackId = await suite.mkTrack("Field target");
    const collectionId = await suite.mkCollection("Field collection");
    const editorToken = await mintMcpToken(editor, ["read", "write"]);
    const viewerToken = await mintMcpToken(viewer, ["read", "write"]);

    const res = await callTool(editorToken, "set_field", {
      kind: "track",
      id: trackId,
      field: mood.name,
      value: "Soft",
    });
    expect(rowFrom(res).fields).toEqual({ [`cf_${mood.id}`]: soft.id });
    expect((await latestActivity("track", trackId))?.changes).toEqual({
      [`cf_${mood.id}`]: { from: null, to: soft.id },
    });

    const cleared = await callTool(editorToken, "set_field", {
      kind: "track",
      id: trackId,
      field: mood.name,
      value: null,
    });
    expect(rowFrom(cleared).fields).toEqual({});

    const wrong = errorText(
      await callTool(editorToken, "set_field", {
        kind: "collection",
        id: collectionId,
        field: tempo.name,
        value: "fast",
      })
    );
    expect(wrong).toContain("400");
    expect(wrong).toContain(tempo.name);

    const unknown = errorText(
      await callTool(editorToken, "set_field", {
        kind: "collection",
        id: collectionId,
        field: "No Such Field",
        value: 1,
      })
    );
    expect(unknown).toContain("404");

    expect(
      errorText(
        await callTool(viewerToken, "set_field", {
          kind: "track",
          id: trackId,
          field: mood.name,
          value: "Loud",
        })
      )
    ).toContain("403");
  });

  it("update_track and bulk_update write a fields bag", async () => {
    suite.requireProject();
    const note = await mkField({ kind: "track", name: "Note", type: "text" });
    const key = `cf_${note.id}`;
    const one = await suite.mkTrack("Bag one");
    const two = await suite.mkTrack("Bag two");
    const token = await mintMcpToken(editor, ["read", "write"]);

    const updated = await callTool(token, "update_track", {
      id: one,
      fields: { [key]: "first" },
    });
    expect(rowFrom(updated).fields).toEqual({ [key]: "first" });

    const bulk = await callTool(token, "bulk_update", {
      kind: "track",
      projectId: suite.projectId,
      selection: { ids: [one, two] },
      patch: { fields: { [key]: "both" } },
    });
    expect(resultOf(bulk)?.structuredContent).toEqual({ updated: 2 });
    const activity = await latestActivity("track", two);
    expect(activity?.changes).toEqual({ [key]: { from: null, to: "both" } });
  });
});

describe("statuses", () => {
  it("sets status by name, 404s unknown names, and manages project statuses", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Status target");
    const status = await suite.mkStatus("Mixing", 40);
    const token = await mintMcpToken(editor, ["read", "write"]);

    const res = await callTool(token, "set_status", {
      kind: "track",
      id: trackId,
      statusName: status.name,
    });
    expect(rowFrom(res).statusId).toBe(status.id);
    expect((await latestActivity("track", trackId))?.action).toBe("updated");

    const missing = errorText(
      await callTool(token, "set_status", {
        kind: "track",
        id: trackId,
        statusName: "Nonexistent Status Name",
      })
    );
    expect(missing).toContain("404");

    const created = rowFrom(
      await callTool(token, "create_status", {
        name: "Editing",
        percentage: 10,
        projectId: suite.projectId,
      })
    );
    expect(
      rowFrom(
        await callTool(token, "update_status", {
          id: created.id,
          percentage: 20,
        })
      ).percentage
    ).toBe(20);
    expect(
      resultOf(
        await callTool(token, "delete_status", { id: created.id as number })
      )?.isError
    ).toBeUndefined();
  });
});

describe("archive_track / unarchive_track", () => {
  async function archiveActions(trackId: number) {
    const rows = await getProjectActivity(suite.projectId, {
      entityType: "track",
      entityId: trackId,
    });
    return rows
      .map((r) => r.action)
      .filter((a) => a === "archived" || a === "unarchived");
  }

  it("archives idempotently, unarchives with activity, and refuses viewers", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("To archive");
    const editorToken = await mintMcpToken(editor, ["read", "write"]);
    const viewerToken = await mintMcpToken(viewer, ["read", "write"]);

    expect(
      errorText(await callTool(viewerToken, "archive_track", { id: trackId }))
    ).toContain("403");
    expect(await archiveActions(trackId)).toEqual([]);

    expect(
      rowFrom(await callTool(editorToken, "archive_track", { id: trackId }))
        .archivedAt
    ).toBeTruthy();
    expect(
      rowFrom(await callTool(editorToken, "archive_track", { id: trackId }))
        .archivedAt
    ).toBeTruthy();
    expect(await archiveActions(trackId)).toEqual(["archived"]);

    expect(
      rowFrom(await callTool(editorToken, "unarchive_track", { id: trackId }))
        .archivedAt
    ).toBeNull();
    expect(await archiveActions(trackId)).toEqual(["unarchived", "archived"]);
  });
});

describe("organising tools in tools/list", () => {
  const organiseToolNames = [
    "batch_update_tracks",
    "create_label",
    "update_label",
    "archive_track",
    "unarchive_track",
    "archive_collection",
    "unarchive_collection",
    "add_tracks_to_collection",
    "remove_track_from_collection",
    "set_track_number",
    "set_collection_order",
    "link_sessions",
    "add_track_relation",
    "remove_track_relation",
    "move_to_project",
  ];

  it("exposes organising tools to write tokens and omits them for read-only tokens", async () => {
    suite.requireProject();
    const writeNames = await listToolNames(
      await mintMcpToken(editor, ["read", "write"])
    );
    const readNames = await listToolNames(await mintMcpToken(editor, ["read"]));
    for (const name of organiseToolNames) {
      expect(writeNames).toContain(name);
      expect(readNames).not.toContain(name);
    }
  });
});

/** A track in another project, created by that project's owner. */
async function foreignTrack(other: { id: number; owner: { cookie: string } }) {
  const res = await app.request(`${baseUrl}/tracks`, {
    method: "POST",
    headers: cookieHeaders(other.owner.cookie),
    body: JSON.stringify({
      title: "Foreign",
      artists: ["A"],
      projectId: other.id,
    }),
  });
  return ((await res.json()) as { id: number }).id;
}

type CollectionTrack = { id: number; trackNumber: number | null };

describe("collection membership and order", () => {
  it("adds idempotently, swaps numbers, removes tracks, and rejects foreign tracks", async () => {
    suite.requireProject();
    const collectionId = await suite.mkCollection("Membership");
    const a = await suite.mkTrack("Member A");
    const b = await suite.mkTrack("Member B");
    const other = await suite.throwawayProject();
    const foreignId = await foreignTrack(other);
    const token = await mintMcpToken(editor, ["read", "write"]);

    expect(
      rowFrom(
        await callTool(token, "add_tracks_to_collection", {
          collectionId,
          trackIds: [a, b],
        })
      ).added
    ).toBe(2);
    expect(
      rowFrom(
        await callTool(token, "add_tracks_to_collection", {
          collectionId,
          trackIds: [a, b],
        })
      ).added
    ).toBe(0);
    expect(
      errorText(
        await callTool(token, "add_tracks_to_collection", {
          collectionId,
          trackIds: [foreignId],
        })
      )
    ).toContain("404");

    await callTool(token, "set_track_number", {
      collectionId,
      trackId: a,
      trackNumber: 1,
    });
    await callTool(token, "set_track_number", {
      collectionId,
      trackId: b,
      trackNumber: 2,
    });
    const swapped = await callTool(token, "set_track_number", {
      collectionId,
      trackId: b,
      trackNumber: 1,
    });
    const numbers = new Map(
      (rowFrom(swapped).tracks as CollectionTrack[]).map((t) => [
        t.id,
        t.trackNumber,
      ])
    );
    expect(numbers.get(b)).toBe(1);
    expect(numbers.get(a)).toBe(2);

    expect(
      rowFrom(
        await callTool(token, "remove_track_from_collection", {
          collectionId,
          trackId: a,
        })
      ).trackId
    ).toBe(a);
    const remaining = rowFrom(
      await callTool(token, "list_collection_tracks", { collectionId })
    ).tracks as CollectionTrack[];
    expect(remaining.map((t) => t.id)).toEqual([b]);
  });
});

type SessionRow = { id: number; trackId: number | null; main: boolean };

describe("link_sessions", () => {
  it("promotes a session to main, handles empty moves, and 404s foreign tracks", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Linked");
    const previous = await suite.mkSession({ trackId, main: true });
    const next = await suite.mkSession({ name: "Next" });
    const other = await suite.throwawayProject();
    const foreignId = await foreignTrack(other);
    const token = await mintMcpToken(editor, ["read", "write"]);

    expect(
      rowFrom(await callTool(token, "link_sessions", { moves: [] })).moved
    ).toBe(0);

    const res = await callTool(token, "link_sessions", {
      moves: [{ sessionId: next.id, trackId, main: true }],
    });
    expect(rowFrom(res).moved).toBe(1);

    const listed = await callTool(token, "list_track_sessions", { trackId });
    const byId = new Map(
      (rowFrom(listed).sessions as SessionRow[]).map((s) => [s.id, s])
    );
    expect(byId.get(next.id)?.main).toBe(true);
    expect(byId.get(previous.id)?.main).toBe(false);

    expect(
      errorText(
        await callTool(token, "link_sessions", {
          moves: [{ sessionId: next.id, trackId: foreignId, main: false }],
        })
      )
    ).toContain("404");
  });

  it("rejects the eleventh call in a burst with 429", async () => {
    suite.requireProject();
    // A throwaway project's editor draws on a bucket no other test touches.
    const other = await suite.throwawayProject("Link burst");
    const session = await suite.mkSession(
      { name: "Burst", projectId: other.id },
      other.owner.cookie
    );
    const token = await mintMcpToken(other.editor, ["read", "write"]);
    const move = { sessionId: session.id, trackId: null, main: false };

    // Held still so the bucket cannot refill between calls on a slow runner.
    setSystemTime(new Date());
    const results: ToolResult[] = [];
    try {
      for (let i = 0; i < 11; i += 1) {
        results.push(await callTool(token, "link_sessions", { moves: [move] }));
      }
    } finally {
      setSystemTime();
    }
    expect(resultOf(results[9]!)?.isError).toBeUndefined();
    expect(errorText(results[10]!)).toContain("429");
  });
});

type RelationRow = {
  id: number;
  fromTrackId: number;
  toTrackId: number;
  relationType: { id: number; name: string };
};

describe("track relations", () => {
  it("adds/removes relations by type name and rejects foreign tracks or unknown types with 404", async () => {
    suite.requireProject();
    const source = await suite.mkTrack("Original");
    const remix = await suite.mkTrack("Remix");
    const other = await suite.throwawayProject();
    const foreignId = await foreignTrack(other);
    const token = await mintMcpToken(editor, ["read", "write"]);

    const added = await callTool(token, "add_track_relation", {
      fromTrackId: remix,
      toTrackId: source,
      relation: "remix",
    });
    const relation = rowFrom(added) as unknown as RelationRow;
    expect(relation.relationType).toEqual({
      id: (await relationTypeByName(suite.projectId, "remix"))!.id,
      name: "remix",
    });

    expect(
      errorText(
        await callTool(token, "add_track_relation", {
          fromTrackId: remix,
          toTrackId: foreignId,
          relation: "remix",
        })
      )
    ).toContain("404");
    expect(
      errorText(
        await callTool(token, "add_track_relation", {
          fromTrackId: remix,
          toTrackId: source,
          relation: "bootleg of",
        })
      )
    ).toContain("404");

    const removed = await callTool(token, "remove_track_relation", {
      trackId: source,
      relationId: relation.id,
    });
    expect(rowFrom(removed).id).toBe(relation.id);
    expect(
      (await latestActivity("track", remix))?.changes?.relations?.to
    ).toEqual([]);
  });

  it("bulk-updates only the tracks a relation filter names by type", async () => {
    suite.requireProject();
    const source = await suite.mkTrack("Bulk relation source");
    const cover = await suite.mkTrack("Bulk relation cover");
    const bystander = await suite.mkTrack("Bulk relation bystander");
    const token = await mintMcpToken(editor, ["read", "write"]);
    await callTool(token, "add_track_relation", {
      fromTrackId: cover,
      toTrackId: source,
      relation: "cover",
    });

    const res = await callTool(token, "bulk_update", {
      kind: "track",
      projectId: suite.projectId,
      selection: { all: true, relation: "cover" },
      patch: { explicit: true },
    });
    expect(rowFrom(res).updated).toBe(2);
    expect(await explicitOf(cover)).toBe(true);
    expect(await explicitOf(source)).toBe(true);
    expect(await explicitOf(bystander)).toBe(false);
  });
});

/** Whether a track is marked explicit, read back through its detail route. */
async function explicitOf(trackId: number): Promise<boolean> {
  const res = await suite.request("owner", `/tracks/${trackId}`);
  return ((await res.json()) as { explicit: boolean }).explicit;
}

describe("move_to_project", () => {
  it("moves a track with activity on both sides and refuses a viewer in the target", async () => {
    suite.requireProject();
    const other = await suite.throwawayProject("Move target");
    await suite.seedMember(other.editor, "editor");
    const trackId = await suite.mkTrack("Travelling");
    const token = await mintMcpToken(other.editor, ["read", "write"]);

    const res = await callTool(token, "move_to_project", {
      kind: "track",
      id: trackId,
      projectId: other.id,
    });
    expect(rowFrom(res).projectId).toBe(other.id);

    const moved = { projectId: { from: suite.projectId, to: other.id } };
    expect((await latestActivity("track", trackId))?.changes).toEqual(moved);
    const [target] = await getProjectActivity(other.id, {
      entityType: "track",
      entityId: trackId,
    });
    expect(target?.changes).toEqual(moved);

    const viewerTarget = await suite.throwawayProject("Viewer target");
    await suite.seedMember(viewerTarget.editor, "viewer");
    const foreignId = await foreignTrack(viewerTarget);
    const viewerToken = await mintMcpToken(viewerTarget.editor, [
      "read",
      "write",
    ]);
    expect(
      errorText(
        await callTool(viewerToken, "move_to_project", {
          kind: "track",
          id: foreignId,
          projectId: suite.projectId,
        })
      )
    ).toContain("403");
  });

  it("rejects the eleventh move in a burst with 429", async () => {
    suite.requireProject();
    // Every move is refused by the target check after spending its token, so
    // the burst is cheap and the bucket belongs to this test's actor alone.
    const other = await suite.throwawayProject("Move burst");
    await suite.seedMember(other.editor, "viewer");
    const foreignId = await foreignTrack(other);
    const token = await mintMcpToken(other.editor, ["read", "write"]);
    const args = { kind: "track", id: foreignId, projectId: suite.projectId };

    setSystemTime(new Date());
    const results: ToolResult[] = [];
    try {
      for (let i = 0; i < 11; i += 1) {
        results.push(await callTool(token, "move_to_project", args));
      }
    } finally {
      setSystemTime();
    }
    expect(errorText(results[9]!)).toContain("403");
    expect(errorText(results[10]!)).toContain("429");
  });
});

/** Reads a track or collection's label names through its HTTP detail route. */
async function labelNamesOf(
  kind: "track" | "collection",
  id: number
): Promise<string[]> {
  const path = kind === "track" ? `/tracks/${id}` : `/collections/${id}`;
  const res = await suite.request("owner", path);
  const body = (await res.json()) as { labels: { name: string }[] };
  return body.labels.map((l) => l.name).sort();
}

/** Whether a tool call failed via JSON-RPC error or MCP `isError`. */
function expectToolRejected(res: ToolResult): string {
  const body = res.body as ToolResultBody & {
    error?: { code: number; message: string };
  };
  if (body.error) return body.error.message;
  expect(body.result?.isError).toBe(true);
  return body.result?.content?.[0]?.text ?? "";
}

describe("image rejection on entity writes", () => {
  it("omits image from write schemas and rejects image arguments on create, update, and bulk_update", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("No direct image");
    const collectionId = await suite.mkCollection("No direct image col");
    const token = await mintMcpToken(owner, ["read", "write"]);
    const byName = new Map((await listTools(token)).map((t) => [t.name, t]));

    for (const name of [
      "create_track",
      "create_collection",
      "update_track",
      "update_collection",
      "update_project",
    ]) {
      const props = (byName.get(name)!.inputSchema.properties ?? {}) as Record<
        string,
        unknown
      >;
      expect("image" in props).toBe(false);
    }

    for (const [tool, args] of [
      ["update_track", { id: trackId, image: "https://example.com/a.png" }],
      [
        "update_collection",
        { id: collectionId, image: "https://example.com/b.png" },
      ],
      [
        "update_project",
        { id: suite.projectId, image: "https://example.com/c.png" },
      ],
      [
        "create_track",
        {
          title: "With Image",
          projectId: suite.projectId,
          image: "https://example.com/d.png",
        },
      ],
      [
        "bulk_update",
        {
          kind: "track",
          projectId: suite.projectId,
          selection: { ids: [trackId] },
          patch: { image: "https://example.com/e.png" },
        },
      ],
    ] as const) {
      expect(
        expectToolRejected(await callTool(token, tool, { ...args })).length
      ).toBeGreaterThan(0);
    }
  });
});

describe("set_collection_order", () => {
  it("sequences 1..N atomically and rejects duplicate or foreign trackIds", async () => {
    suite.requireProject();
    const collectionId = await suite.mkCollection("Atomic Order");
    const a = await suite.mkTrack("Seq A");
    const b = await suite.mkTrack("Seq B");
    const c = await suite.mkTrack("Seq C");
    const d = await suite.mkTrack("Seq D");
    const other = await suite.throwawayProject();
    const foreignId = await foreignTrack(other);
    const token = await mintMcpToken(owner, ["read", "write"]);

    await callTool(token, "set_collection_order", {
      collectionId,
      trackIds: [a, b, c],
    });
    const second = await callTool(token, "set_collection_order", {
      collectionId,
      trackIds: [c, d, a],
    });
    expect(rowFrom(second)).toEqual({
      collectionId,
      count: 4,
      tracks: [
        { trackId: c, title: "Seq C", trackNumber: 1 },
        { trackId: d, title: "Seq D", trackNumber: 2 },
        { trackId: a, title: "Seq A", trackNumber: 3 },
        { trackId: b, title: "Seq B", trackNumber: null },
      ],
    });

    expect(
      errorText(
        await callTool(token, "set_collection_order", {
          collectionId,
          trackIds: [a, a],
        })
      )
    ).toContain("400");
    expect(
      errorText(
        await callTool(token, "set_collection_order", {
          collectionId,
          trackIds: [a, foreignId],
        })
      )
    ).toContain("404");

    expect(
      expectToolRejected(
        await callTool(token, "set_collection_order", {
          collectionId,
          trackIds: [a],
          unexpected: true,
        })
      ).length
    ).toBeGreaterThan(0);
  });
});

describe("inline labels on create, update and bulk_update", () => {
  it("supports inline labels, addLabels, removeLabels and rejects conflicting flags", async () => {
    suite.requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);

    const track = rowFrom(
      await callTool(token, "create_track", {
        title: "Inline Label Track",
        projectId: suite.projectId,
        labels: ["Inline Alpha", "Inline Beta"],
      })
    );
    const trackId = track.id as number;
    expect(await labelNamesOf("track", trackId)).toEqual([
      "Inline Alpha",
      "Inline Beta",
    ]);

    await callTool(token, "update_track", {
      id: trackId,
      addLabels: ["Mastered"],
      removeLabels: ["Inline Alpha"],
    });
    expect(await labelNamesOf("track", trackId)).toEqual([
      "Inline Beta",
      "Mastered",
    ]);

    expect(
      errorText(
        await callTool(token, "update_track", {
          id: trackId,
          labels: ["Final"],
          addLabels: ["Extra"],
        })
      )
    ).toContain("400");

    const second = await suite.mkTrack("Bulk Label B");
    const adjusted = await callTool(token, "bulk_update", {
      kind: "track",
      projectId: suite.projectId,
      selection: { ids: [trackId, second] },
      addLabels: ["Bulk Tag"],
      removeLabels: ["Mastered"],
    });
    expect(rowFrom(adjusted).updated).toBe(2);
    expect(await labelNamesOf("track", trackId)).toEqual([
      "Bulk Tag",
      "Inline Beta",
    ]);
    expect(await labelNamesOf("track", second)).toEqual(["Bulk Tag"]);
  });

  it("replaces labels in bulk with constant activity and entity_labels queries for 50 tracks", async () => {
    suite.requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const priority = await levelByName(suite.projectId, "Medium");

    // Pre-create labels so the measured call only exercises replacement writes.
    await callTool(token, "create_label", {
      projectId: suite.projectId,
      name: "BulkRep A",
    });
    await callTool(token, "create_label", {
      projectId: suite.projectId,
      name: "BulkRep B",
    });

    const seeded = await db
      .insert(tracks)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          projectId: suite.projectId,
          priorityId: priority!.id,
          title: `MCP Bulk Replace 50 #${i}`,
          artists: [],
        }))
      )
      .returning({ id: tracks.id });
    const trackIds = seeded.map((t) => t.id);

    const sqlTextOf = ([first]: unknown[]): string =>
      typeof first === "string"
        ? first
        : String((first as { text?: unknown } | undefined)?.text ?? "");

    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      const res = await callTool(token, "bulk_update", {
        kind: "track",
        projectId: suite.projectId,
        selection: { ids: trackIds },
        labels: ["BulkRep A", "BulkRep B"],
      });
      expect(rowFrom(res).updated).toBe(50);

      const sqls = querySpy.mock.calls.map(sqlTextOf);
      const activityInserts = sqls.filter((s) =>
        /insert\s+into\s+"activity"/i.test(s)
      ).length;
      const entityLabelQueries = sqls.filter((s) =>
        /"entity_labels"/i.test(s)
      ).length;
      expect(activityInserts).toBe(1);
      expect(entityLabelQueries).toBeLessThanOrEqual(4);
    } finally {
      querySpy.mockRestore();
    }

    const rows = await db
      .select()
      .from(activity)
      .where(
        and(
          eq(activity.projectId, suite.projectId),
          eq(activity.entityType, "track"),
          inArray(activity.entityId, trackIds)
        )
      );
    expect(rows).toHaveLength(50);
    for (const row of rows) {
      expect(row.changes).toEqual({
        labels: { from: [], to: ["BulkRep A", "BulkRep B"] },
      });
    }

    // Re-applying the exact same label set is a no-op with zero activity inserts.
    const noopSpy = spyOn(pg.Client.prototype, "query");
    try {
      const noop = await callTool(token, "bulk_update", {
        kind: "track",
        projectId: suite.projectId,
        selection: { ids: trackIds },
        labels: ["BulkRep A", "BulkRep B"],
      });
      expect(rowFrom(noop).updated).toBe(0);
      const noopInserts = noopSpy.mock.calls
        .map(sqlTextOf)
        .filter((s) => /insert\s+into\s+"activity"/i.test(s)).length;
      expect(noopInserts).toBe(0);
    } finally {
      noopSpy.mockRestore();
    }
  });
});

describe("batch_update_tracks", () => {
  it("applies heterogeneous patches, labels, notes and lyrics in one call", async () => {
    suite.requireProject();
    const a = await suite.mkTrack("Batch A");
    const b = await suite.mkTrack("Batch B");
    const token = await mintMcpToken(owner, ["read", "write"]);

    const res = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [
        {
          id: a,
          title: "Batch A Updated",
          priority: "Urgent",
          labels: ["Batch One"],
          notes: "Kick needs more punch",
          lyrics: "[Verse 1]\nNeon skyline fading",
        },
        {
          id: b,
          explicit: true,
          addLabels: ["Batch Two"],
          notes: "Check outro fade",
        },
      ],
    });
    expect(rowFrom(res)).toEqual({ updated: 2, trackIds: [a, b] });

    const detailA = await suite.request("owner", `/tracks/${a}`);
    const bodyA = (await detailA.json()) as {
      title: string;
      priority: { name: string };
      labels: { name: string }[];
    };
    expect(bodyA.title).toBe("Batch A Updated");
    expect(bodyA.priority.name).toBe("Urgent");
    expect(bodyA.labels.map((l) => l.name)).toEqual(["Batch One"]);

    const notesA = rowFrom(
      await callTool(token, "read_notes", { kind: "track", id: a })
    );
    expect(notesA.markdown).toContain("Kick needs more punch");
    const lyricsA = rowFrom(
      await callTool(token, "read_lyrics", { trackId: a })
    );
    expect(lyricsA.markdown).toContain("Neon skyline fading");

    expect(await explicitOf(b)).toBe(true);
    expect(await labelNamesOf("track", b)).toEqual(["Batch Two"]);
    const notesB = rowFrom(
      await callTool(token, "read_notes", { kind: "track", id: b })
    );
    expect(notesB.markdown).toContain("Check outro fade");
  });

  it("rejects duplicate ids, cross-project tracks, image fields and conflicting label flags", async () => {
    suite.requireProject();
    const a = await suite.mkTrack("Batch Guard A");
    const other = await suite.throwawayProject();
    const foreignId = await foreignTrack(other);
    const token = await mintMcpToken(owner, ["read", "write"]);

    const dup = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [
        { id: a, title: "One" },
        { id: a, title: "Two" },
      ],
    });
    expect(errorText(dup)).toContain("400");

    const foreign = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [
        { id: a, title: "Should not apply" },
        { id: foreignId, title: "Foreign" },
      ],
    });
    expect(errorText(foreign)).toContain("404");

    const withImage = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [{ id: a, image: "https://example.com/nope.png" }],
    });
    expect(expectToolRejected(withImage).length).toBeGreaterThan(0);

    const unknownTopLevel = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [{ id: a, title: "Ignored" }],
      unexpected: true,
    });
    expect(expectToolRejected(unknownTopLevel).length).toBeGreaterThan(0);

    const conflictLabels = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [{ id: a, labels: ["X"], addLabels: ["Y"] }],
    });
    expect(errorText(conflictLabels)).toContain("400");
  });

  it("rolls back all earlier track updates atomically when a later item fails mid-batch", async () => {
    suite.requireProject();
    const first = await suite.mkTrack("Atomic First");
    const second = await suite.mkTrack("Atomic Second");
    const token = await mintMcpToken(owner, ["read", "write"]);
    const beforeTrack = (await (
      await suite.request("owner", `/tracks/${first}`)
    ).json()) as { title: string; notes: unknown[] };

    const res = await callTool(token, "batch_update_tracks", {
      projectId: suite.projectId,
      updates: [
        {
          id: first,
          title: "Should Roll Back",
          labels: ["Rolled Back Label"],
          notes: "Should not persist",
        },
        {
          id: second,
          // Postgres UTF-8 text columns reject NUL bytes (22021) inside the
          // transaction after the first track's mutations have run.
          title: "Bad\u0000Title",
        },
      ],
    });

    expect(errorText(res)).toBeTruthy();

    const afterTrack = (await (
      await suite.request("owner", `/tracks/${first}`)
    ).json()) as {
      title: string;
      notes: unknown[];
      labels: { name: string }[];
    };
    expect(afterTrack.title).toBe(beforeTrack.title);
    expect(afterTrack.notes).toEqual(beforeTrack.notes);
    expect(afterTrack.labels.map((l) => l.name)).toEqual([]);

    const projectLabels = (await (
      await suite.request("owner", `/projects/${suite.projectId}/labels`)
    ).json()) as { name: string }[];
    expect(projectLabels.some((l) => l.name === "Rolled Back Label")).toBe(
      false
    );
  });

  it("flushes activity in one insert and avoids per-track label queries for 50 tracks", async () => {
    suite.requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const priority = await levelByName(suite.projectId, "Medium");

    for (const name of ["Batch50 RepA", "Batch50 RepB", "Batch50 Add"]) {
      await callTool(token, "create_label", {
        projectId: suite.projectId,
        name,
      });
    }

    const seeded = await db
      .insert(tracks)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          projectId: suite.projectId,
          priorityId: priority!.id,
          title: `Batch 50 #${i}`,
          artists: [],
        }))
      )
      .returning({ id: tracks.id });
    const trackIds = seeded.map((t) => t.id);

    const sqlTextOf = ([first]: unknown[]): string =>
      typeof first === "string"
        ? first
        : String((first as { text?: unknown } | undefined)?.text ?? "");

    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      const res = await callTool(token, "batch_update_tracks", {
        projectId: suite.projectId,
        updates: trackIds.map((id, i) => ({
          id,
          title: `Batch 50 Updated #${i}`,
          ...(i % 2 === 0
            ? { labels: [i % 4 === 0 ? "Batch50 RepA" : "Batch50 RepB"] }
            : { addLabels: ["Batch50 Add"] }),
        })),
      });
      expect(rowFrom(res)).toEqual({ updated: 50, trackIds });

      const sqls = querySpy.mock.calls.map(sqlTextOf);
      const activityInserts = sqls.filter((s) =>
        /insert\s+into\s+"activity"/i.test(s)
      ).length;
      const entityLabelQueries = sqls.filter((s) =>
        /"entity_labels"/i.test(s)
      ).length;
      const labelLookups = sqls.filter((s) =>
        /from\s+"labels"/i.test(s)
      ).length;

      expect(activityInserts).toBe(1);
      expect(labelLookups).toBeLessThanOrEqual(2);
      expect(entityLabelQueries).toBeLessThanOrEqual(6);
    } finally {
      querySpy.mockRestore();
    }

    const rows = await db
      .select()
      .from(activity)
      .where(
        and(
          eq(activity.projectId, suite.projectId),
          eq(activity.entityType, "track"),
          inArray(activity.entityId, trackIds)
        )
      );
    // 50 scalar title diffs + 50 label diffs = 100 activity rows.
    expect(rows).toHaveLength(100);
    expect(await labelNamesOf("track", trackIds[0]!)).toEqual(["Batch50 RepA"]);
    expect(await labelNamesOf("track", trackIds[2]!)).toEqual(["Batch50 RepB"]);
    expect(await labelNamesOf("track", trackIds[1]!)).toEqual(["Batch50 Add"]);
  });
});

describe("create_label and update_label", () => {
  it("creates a label with colourHex, updates it, and enforces uniqueness and required fields", async () => {
    suite.requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);

    const created = rowFrom(
      await callTool(token, "create_label", {
        projectId: suite.projectId,
        name: "Coloured Label",
        colourHex: "#ff5500",
      })
    );
    expect(created.name).toBe("Coloured Label");
    expect(created.colourHex).toBe("#ff5500");

    // Duplicate name fails with 409.
    const dup = await callTool(token, "create_label", {
      projectId: suite.projectId,
      name: "Coloured Label",
    });
    expect(errorText(dup)).toContain("409");

    const updated = rowFrom(
      await callTool(token, "update_label", {
        projectId: suite.projectId,
        labelId: created.id as number,
        name: "Renamed Label",
        colourHex: "#00aa88",
      })
    );
    expect(updated.name).toBe("Renamed Label");
    expect(updated.colourHex).toBe("#00aa88");

    // Neither name nor colourHex fails validation.
    const empty = await callTool(token, "update_label", {
      projectId: suite.projectId,
      labelId: created.id as number,
    });
    expect(expectToolRejected(empty).length).toBeGreaterThan(0);
  });
});
