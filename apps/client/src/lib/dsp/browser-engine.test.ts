import { afterEach, describe, expect, it } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { waitFor } from "@workspace/test/wait-for";
import type { LabStatus } from "@/components/music-player/player-engine";
import { createBrowserEngine } from "./browser-engine";
import { LabUnavailable as LabUnavailableFromEngine } from "./lab-engine";
import { LabUnavailable } from "./lab-error";

describe("browser-engine", () => {
  afterEach(() => {
    unstubAllGlobals();
  });

  it("shares a single LabUnavailable class identity across lab-error and lab-engine", () => {
    const err = new LabUnavailable("Audio could not start here", true);
    expect(LabUnavailableFromEngine).toBe(LabUnavailable);
    expect(err instanceof LabUnavailableFromEngine).toBe(true);
    expect(err.reason).toBe("Audio could not start here");
    expect(err.retryable).toBe(true);
  });

  it("creates the engine synchronously and classifies LabUnavailable when audio output cannot open", async () => {
    stubGlobal("AudioContext", undefined);
    const statuses: LabStatus[] = [];
    const engine = createBrowserEngine({
      play: () => {},
      pause: () => {},
      ended: () => {},
      duration: () => {},
      error: () => {},
      labState: (status) => statuses.push(status),
    });

    engine.load({ src: "https://example.test/track.mp3", assetId: 1 });
    engine.lab.engage();

    await waitFor(() => {
      expect(statuses).toContainEqual({
        phase: "unavailable",
        reason: "Audio could not start here",
        retryable: false,
      });
    });

    engine.destroy();
  });
});
