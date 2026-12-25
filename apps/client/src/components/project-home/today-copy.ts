import { pluralizeCount } from "@workspace/session-diff/format";
import type { ProjectToday } from "@workspace/api/api";

/**
 * How a first visit's window reads: "since yesterday" at 24 hours, "in the
 * last N days" at a whole number of days above that, else "in the last N hours".
 */
function newWindowLabel(hours: number): string {
  if (hours === 24) return "since yesterday";
  if (hours === 1) return "in the last hour";
  if (hours % 24 === 0 && hours > 24) return `in the last ${hours / 24} days`;
  return `in the last ${hours} hours`;
}

/** The unread comments waiting on the reader: "4 unread comments, 2 mentioning you". */
export const unreadClause = (unread: number, mentions: number): string =>
  pluralizeCount(unread, "unread comment") +
  (mentions > 0 ? `, ${mentions} mentioning you` : "");
/** What "new" is counted from: the viewer's last visit, or on their first the
 *  project's window. */
export const newSinceLabel = (
  today: Pick<ProjectToday, "sinceLastVisit"> | null,
  firstVisitHours: number
): string =>
  today?.sinceLastVisit
    ? "since your last visit"
    : newWindowLabel(firstVisitHours);

/** The versions a track gained: "v4", "v3–v4" for a run, "v2, v5" with gaps. */
export function versionsLabel(versions: readonly number[]): string {
  const sorted = [...new Set(versions)].sort((a, b) => a - b);
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first === undefined || last === undefined) return "";
  if (sorted.length > 1 && last - first === sorted.length - 1) {
    return `v${first}–v${last}`;
  }
  return sorted.map((version) => `v${version}`).join(", ");
}

/** "a", "a and b", "a, b and c". */
const listed = (parts: string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/**
 * The masthead's one sentence: "3 new versions, 1 new comment and 5 saves since
 * your last visit · 2 jobs running · 4 tracks gone quiet". A clause at zero is
 * dropped, and with all of them at zero it reads "nothing new since your last
 * visit".
 */
export function todaySentence(counts: {
  versions: number;
  comments: number;
  saves: number;
  running: number;
  quiet: number;
  /** {@link newSinceLabel}. */
  since: string;
}): string {
  const landed = [
    counts.versions > 0 && pluralizeCount(counts.versions, "new version"),
    counts.comments > 0 && pluralizeCount(counts.comments, "new comment"),
    counts.saves > 0 && pluralizeCount(counts.saves, "save"),
  ].filter((part) => part !== false);

  const clauses = [
    landed.length > 0 && `${listed(landed)} ${counts.since}`,
    counts.running > 0 && `${pluralizeCount(counts.running, "job")} running`,
    counts.quiet > 0 && `${pluralizeCount(counts.quiet, "track")} gone quiet`,
  ].filter(Boolean);

  return clauses.length > 0
    ? clauses.join(" · ")
    : `nothing new ${counts.since}`;
}
