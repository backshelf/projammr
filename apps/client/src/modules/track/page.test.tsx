import { afterEach, describe, expect, it, mock } from "bun:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  unstable_rethrow: (e: unknown) => {
    throw e;
  },
}));

const cachedProject = mock();
const cachedTrack = mock();
const cachedCollection = mock();
const cachedLabels = mock(async () => []);
const cachedPriorityLevels = mock(async () => []);
const cachedCustomFields = mock(async () => []);
const cachedStatuses = mock(async () => []);

const serverData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...serverData,
  cachedProject,
  cachedTrack,
  cachedCollection,
  cachedLabels,
  cachedPriorityLevels,
  cachedCustomFields,
  cachedStatuses,
}));

const sessionMod = await import("@/lib/session");
mock.module("@/lib/session", () => ({
  ...sessionMod,
  getCachedSession: mock(async () => ({ user: { id: "u1" } })),
  sessionUser: (session: { user?: { id: string } } | null) =>
    session?.user ?? null,
}));

const formattersMod = await import("@/lib/formatters");
mock.module("@/lib/formatters", () => ({
  ...formattersMod,
  cachedFormatters: mock(async () => ({
    timeZone: "UTC",
    date: (value: string) => value,
    dateTime: (value: Date) => value.toISOString(),
  })),
}));

const policiesMod = await import("@/lib/policies/server");
mock.module("@/lib/policies/server", () => ({
  ...policiesMod,
  cachedPolicies: mock(async () => DEFAULT_POLICIES),
}));

const projectsMod = await import("@/actions/projects");
mock.module("@/actions/projects", () => ({
  ...projectsMod,
  getProjectArtists: mock(async () => []),
}));

const tracksMod = await import("@/actions/tracks");
mock.module("@/actions/tracks", () => ({
  ...tracksMod,
  getTracksForCollection: mock(async () => []),
}));

const { default: RightSideBlur } =
  await import("@/components/layout/RightSideBlur");
const { SharingRail } = await import("@/components/sharing/SharingRail");
const { PageSections } = await import("@/components/layout/PageSections");
const { AttachmentList } =
  await import("@/components/attachments/AttachmentList");
const { TrackCollections } =
  await import("@/components/track/TrackCollections");
const { TrackLabelsSection } =
  await import("@/components/track/TrackLabelsSection");
const { default: TrackPage } = await import("./page");

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement) => boolean
): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (predicate(node)) return node;
  const props = node.props as { children?: ReactNode; more?: ReactNode };
  return (
    findElement(props.children, predicate) ?? findElement(props.more, predicate)
  );
}

const sampleTrack = {
  id: 10,
  projectId: 1,
  title: "Midnight Tape",
  artists: ["Maya Lin"],
  status: null,
  priority: null,
  explicit: false,
  archivedAt: null,
  createdAt: "2026-09-01T10:00:00.000Z",
  updatedAt: "2026-09-02T10:00:00.000Z",
  artwork: null,
  image: null,
  isrc: null,
  iswc: null,
  notes: null,
  note: null,
  relations: [],
  attachments: [],
  collections: [{ id: 2, title: "Night Drive" }],
  labels: [],
  audios: [],
  primaryAudio: null,
  sessions: [],
  fields: {},
  keyTonic: null,
  keyScale: null,
  bpm: null,
  releaseDate: null,
  studio: { sessionCount: 0 },
};

afterEach(() => {
  cachedProject.mockReset();
  cachedTrack.mockReset();
});

describe("TrackPage attachments", () => {
  it("leaves the track's versions out, since the masthead has them", async () => {
    cachedProject.mockResolvedValueOnce({
      id: 1,
      name: "Demo",
      role: "editor",
    });
    const stem = { id: 71, name: "bass stem.wav" };
    cachedTrack.mockResolvedValueOnce({
      ...sampleTrack,
      audios: [{ id: 5, assetId: 70, version: 1 }],
      attachments: [{ id: 70, name: "bounce.wav" }, stem],
    });

    const tree = await TrackPage({ projectId: 1, trackId: 10 });
    const page = findElement(tree, (el) => el.type === PageSections);
    const { sections } = page!.props as { sections: Record<string, ReactNode> };
    const list = findElement(
      sections.attachments,
      (el) => el.type === AttachmentList
    );
    expect(list?.props).toMatchObject({ attachments: [stem] });
  });
});

describe("TrackPage sharing rail placement", () => {
  it("renders SharingRail in RightSideBlur primary children (not more) for editors", async () => {
    cachedProject.mockResolvedValueOnce({
      id: 1,
      name: "Demo",
      role: "editor",
    });
    cachedTrack.mockResolvedValueOnce(sampleTrack);

    const tree = await TrackPage({ projectId: 1, trackId: 10 });
    const rail = findElement(tree, (el) => el.type === RightSideBlur);
    expect(rail).toBeTruthy();

    const { children, more } = rail!.props as {
      children?: ReactNode;
      more?: ReactNode;
    };
    const inPrimary = findElement(children, (el) => el.type === SharingRail);
    const inMore = findElement(more, (el) => el.type === SharingRail);

    expect(inPrimary).toBeTruthy();
    expect(inPrimary?.props).toEqual({
      entityType: "track",
      entityId: 10,
      projectId: 1,
    });
    expect(inMore).toBeNull();
  });

  it("omits SharingRail for read-only viewers", async () => {
    cachedProject.mockResolvedValueOnce({
      id: 1,
      name: "Demo",
      role: "viewer",
    });
    cachedTrack.mockResolvedValueOnce(sampleTrack);

    const tree = await TrackPage({ projectId: 1, trackId: 10 });
    const rail = findElement(tree, (el) => el.type === RightSideBlur);
    expect(rail).toBeTruthy();

    const { children, more } = rail!.props as {
      children?: ReactNode;
      more?: ReactNode;
    };
    expect(findElement(children, (el) => el.type === SharingRail)).toBeNull();
    expect(findElement(more, (el) => el.type === SharingRail)).toBeNull();
  });
});

describe("TrackPage empty details", () => {
  const railOf = async (role: "viewer" | "editor") => {
    cachedProject.mockResolvedValueOnce({ id: 1, name: "Demo", role });
    cachedTrack.mockResolvedValueOnce({ ...sampleTrack, collections: [] });
    const tree = await TrackPage({ projectId: 1, trackId: 10 });
    const rail = findElement(tree, (el) => el.type === RightSideBlur);
    return [TrackCollections, TrackLabelsSection].map(
      (part) => findElement(rail, (el) => el.type === part) !== null
    );
  };

  it("leaves out collections and labels a viewer has none of and cannot add", async () => {
    expect(await railOf("viewer")).toEqual([false, false]);
    expect(await railOf("editor")).toEqual([true, true]);
  });
});
