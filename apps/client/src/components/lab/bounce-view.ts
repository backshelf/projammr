import type { BounceState } from "@/components/music-player/player-store";

export type BounceView = {
  /** The line beside the buttons. */
  caption: string;
  /** How much of the print has been drawn, 0..1: the render's own progress,
   *  all of it once the render is done, none while nothing has run or after
   *  a render failure. */
  printed: number;
  /** A failed bounce or upload's caption reads as the error it is. */
  failed: boolean;
  /** The Lab is off while idle: caption warns in amber instead of offering a print. */
  warning: boolean;
  /** Which action is currently running, or null when idle. */
  running: "bounce" | "upload" | null;
  /** The locally downloaded bounce's name before any opt-in upload. */
  downloadedName: string | null;
  /** What the track now calls the bounce, for the link back to it. */
  uploadedName: string | null;
  /** Whether adding the bounce to its track is on offer. */
  canUpload: boolean;
};

/**
 * What the Bounce section shows for each point in a bounce's life. The
 * render prints the version's waveform left to right as it goes; the encode
 * holds the finished print until the file downloads locally; a downloaded
 * bounce names the file and offers to add it to the track; uploading tracks
 * progress and a finished upload links the version or attachment it became.
 */
export function bounceView(
  status: BounceState | null,
  bypass = false
): BounceView {
  const idle: Omit<BounceView, "caption"> = {
    printed: 0,
    failed: false,
    warning: false,
    running: null,
    downloadedName: null,
    uploadedName: null,
    canUpload: false,
  };
  if (!status) {
    return bypass
      ? {
          ...idle,
          caption: "The Lab is off. Turn it on to download with its effects.",
          warning: true,
        }
      : { ...idle, caption: "What you hear now, as a file" };
  }
  switch (status.phase) {
    case "rendering":
      return {
        ...idle,
        caption: `Rendering ${Math.round(status.fraction * 100)}%`,
        printed: status.fraction,
        running: "bounce",
      };
    case "encoding":
      return { ...idle, caption: "Encoding", printed: 1, running: "bounce" };
    case "downloaded":
      return {
        ...idle,
        caption: "Downloaded",
        printed: 1,
        downloadedName: status.name,
        canUpload: status.canUpload,
      };
    case "uploading":
      return {
        ...idle,
        caption: `Uploading ${Math.round(status.fraction * 100)}%`,
        printed: 1,
        running: "upload",
        canUpload: true,
      };
    case "done":
      return {
        ...idle,
        caption:
          status.version === null
            ? "Added as an attachment"
            : "Added as a version",
        printed: 1,
        uploadedName:
          status.version === null
            ? status.name
            : `v${status.version} ${status.name}`,
      };
    case "failed":
      return {
        ...idle,
        caption: status.reason,
        printed: status.canUpload ? 1 : 0,
        failed: true,
        canUpload: Boolean(status.canUpload),
      };
  }
}
