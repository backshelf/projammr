import {
  createAudioEngine,
  type AudioEngine,
  type AudioEngineEvents,
} from "@/components/music-player/player-engine";
import { createAudioOutput } from "@/lib/dsp/audio-output";
import { createHybridEngine } from "@/lib/dsp/hybrid-engine";
import { LabUnavailable } from "@/lib/dsp/lab-error";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";

/**
 * The player's engine in a browser: the hybrid over the audio element and
 * the Lab, both routed (when they are) through one shared output.
 */
export function createBrowserEngine(events: AudioEngineEvents): AudioEngine {
  const output = createAudioOutput();
  return createHybridEngine(events, {
    createPlain: (plainEvents) => createAudioEngine(plainEvents, output),
    async createLab(labEvents) {
      const opened = await output.open();
      if (!opened) throw new LabUnavailable("Audio could not start here");
      const [{ createLabEngine }, { requestLabCopy }] = await Promise.all([
        import("@/lib/dsp/lab-engine"),
        import("@/lib/dsp/lab-copy"),
      ]);
      return createLabEngine(opened, labEvents, {
        fetch: (input, init) => fetch(input, init),
        coarse: isCoarsePointer,
        requestCopy: requestLabCopy,
      });
    },
    suspend: () => output.suspend(),
    destroy: () => output.close(),
  });
}
