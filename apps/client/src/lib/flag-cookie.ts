/** A year, so a returning viewer keeps the choice across visits. */
const MAX_AGE = 60 * 60 * 24 * 365;

/** The `document.cookie` assignment that keeps an on/off choice of this
 *  browser's, for the server to read on the next render. */
export const flagCookie = (name: string, on: boolean): string =>
  `${name}=${on ? "1" : "0"}; path=/; max-age=${MAX_AGE}; samesite=lax`;
