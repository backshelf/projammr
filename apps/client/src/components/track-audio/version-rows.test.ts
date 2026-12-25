import {
  commentsLost,
  fromCommitHref,
  fromSetLabel,
  newerCommitsHref,
  newerCommitsLabel,
  versionRowLine,
} from "@/components/track-audio/version-rows";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { describe, expect, it } from "bun:test";

const format = defaultFormatters("UTC");

const bounced = (
  kind: "user" | "checkpoint",
  over: {
    branch?: string;
    commit?: null;
    message?: string;
    newer?: { commits: number; saveId: number };
  } = {}
) => ({
  saveId: 90,
  sessionId: 812,
  sessionName: "Coast Road.als",
  savedAt: "2026-09-14T10:00:00.000Z",
  newer: over.newer ?? null,
  commit:
    over.commit === null
      ? null
      : {
          id: 41,
          message: over.message ?? "added strings",
          committedAt: "2026-09-14T10:05:00.000Z",
          branch: over.branch ?? "main",
          kind,
        },
});

describe("versionRowLine", () => {
  // The short month is ICU data: Linux CLDR writes "Sept", macOS writes "Sep".
  it("formats loudness with file creation date, omits null loudness, and falls back to upload date", () => {
    expect(
      versionRowLine(
        {
          lufs: -16.3,
          asset: {
            localFileCreatedAt: "2026-09-14T10:00:00Z",
            createdAt: "2026-09-15T10:00:00Z",
          },
        },
        format
      )
    ).toMatch(/^−16\.3 LUFS · 14 Sept? 2026$/);

    expect(
      versionRowLine(
        {
          lufs: null,
          asset: {
            localFileCreatedAt: "2026-09-14T10:00:00Z",
            createdAt: "2026-09-15T10:00:00Z",
          },
        },
        format
      )
    ).toMatch(/^14 Sept? 2026$/);

    expect(
      versionRowLine(
        {
          lufs: null,
          asset: {
            localFileCreatedAt: null,
            createdAt: "2026-09-15T10:00:00Z",
          },
        },
        format
      )
    ).toMatch(/^15 Sept? 2026$/);
  });

  it("adds the time to a version from the last week, so a day's bounces tell apart", () => {
    const audio = { asset: { createdAt: "2026-09-14T10:05:00Z" } };
    const at = (iso: string) => versionRowLine(audio, format, Date.parse(iso));
    expect(at("2026-09-15T00:00:00Z")).toContain("10:05");
    expect(at("2026-10-15T00:00:00Z")).not.toContain("10:05");
  });
});

describe("fromSetLabel", () => {
  it("names the set, with a commit message only when a person wrote one", () => {
    expect(fromSetLabel(bounced("user"))).toBe(
      "from Coast Road.als, 'added strings'"
    );
    for (const message of ["Brought into dit", "Initial commit"]) {
      expect(fromSetLabel(bounced("user", { message }))).toBe(
        "from Coast Road.als"
      );
    }
    expect(fromSetLabel(bounced("user", { commit: null }))).toBe(
      "from Coast Road.als"
    );
    expect(fromSetLabel(null)).toBeNull();
  });
});

describe("newer commits", () => {
  const where = { projectId: 5, trackId: 7 };

  it("counts what the set gained and links to the comparison", () => {
    const stale = bounced("user", { newer: { commits: 2, saveId: 94 } });
    expect(newerCommitsLabel(stale)).toBe(
      "Set has 2 newer commits since this bounce"
    );
    expect(newerCommitsHref(stale, where)).toBe(
      "/project/5/track/7?studio=history&session=812&branch=main&from=90&to=94"
    );
  });

  it("says nothing for a version of the set as it stands", () => {
    expect(newerCommitsLabel(bounced("user"))).toBeNull();
    expect(newerCommitsHref(bounced("user"), where)).toBeNull();
  });
});

describe("commentsLost", () => {
  it("counts the comments a removal deletes, and says nothing for none", () => {
    expect(commentsLost({ commentCount: 6 })).toBe(
      "Its 6 comments will be deleted. "
    );
    expect(commentsLost({ commentCount: 1 })).toBe(
      "Its 1 comment will be deleted. "
    );
    expect(commentsLost({ commentCount: 0 })).toBe("");
  });
});

describe("fromCommitHref", () => {
  const where = { projectId: 5, trackId: 7 };

  it("links to the track's Studio history drawer at the commit's branch and save, unfolding checkpoints when needed", () => {
    expect(fromCommitHref(bounced("user"), where)).toBe(
      "/project/5/track/7?studio=history&session=812&branch=main&to=90"
    );
    expect(fromCommitHref(bounced("checkpoint"), where)).toBe(
      "/project/5/track/7?studio=history&session=812&branch=main&to=90&checkpoints=1"
    );
    expect(fromCommitHref(bounced("user", { branch: "alt" }), where)).toBe(
      "/project/5/track/7?studio=history&session=812&branch=alt&to=90"
    );
  });

  it("returns null without a commit", () => {
    expect(fromCommitHref(null, where)).toBeNull();
    expect(fromCommitHref(bounced("user", { commit: null }), where)).toBeNull();
  });
});
