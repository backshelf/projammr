import { parseMusicalKey } from "@workspace/session-diff/musical-key";

export type KeyFields = { rootNote: string; scale: string };

/**
 * The track fields adopting a detected key writes: its tonic and its mode.
 * Null when the key string carries no recognisable mode, which leaves nothing
 * to write.
 *
 * The estimator's own spelling goes out as it stands; the server normalises a
 * root note and a scale on write (`normaliseRootNote`/`normaliseScale`,
 * `apps/server/src/db/schema/musical-key.ts`), so `F♯`/`minor` is stored as
 * `F#`/`Minor` — one spelling per key, whoever wrote it.
 */
export function detectedKeyFields(musicalKey: string): KeyFields | null {
  const parsed = parseMusicalKey(musicalKey);
  return parsed && { rootNote: parsed.tonic, scale: parsed.scale };
}

/** A tempo as the track stores it: a string, to the three decimals the server
 *  takes, which a measured one runs past. */
export const tempoField = (bpm: number): { tempo: string } => ({
  tempo: String(Number(bpm.toFixed(3))),
});
