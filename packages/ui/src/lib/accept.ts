/** The parts of an `accept` attribute, lower-cased: extensions and MIME types. */
const tokensOf = (accept: string) =>
  accept
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);

/**
 * Whether `file` is one a file input's `accept` would offer. The browser holds
 * only its own picker to that list, so a dropped file has to be asked.
 */
export function matchesAccept(
  file: { name: string; type: string },
  accept: string
): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return tokensOf(accept).some((token) => {
    if (token.startsWith(".")) return name.endsWith(token);
    return token.endsWith("/*")
      ? type.startsWith(token.slice(0, -1))
      : type === token;
  });
}

/** The formats an `accept` names, as a person writes them: "WAV, MP3, AIFF". */
export function acceptedFormats(accept: string): string {
  return tokensOf(accept)
    .filter((token) => !token.endsWith("/*"))
    .map((token) =>
      (token.startsWith(".") ? token.slice(1) : token.split("/")[1]!)
        .toUpperCase()
        .replace(/^AIF$/, "AIFF")
    )
    .filter((format, i, all) => all.indexOf(format) === i)
    .join(", ");
}

/** What to say of files a drop target will not take. */
export function refusedFilesMessage(
  files: readonly { name: string }[],
  accept: string
): string {
  const what =
    files.length === 1 ? files[0]!.name : `${files.length} of those files`;
  return `Couldn't add ${what}. This takes ${acceptedFormats(accept)}.`;
}
