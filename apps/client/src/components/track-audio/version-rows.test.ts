import {
  fromCommitHref,
  versionRowLine,
} from "@/components/track-audio/version-rows";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { describe, expect, it } from "bun:test";

const format = defaultFormatters("UTC");

const bounced = (
  kind: "user" | "checkpoint",
  over: { branch?: string; commit?: null } = {}
) => ({
  saveId: 90,
  sessionId: 812,
  savedAt: "2026-09-14T10:00:00.000Z",
  commit:
    over.commit === null
      ? null
      : {
          id: 41,
          message: "added strings",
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
