import type { DawCapability } from "@workspace/api/lib/enums";
export { isDawId } from "@workspace/settings";

/** The DAW fields every capability check reads: a session's module id, its
 *  display name, and what it claims it can report. */
export type DawIdentity = {
  daw: string;
  dawName: string | null;
  dawCapabilities: string[];
};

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
  if (session.daw === "manual") {
    return "Sessions added by hand have no structure to show.";
  }
  if (!dawCanReport(session, "structure")) {
    return `${session.dawName ?? "This DAW"} doesn't report tracks and devices.`;
  }
  return "Track this session with dit to read its tracks and devices.";
}
