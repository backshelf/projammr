import type { JSX } from "react";
import { AlertTriangle } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Kbd } from "@workspace/ui/components/kbd";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import { useFocusTarget } from "../focus-target";
import type { Auth, PushState } from "../ipc";
import { usePanelActions } from "../panel-actions";
import { PanelHead } from "../panel-head";
import { useCommand } from "../use-command";

/** Warning line when repositories have unsynced work or a push is currently running. */
function pendingPushWarning(push: PushState): string | null {
  if (push.pending > 0) {
    const noun =
      push.pending === 1 ? "1 repo has" : `${push.pending} repos have`;
    return `${noun} changes waiting to push. Signing out stops background sync until you sign in again.`;
  }
  if (push.state === "pushing") {
    return "A push is in progress. Signing out stops background sync until you sign in again.";
  }
  return null;
}

/**
 * In-panel confirmation before signing out of this computer: explains what stops, warns about waiting pushes,
 * and keeps sync uninterrupted if cancelled or dismissed with Esc.
 */
export function SignOut({
  auth,
  push,
  blocking = false,
}: {
  auth: Auth;
  push: PushState;
  /** True when a blocking screen sits underneath, hiding unreachable navigation items in the menu. */
  blocking?: boolean;
}): JSX.Element {
  const { go, back } = usePanelActions();
  const focusTarget = useFocusTarget();
  const { run, pending, error } = useCommand();
  const warning = pendingPushWarning(push);

  async function confirmSignOut(): Promise<void> {
    const ok = await run(() => call("sign_out"));
    if (ok) go("home");
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <PanelHead title="Sign out" back blocking={blocking} />
        {auth.host && (
          <p
            title={auth.host}
            className="truncate pl-7 font-mono text-micro text-ink-soft"
          >
            {auth.host}
          </p>
        )}
        {warning && (
          <div
            role="status"
            className="mt-1 flex items-start gap-2 text-small text-pretty text-warn"
          >
            <AlertTriangle
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-warn"
            />
            <p>{warning}</p>
          </div>
        )}
      </div>

      <div className="border-t border-rule pt-4">
        <ul className="flex flex-col gap-2 text-small text-pretty text-ink-soft">
          <li className="flex items-start gap-2">
            <span aria-hidden className="text-ink-faint select-none">
              •
            </span>
            <span>
              Background pushing stops for all tracked Ableton folders.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span aria-hidden className="text-ink-faint select-none">
              •
            </span>
            <span>
              This computer is removed from your account&apos;s machines on the
              instance.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span aria-hidden className="text-ink-faint select-none">
              •
            </span>
            <span>The shared dit command-line tool is also signed out.</span>
          </li>
        </ul>
      </div>

      <ErrorLine error={error} />

      <div className="flex items-center justify-between gap-2 border-t border-rule pt-3">
        <Button
          type="button"
          size="lg"
          variant="ghost"
          ref={focusTarget}
          aria-keyshortcuts="Escape"
          disabled={pending}
          onClick={back}
        >
          Cancel
          <Kbd aria-hidden className="text-ink-soft">
            Esc
          </Kbd>
        </Button>
        <Button
          type="button"
          size="lg"
          variant="destructive"
          disabled={pending}
          onClick={() => void confirmSignOut()}
        >
          {pending ? "Signing out\u2026" : "Sign out"}
        </Button>
      </div>
    </div>
  );
}
