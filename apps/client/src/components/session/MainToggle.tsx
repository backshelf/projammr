"use client";

import { setSessionMain } from "@/actions/sessions";
import { IconButton } from "@workspace/ui/components/icon-button";
import { RailLabel } from "@workspace/ui/components/layout/rail";
import { Star, StarFilled } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { useOptimistic, useRef, useTransition } from "react";
import { toast } from "sonner";

interface MainToggleProps {
  sessionId: number;
  isMain: boolean;
  /** Viewers see the star as a static glyph; the server refuses their writes. */
  canEdit: boolean;
}

export default function MainToggle({
  sessionId,
  isMain,
  canEdit,
}: MainToggleProps) {
  const [main, setMain] = useOptimistic(isMain);
  const [pending, startTransition] = useTransition();
  const pendingRef = useRef(false);

  const toggle = (next: boolean) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    startTransition(async () => {
      try {
        setMain(next);
        const result = await setSessionMain(sessionId, next);
        if (isActionError(result)) {
          toast.error(`Failed to update: ${result.error}`);
          return;
        }
      } finally {
        pendingRef.current = false;
      }
    });
  };

  return (
    <div>
      <RailLabel
        action={
          canEdit ? (
            <IconButton
              variant="icon"
              size="touch"
              aria-pressed={main}
              aria-label="Main session"
              disabled={pending}
              onClick={() => toggle(!main)}
            >
              {main ? (
                <StarFilled className="text-ink" />
              ) : (
                <Star className="text-ink-soft" />
              )}
            </IconButton>
          ) : (
            <span aria-hidden className="text-ink-soft">
              {main ? (
                <StarFilled className="size-4 text-ink" />
              ) : (
                <Star className="size-4" />
              )}
            </span>
          )
        }
      >
        MAIN
      </RailLabel>
      <p className="text-small text-ink-soft">
        The session that carries this track&apos;s work.
      </p>
    </div>
  );
}
