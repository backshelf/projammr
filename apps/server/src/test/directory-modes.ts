/**
 * Whether taking write permission off a directory stops this process writing
 * there. Windows ignores the mode, and root (a container, say) is let past it,
 * so a test that needs a refused write has to stand one in on either.
 */
export const directoryModesApply =
  process.platform !== "win32" && process.getuid?.() !== 0;
