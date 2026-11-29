import type { ReactElement } from "react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

import type { BackfillView } from "../backfill-ipc";
import type { Platform } from "../ipc";
import { PlatformProvider } from "../platform";
import { BackfillWindow } from "./window";

/** The window on `view` with the providers the window's entry gives it. */
export function WindowOf({
  view,
  platform = "macos",
}: {
  view: BackfillView;
  platform?: Platform;
}): ReactElement {
  return (
    <MotionProvider>
      <PlatformProvider value={platform}>
        <BackfillWindow view={view} />
      </PlatformProvider>
    </MotionProvider>
  );
}
