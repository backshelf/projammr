import { z } from "zod";

/**
 * The twelve pitch classes a stored root note may be, in the one spelling
 * they are stored as: sharps throughout, no flats.
 */
export const ROOT_NOTES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

export type RootNote = (typeof ROOT_NOTES)[number];

/**
 * Every other spelling of those same twelve pitches, keyed by the uppercased
 * input with `♯`/`♭` folded to ASCII — so a flat reads as a trailing `B`.
 * A flat is the sharp a semitone below its own letter, except where there is
 * no black key between the letters: `Cb` and `Fb` drop to the natural `B` and
 * `E`, and `B#` and `E#` rise to the natural `C` and `F`.
 */
const ENHARMONIC_ROOT_NOTES: Record<string, RootNote> = {
  CB: "B",
  "B#": "C",
  DB: "C#",
  EB: "D#",
  "E#": "F",
  FB: "E",
  GB: "F#",
  AB: "G#",
  BB: "A#",
};

/** The two modes with a fixed capitalisation, keyed by the lowercased input. */
const MODES: Record<string, string> = { major: "Major", minor: "Minor" };

/**
 * A written root note as one of {@link ROOT_NOTES}, whatever accidental and
 * letter case it arrived in — `a♯`, `Bb` and `db` are all notes. Null for a
 * string that names none of the twelve.
 */
export function normaliseRootNote(value: string): RootNote | null {
  const spelling = value
    .trim()
    .replace(/♯/g, "#")
    .replace(/♭/g, "b")
    .toUpperCase();

  if ((ROOT_NOTES as readonly string[]).includes(spelling)) {
    return spelling as RootNote;
  }
  return ENHARMONIC_ROOT_NOTES[spelling] ?? null;
}

/**
 * A written scale, trimmed, with `major` and `minor` pinned to one
 * capitalisation. Any other mode a DAW names — `Dorian`, `Harmonic Minor` —
 * is kept exactly as written, since the DAW's own spelling is what a later
 * scan compares against. Null for a blank one.
 */
export function normaliseScale(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return MODES[trimmed.toLowerCase()] ?? trimmed;
}

/**
 * A root note on the wire, normalised to one of {@link ROOT_NOTES}. An
 * unrecognised spelling is a zod issue, not a silent drop.
 */
export const rootNoteWireSchema = z
  .string()
  .transform((value, ctx) => {
    const note = normaliseRootNote(value);
    if (note == null) {
      ctx.addIssue({
        code: "custom",
        message: `Not a note: "${value}". Expected one of ${ROOT_NOTES.join(", ")}, or a flat spelling of one.`,
      });
      return z.NEVER;
    }
    return note;
  })
  .nullish();

/** A scale name on the wire, with `major`/`minor` pinned to one capitalisation. */
export const scaleWireSchema = z
  .string()
  .max(64)
  .transform(normaliseScale)
  .nullish();

/**
 * A tempo typed for a track, in BPM. Carried as a string, as the `numeric`
 * column a session's own tempo is read from does.
 */
export const tempoWireSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,3})?$/, "Must be a tempo in BPM.")
  .refine((value) => Number(value) > 0, "Must be above 0 BPM.")
  .nullish();
