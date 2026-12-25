import { beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  DEFAULT_RELATION_TYPES,
  relationTypeByName,
} from "../../db/queries/track-relation-types.js";
import { tracks } from "../../db/schema/tracks.js";
import {
  callTool,
  ensureMcpServerListening,
  mintMcpToken,
} from "../../test/mcp.js";
import { setupSuite } from "../../test/fixtures.js";

const suite = setupSuite("MCP read tools");
const { owner, outsider, request } = suite;

describe("read tools over /api/mcp", () => {
  beforeAll(ensureMcpServerListening);

  it("list_projects and get_project return member project metadata and 404 outsiders", async () => {
    suite.requireProject();
    const fieldRes = await request(
      "owner",
      `/projects/${suite.projectId}/fields`,
      {
        method: "POST",
        body: JSON.stringify({
          kind: "collection",
          name: "MCP Catalogue",
          type: "text",
        }),
      }
    );
    const field = (await fieldRes.json()) as { id: number };

    const ownerToken = await mintMcpToken(owner, ["read"]);
    const outsiderToken = await mintMcpToken(outsider, ["read"]);

    const listed = await callTool(ownerToken, "list_projects", {});
    expect(listed.status).toBe(200);
    expect(
      (
        listed.body as {
          result: { structuredContent: { projects: { id: number }[] } };
        }
      ).result.structuredContent.projects.some(
        (project) => project.id === suite.projectId
      )
    ).toBe(true);

    const detail = (
      (
        await callTool(ownerToken, "get_project", {
          projectId: suite.projectId,
        })
      ).body as {
        result: {
          structuredContent: {
            id: number;
            statuses: unknown[];
            priorities: { name: string }[];
            relationTypes: { name: string }[];
            customFields: { id: number }[];
            members: { userId: string }[];
          };
        };
      }
    ).result.structuredContent;
    expect(detail.id).toBe(suite.projectId);
    expect(detail.priorities.map((l) => l.name)).toEqual([
      "None",
      "Low",
      "Medium",
      "High",
      "Urgent",
    ]);
    expect(detail.relationTypes.map((t) => t.name)).toEqual([
      ...DEFAULT_RELATION_TYPES,
    ]);
    expect(detail.customFields.map((f) => f.id)).toContain(field.id);
    expect(detail.members.some((m) => m.userId === owner.userId)).toBe(true);

    const forbidden = (
      await callTool(outsiderToken, "get_project", {
        projectId: suite.projectId,
      })
    ).body as { result: { isError: boolean; content: { text: string }[] } };
    expect(forbidden.result.isError).toBe(true);
    expect(forbidden.result.content[0]?.text).toContain("404");
  });

  it("list_tracks filters by a relation type's name, and answers 404 for a name the list lacks", async () => {
    suite.requireProject();
    const source = await suite.mkTrack("MCP Relation Source");
    const cover = await suite.mkTrack("MCP Relation Cover");
    const alone = await suite.mkTrack("MCP Relation Alone");
    const type = await relationTypeByName(suite.projectId, "cover");
    const related = await request("owner", `/tracks/${cover}/relations`, {
      method: "POST",
      body: JSON.stringify({ toTrackId: source, relationTypeId: type!.id }),
    });
    expect(related.status).toBe(201);
    const token = await mintMcpToken(owner, ["read"]);
    const listed = async (relation: string) => {
      const { body } = await callTool(token, "list_tracks", {
        projectId: suite.projectId,
        relation,
        q: "MCP Relation",
      });
      return body as {
        result: {
          isError?: boolean;
          content: { text: string }[];
          structuredContent?: { rows: { id: number }[] };
        };
      };
    };

    for (const relation of ["cover", "any"]) {
      const ids = (await listed(relation)).result.structuredContent!.rows.map(
        (row) => row.id
      );
      expect(ids.toSorted()).toEqual([source, cover].toSorted());
      expect(ids).not.toContain(alone);
    }

    const unknown = await listed("bootleg");
    expect(unknown.result.isError).toBe(true);
    expect(unknown.result.content[0]?.text).toContain(
      'No relation type named "bootleg"'
    );
  });

  it("list_tracks returns the same rows and rowCount as the REST paginated route", async () => {
    suite.requireProject();
    await suite.mkTrack("MCP Track A");
    await suite.mkTrack("MCP Track B");
    const token = await mintMcpToken(owner, ["read"]);

    const { body } = await callTool(token, "list_tracks", {
      projectId: suite.projectId,
      page: 1,
      pageSize: 50,
    });
    const toolResult = body as {
      result: {
        structuredContent: { rows: { id: number }[]; rowCount: number };
      };
    };

    const restRes = await request(
      "owner",
      `/projects/${suite.projectId}/tracks/paginated?page=1&pageSize=50`
    );
    const restBody = (await restRes.json()) as {
      rows: { id: number }[];
      rowCount: number;
    };

    expect(toolResult.result.structuredContent.rowCount).toBe(
      restBody.rowCount
    );
    expect(
      toolResult.result.structuredContent.rows.map((r) => r.id).sort()
    ).toEqual(restBody.rows.map((r) => r.id).sort());
  });

  it("get_track, get_collection, get_session, list_collection_tracks, search, and get_activity enforce shapes and 404 isolation", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Zq");
    const collectionId = await suite.mkCollection("MCP Collection");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId, trackNumber: 1 }),
    });
    const sample = {
      path: "/samples/snare.wav",
      kind: "library",
      status: "present",
    };
    const structure = {
      tracks: [
        { kind: "audio" as const, name: "Drums", devices: ["EQ Eight"] },
      ],
      clips: { audio: 2, midi: 0 },
    };
    const session = await suite.mkSession({
      name: "MCP Lean Session List",
      trackId,
      main: true,
      samples: [sample],
      structure,
    });
    const token = await mintMcpToken(owner, ["read"]);
    const outsiderToken = await mintMcpToken(outsider, ["read"]);

    // get_track slims embedded sessions (no samples/structure).
    const trackDetail = (
      (await callTool(token, "get_track", { id: trackId })).body as {
        result: {
          structuredContent: {
            id: number;
            audioVersions: unknown[];
            sessions: Record<string, unknown>[];
          };
        };
      }
    ).result.structuredContent;
    expect(trackDetail.id).toBe(trackId);
    expect(Array.isArray(trackDetail.audioVersions)).toBe(true);
    expect(trackDetail.sessions[0]).not.toHaveProperty("samples");
    expect(trackDetail.sessions[0]).not.toHaveProperty("structure");

    // Outsider gets the exact same 404 text as a nonexistent id.
    const forReal = (
      await callTool(outsiderToken, "get_track", { id: trackId })
    ).body as { result: { isError: boolean; content: { text: string }[] } };
    const forMissing = (
      await callTool(outsiderToken, "get_track", { id: 999999999 })
    ).body as { result: { isError: boolean; content: { text: string }[] } };
    expect(forReal.result.isError).toBe(true);
    expect(forReal.result.content[0]?.text).toContain("404");
    expect(forReal.result.content[0]?.text).toBe(
      forMissing.result.content[0]?.text
    );

    // get_session carries full samples & structure; list_sessions & default list_track_sessions omit structure.
    const sessDetail = (
      (await callTool(token, "get_session", { id: session.id })).body as {
        result: {
          structuredContent: { samples: unknown[]; structure: unknown };
        };
      }
    ).result.structuredContent;
    expect(sessDetail.samples).toEqual([
      { ...sample, held: false, object: null, otherSessions: 0 },
    ]);
    expect(sessDetail.structure).toEqual(structure);

    const leanTrackSessions = (
      (await callTool(token, "list_track_sessions", { trackId })).body as {
        result: { structuredContent: { sessions: Record<string, unknown>[] } };
      }
    ).result.structuredContent.sessions;
    expect(leanTrackSessions[0]).not.toHaveProperty("structure");

    const fullTrackSessions = (
      (
        await callTool(token, "list_track_sessions", {
          trackId,
          includeStructure: true,
        })
      ).body as {
        result: { structuredContent: { sessions: { structure: unknown }[] } };
      }
    ).result.structuredContent.sessions;
    expect(fullTrackSessions[0]?.structure).toEqual(structure);

    const listSessionsRows = (
      (
        await callTool(token, "list_sessions", {
          projectId: suite.projectId,
          q: "MCP Lean Session List",
        })
      ).body as {
        result: { structuredContent: { rows: Record<string, unknown>[] } };
      }
    ).result.structuredContent.rows;
    expect(
      listSessionsRows.find((r) => r.id === session.id)
    ).not.toHaveProperty("structure");

    const colTracks = (
      (await callTool(token, "list_collection_tracks", { collectionId }))
        .body as { result: { structuredContent: { tracks: { id: number }[] } } }
    ).result.structuredContent.tracks;
    expect(colTracks.some((t) => t.id === trackId)).toBe(true);

    const searchRes = (
      (
        await callTool(token, "search", {
          projectId: suite.projectId,
          q: "Zq",
        })
      ).body as {
        result: { structuredContent: { results: { title: string }[] } };
      }
    ).result.structuredContent.results;
    expect(searchRes.some((r) => r.title === "Zq")).toBe(true);

    const actRes = (
      (await callTool(token, "get_activity", { projectId: suite.projectId }))
        .body as { result: { structuredContent: { activity: unknown[] } } }
    ).result.structuredContent.activity;
    expect(actRes.length).toBeGreaterThan(0);
  });

  it("get_activity gives a notes edit as the lines that changed, and other fields as recorded", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Diffed Notes");
    const paragraph = (text: string) => ({
      type: "paragraph",
      content: [{ type: "text", text, styles: {} }],
    });
    const save = async (body: unknown) => {
      const res = await request("owner", `/tracks/${trackId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
    };
    await save({ notes: [paragraph("untouched"), paragraph("the bas")] });
    await save({
      notes: [paragraph("untouched"), paragraph("the bass")],
      title: "Diffed Notes 2",
    });

    const token = await mintMcpToken(owner, ["read"]);
    const [latest] = (
      (
        await callTool(token, "get_activity", {
          projectId: suite.projectId,
          entityType: "track",
          entityId: trackId,
        })
      ).body as {
        result: {
          structuredContent: { activity: { changes: unknown }[] };
        };
      }
    ).result.structuredContent.activity;
    expect(latest!.changes).toMatchObject({
      notes: { diff: "- the bas\n+ the bass" },
      title: { from: "Diffed Notes", to: "Diffed Notes 2" },
    });
  });

  it("list_tracks sorts, rejects malformed sort/groupBy/filter keys loudly, and filters archived", async () => {
    suite.requireProject();
    const live = await suite.mkTrack("McpArc live");
    const archived = await suite.mkTrack("McpArc gone");
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archived));
    const token = await mintMcpToken(owner, ["read"]);

    const sorted = (
      (
        await callTool(token, "list_tracks", {
          projectId: suite.projectId,
          page: 1,
          pageSize: 50,
          sort: "updatedAt.desc",
        })
      ).body as {
        result: { structuredContent: { rows: { updatedAt: string }[] } };
      }
    ).result.structuredContent.rows.map((row) => row.updatedAt);
    expect([...sorted].sort().reverse()).toEqual(sorted);

    const bad = async (args: Record<string, unknown>) => {
      const { result } = (
        await callTool(token, "list_tracks", {
          projectId: suite.projectId,
          ...args,
        })
      ).body as { result: { isError: boolean; content: { text: string }[] } };
      expect(result.isError).toBe(true);
      return result.content.map((part) => part.text).join(" ");
    };
    expect(await bad({ sort: "-updatedAt" })).toContain("updatedAt.desc");
    expect(await bad({ groupBy: "nope" })).toContain("status");
    const mistyped = await bad({ statusId: 1, collectionId: 7 });
    expect(mistyped).toContain('"statusId"');
    expect(mistyped).toContain('"collectionId"');

    const idsFor = async (args: Record<string, unknown>) =>
      (
        (
          await callTool(token, "list_tracks", {
            projectId: suite.projectId,
            q: "McpArc",
            ...args,
          })
        ).body as { result: { structuredContent: { rows: { id: number }[] } } }
      ).result.structuredContent.rows.map((r) => r.id);
    expect(await idsFor({})).toEqual([live]);
    expect(await idsFor({ archived: "only" })).toEqual([archived]);
  });

  it("list_tracks sorts, filters and groups by a project's own custom field, and refuses another project's", async () => {
    suite.requireProject();
    const created = await request(
      "owner",
      `/projects/${suite.projectId}/fields`,
      {
        method: "POST",
        body: JSON.stringify({
          kind: "track",
          name: "MCP Energy",
          type: "select",
          options: [{ label: "High" }, { label: "Low" }],
        }),
      }
    );
    const field = (await created.json()) as {
      id: number;
      options: { id: string }[];
    };
    const key = `cf_${field.id}`;
    const [high, low] = field.options as [{ id: string }, { id: string }];
    const tagged = async (title: string, option: string) => {
      const id = await suite.mkTrack(title);
      await request("owner", `/tracks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ fields: { [key]: option } }),
      });
      return id;
    };
    const highId = await tagged("MCP Energy High", high.id);
    const lowId = await tagged("MCP Energy Low", low.id);
    const token = await mintMcpToken(owner, ["read"]);

    const { body } = await callTool(token, "list_tracks", {
      projectId: suite.projectId,
      q: "MCP Energy",
      sort: `${key}.desc`,
      [key]: `${high.id},${low.id}`,
      groupBy: key,
    });
    const { result } = body as {
      result: {
        structuredContent: {
          rows: { id: number }[];
          groups: { label: string }[];
        };
      };
    };
    expect(result.structuredContent.rows.map((row) => row.id)).toEqual([
      highId,
      lowId,
    ]);
    expect(result.structuredContent.groups.map((g) => g.label)).toEqual([
      "High",
      "Low",
    ]);

    const refused = await callTool(token, "list_tracks", {
      projectId: suite.projectId,
      sort: "cf_999999.asc",
    });
    const refusal = refused.body as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(refusal.result.isError).toBe(true);
    expect(refusal.result.content[0]?.text).toContain(`${key}.asc`);
  });

  it("list_tracks supports audit filters and compact: true slim rows with hasNotes/hasLyrics/audioCount", async () => {
    suite.requireProject();
    const rich = await suite.mkTrack("McpAudit Rich");
    const bare = await suite.mkTrack("McpAudit Bare");

    // Give `rich` notes, lyrics, image, audio, session, label, and collection.
    const collectionId = await suite.mkCollection("McpAudit Col");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: rich, trackNumber: 1 }),
    });
    await request("owner", `/tracks/${rich}`, {
      method: "PATCH",
      body: JSON.stringify({
        notes: [
          { type: "paragraph", content: [{ type: "text", text: "Mix notes" }] },
        ],
      }),
    });
    await db
      .update(tracks)
      .set({ image: "images/mcp-audit-cover.jpg" })
      .where(eq(tracks.id, rich));
    await suite.mkPrimaryAudioWithLoudness(rich, -14);
    await suite.mkSession({ trackId: rich, main: true });
    await request("owner", `/tracks/${rich}/labels`, {
      method: "PUT",
      body: JSON.stringify({ names: ["ambient"] }),
    });
    const writeToken = await mintMcpToken(owner, ["read", "write"]);
    await callTool(writeToken, "write_lyrics", {
      trackId: rich,
      markdown: "[Verse 1]\nLine one",
    });

    const token = await mintMcpToken(owner, ["read"]);
    const idsFor = async (filters: Record<string, unknown>) => {
      const { body } = await callTool(token, "list_tracks", {
        projectId: suite.projectId,
        q: "McpAudit",
        ...filters,
      });
      const res = body as {
        result: {
          isError?: boolean;
          structuredContent: { rows: { id: number }[] };
        };
      };
      expect(res.result.isError).toBeUndefined();
      return res.result.structuredContent.rows.map((r) => r.id);
    };

    expect(await idsFor({ unlabeled: true })).toEqual([bare]);
    expect(await idsFor({ unlabeled: false })).toEqual([rich]);
    expect(await idsFor({ uncollected: true })).toEqual([bare]);
    expect(await idsFor({ uncollected: false })).toEqual([rich]);
    expect(await idsFor({ hasNotes: true })).toEqual([rich]);
    expect(await idsFor({ hasNotes: false })).toEqual([bare]);
    expect(await idsFor({ hasLyrics: true })).toEqual([rich]);
    expect(await idsFor({ hasLyrics: false })).toEqual([bare]);
    expect(await idsFor({ hasImage: true })).toEqual([rich]);
    expect(await idsFor({ hasImage: false })).toEqual([bare]);
    expect(await idsFor({ hasAudio: true })).toEqual([rich]);
    expect(await idsFor({ hasAudio: false })).toEqual([bare]);
    expect(await idsFor({ hasSessions: true })).toEqual([rich]);
    expect(await idsFor({ hasSessions: false })).toEqual([bare]);

    // Full rows expose hasNotes, hasLyrics, audioCount.
    const full = await callTool(token, "list_tracks", {
      projectId: suite.projectId,
      q: "McpAudit",
    });
    const fullRows = (
      full.body as {
        result: {
          structuredContent: {
            rows: {
              id: number;
              hasNotes: boolean;
              hasLyrics: boolean;
              audioCount: number;
            }[];
          };
        };
      }
    ).result.structuredContent.rows;
    expect(fullRows.find((r) => r.id === rich)).toMatchObject({
      hasNotes: true,
      hasLyrics: true,
      audioCount: 1,
    });
    expect(fullRows.find((r) => r.id === bare)).toMatchObject({
      hasNotes: false,
      hasLyrics: false,
      audioCount: 0,
    });

    // Compact rows flatten nested objects while keeping envelope metadata.
    const compact = await callTool(token, "list_tracks", {
      projectId: suite.projectId,
      q: "McpAudit",
      compact: true,
    });
    const compactContent = (
      compact.body as {
        result: {
          structuredContent: {
            rows: Record<string, unknown>[];
            rowCount: number;
            page: number;
            pageSize: number;
            facets: Record<string, unknown>;
          };
        };
      }
    ).result.structuredContent;
    expect(compactContent.rowCount).toBe(2);
    expect(compactContent.page).toBe(1);
    expect(compactContent.pageSize).toBe(50);
    expect(compactContent.facets).toBeDefined();

    const richCompact = compactContent.rows.find((r) => r.id === rich)!;
    expect(richCompact).toMatchObject({
      id: rich,
      title: "McpAudit Rich",
      collectionIds: [collectionId],
      labelNames: ["ambient"],
      hasNotes: true,
      hasLyrics: true,
      hasImage: true,
      audioCount: 1,
      sessionCount: 1,
    });
    expect(richCompact).not.toHaveProperty("status");
    expect(richCompact).not.toHaveProperty("labels");
    expect(richCompact).not.toHaveProperty("collections");
    expect(richCompact).not.toHaveProperty("sessions");
    expect(typeof richCompact.statusName).toBe("string");

    const bareCompact = compactContent.rows.find((r) => r.id === bare)!;
    expect(bareCompact).toMatchObject({
      id: bare,
      collectionIds: [],
      labelNames: [],
      hasNotes: false,
      hasLyrics: false,
      hasImage: false,
      audioCount: 0,
      sessionCount: 0,
    });
  });
});
