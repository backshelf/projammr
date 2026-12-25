import type { EntityModule } from "@/entities/types";

export const session = {
  kind: "session",
  nouns: { singular: "set", plural: "sets" },
  meaning:
    "A set is the file a track is made in, such as an Ableton Live set. dit adds them from the folders it tracks, or add one by hand.",
  hasStatus: false,
  customFieldKind: null,
  labelOf: (row) => row.name,
  pageRoute: (id, parents) => ({
    kind: "session",
    sessionId: id,
    trackId: parents.trackId,
    collectionId: parents.collectionId,
  }),
  listRoute: { kind: "session-all" },
  newRoute: { kind: "session-new" },
  dropPrompt: "Drop a bounce or an export from this set",
} satisfies EntityModule<"session">;
