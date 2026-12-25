"use client";

import { usePins, type PinTarget } from "@/components/pins/PinsProvider";
import { PinFilled } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";

/** Pins the page's track or collection to the viewer's own sidebar and palette. */
export function PinButton(target: PinTarget) {
  const pins = usePins();
  if (!pins) return null;
  const pinned = pins.isPinned(target);

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="border-rule-strong bg-glass text-ink backdrop-blur-sm"
      title={
        pinned
          ? "Take it off the top of your sidebar"
          : "Keep it at the top of your sidebar"
      }
      onClick={() => pins.togglePin(target)}
    >
      <PinFilled data-icon="inline-start" />
      {pinned ? "Unpin" : "Pin"}
    </Button>
  );
}
