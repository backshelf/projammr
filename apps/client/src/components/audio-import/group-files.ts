/** A track to make from audio files: its title, and the files that become its
 *  versions, oldest first. */
export type AudioTrackDraft = { title: string; files: File[] };

/** A title for a track made from a file. */
export const titleFromFilename = (name: string): string =>
  name.replace(/\.[^/.]+$/, "").trim() || "Untitled track";

/** "Coast Road v2", "coast_road_mix-3", "Coast Road (v2)": a song and which
 *  try at it this is. A bare number is not one, since "Track 02" is a song. */
const NUMBERED_TRY =
  /^(.+?)[\s._\-([]+(?:v|ver|version|mix|bounce|take)[\s._-]*(\d+)[)\]]?$/i;

/**
 * The tracks a set of audio files makes: one each, or, `together`, one per song
 * with its numbered tries as versions.
 */
export function draftTracks(
  files: readonly File[],
  { together }: { together: boolean }
): AudioTrackDraft[] {
  const songs = new Map<
    string,
    { song: string; tries: { file: File; number: number }[] }
  >();
  files.forEach((file, index) => {
    const title = titleFromFilename(file.name);
    const match = together ? NUMBERED_TRY.exec(title) : null;
    const song = match?.[1] ?? title;
    const key = together
      ? song.toLowerCase().replaceAll(/[\s._-]+/g, " ")
      : String(index);
    const entry = songs.get(key) ?? { song, tries: [] };
    // The song's name on its own is the first try at it.
    entry.tries.push({ file, number: match ? Number(match[2]) : 0 });
    songs.set(key, entry);
  });

  return [...songs.values()].map(({ song, tries }) => ({
    // A song with one file keeps the file's whole name.
    title: tries.length > 1 ? song : titleFromFilename(tries[0]!.file.name),
    files: tries
      .sort(
        (a, b) =>
          a.number - b.number || a.file.lastModified - b.file.lastModified
      )
      .map(({ file }) => file),
  }));
}
