import type { DawCapability } from "@workspace/api/lib/enums";
export { isDawId } from "@workspace/settings";

/** The DAW fields every capability check reads: a session's module id, its
 *  display name, and what it claims it can report. */
export type DawIdentity = {
  daw: string;
  dawName: string | null;
  dawCapabilities: string[];
};

/** Whether the set was added by hand, so no file or save ever stands behind it. */
export const isManualSet = ({ daw }: Pick<DawIdentity, "daw">): boolean =>
  daw === "manual";

/** The DAW a set was made in as a reader knows it; "Added by hand" for a set
 *  whose DAW nobody named. */
export const dawNameOf = (set: Pick<DawIdentity, "daw" | "dawName">): string =>
  set.dawName ?? (isManualSet(set) ? "Added by hand" : set.daw);

/**
 * The DAW and its version, "Ableton Live 12.2.1". A set reports the version as
 * its file spells it: the whole name, the tail of it ("Live 12") or the bare
 * number, so whatever of the name is missing is put in front.
 */
export function dawLabel(
  set: Pick<DawIdentity, "daw" | "dawName">,
  version: string | null | undefined
): string {
  const name = dawNameOf(set);
  if (!version || version === name) return name;
  const words = name.split(" ");
  const overlap = words.findIndex((_, at) =>
    version.startsWith(`${words.slice(at).join(" ")} `)
  );
  return [...(overlap < 0 ? words : words.slice(0, overlap)), version].join(
    " "
  );
}

/** Whether `session`'s DAW module claims `capability`. A session added by
 *  hand (`daw: "manual"`) claims none, so every gated field folds away
 *  rather than reading "Not set" for something no DAW will ever fill. */
export function dawCanReport(
  session: Pick<DawIdentity, "dawCapabilities">,
  capability: DawCapability
): boolean {
  return session.dawCapabilities.includes(capability);
}

/**
 * The structure section's empty state, in one of three distinct readings: a
 * session added by hand has no file to read structure from, a DAW that never
 * reports structure never will regardless of how many times it is scanned,
 * and anything else just hasn't been scanned yet. Conflating any two of
 * these into "scan this session" tells the reader to retry something that
 * cannot work.
 */
export function structureEmptyLabel(session: DawIdentity): string {
  if (isManualSet(session)) {
    return "Sessions added by hand have no structure to show.";
  }
  if (!dawCanReport(session, "structure")) {
    return `${session.dawName ?? "This DAW"} doesn't report tracks and devices.`;
  }
  return "Track this session with dit to read its tracks and devices.";
}
