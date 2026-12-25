"use client";

import {
  toggleStrip,
  type StripId,
} from "@/components/track-audio/strip-legend";
import { useVisualsPolicy } from "@/lib/policies/provider";
import { useUserSettingsWrite } from "@/lib/settings/provider";
import { toastRefusedWrite } from "@/lib/settings/refusal";
import { useCallback, useState } from "react";

/** What Analysis draws for someone who has not picked a strip. */
const FIRST_LOOK: readonly StripId[] = ["loudness"];

/**
 * The strips shown under the track page's waveform, read by
 * `TrackAudioSection` and handed down to `MeasureStack`: the visuals policy's
 * `strips`, whose unknown ids the policy has already dropped. Toggling a pill
 * or clearing strips on phone writes the viewer's strips setting, which every
 * track page follows at once. `look` is for opening Analysis: with no strip
 * chosen it draws loudness on this page alone, so the panel is never empty and
 * the next page still starts closed; the first pill pressed is what is kept.
 */
export function useSelectedStrips(): {
  strips: readonly StripId[];
  toggle: (id: StripId) => void;
  clear: () => void;
  look: () => void;
} {
  const { strips: chosen } = useVisualsPolicy();
  const [looking, setLooking] = useState(false);
  const strips = looking && chosen.length === 0 ? FIRST_LOOK : chosen;
  const write = useUserSettingsWrite();

  const toggle = useCallback(
    (id: StripId) => {
      setLooking(false);
      write({ "visuals.strips": toggleStrip(strips, id) }).catch(
        toastRefusedWrite
      );
    },
    [strips, write]
  );

  const clear = useCallback(() => {
    setLooking(false);
    write({ "visuals.strips": [] }).catch(toastRefusedWrite);
  }, [write]);

  const look = useCallback(() => setLooking(true), []);

  return { strips, toggle, clear, look };
}
