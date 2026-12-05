import { zonedParts } from "@workspace/ui/lib/formatters";

export type ReleasePhrase = { label: string; tone: "future" | "soon" | "past" };

const DAY_MS = 86_400_000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** UTC midnight of the calendar day `date` falls on in `timeZone` (or the
 *  runtime's local zone when omitted), so day differences count whole calendar
 *  days without drifting across DST boundaries or server/viewer zone skew. */
function calendarDayUtcMs(date: Date, timeZone?: string): number {
  if (timeZone) {
    const p = zonedParts(date.getTime(), timeZone);
    return Date.UTC(p.year, p.month - 1, p.day);
  }
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

/** A bare "YYYY-MM-DD" release date names a calendar day directly; a full
 *  timestamp resolves onto its calendar day in `timeZone`. */
function releaseDayUtcMs(value: string, timeZone?: string): number {
  const match = DATE_ONLY.exec(value);
  if (match) {
    const [, year, month, day] = match;
    return Date.UTC(Number(year), Number(month) - 1, Number(day));
  }
  return calendarDayUtcMs(new Date(value), timeZone);
}

/** Days up to 13 ("3 days"), then weeks up to 8 ("6 weeks"), then months
 *  ("3 months"). `days` is a positive whole number of calendar days. */
function spanLabel(days: number): string {
  if (days < 14) {
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  const weeks = Math.round(days / 7);
  if (weeks < 9) {
    return `${weeks} ${weeks === 1 ? "week" : "weeks"}`;
  }
  const months = Math.round(days / 30);
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/** "Releases in 12 days", "Releases tomorrow", "Released 3 weeks ago"; `soon`
 *  inside 14 days. */
export function releasePhrase(
  releaseDate: string,
  timeZone?: string,
  now = new Date()
): ReleasePhrase {
  const days = Math.round(
    (releaseDayUtcMs(releaseDate, timeZone) - calendarDayUtcMs(now, timeZone)) /
      DAY_MS
  );
  if (days === 0) return { label: "Releases today", tone: "soon" };
  if (days === 1) return { label: "Releases tomorrow", tone: "soon" };
  if (days > 1) {
    return {
      label: `Releases in ${spanLabel(days)}`,
      tone: days <= 14 ? "soon" : "future",
    };
  }
  return { label: `Released ${spanLabel(-days)} ago`, tone: "past" };
}
