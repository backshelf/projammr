import { useEffect, useId, useState, type JSX, type SubmitEvent } from "react";
import { Check, Copy as CopyIcon } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Field, FieldLabel } from "@workspace/ui/components/field";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { Auth, Platform } from "../ipc";
import { PanelHead } from "../panel-head";
import { PanelInput } from "../panel-input";
import { platformMeta, usePlatform } from "../platform";
import { useFocusTarget } from "../focus-target";
import { describeFailure, useCommand } from "../use-command";

/** What the head says of each state before the person is signed in; the waiting state speaks in the body. */
function ledeOf(auth: Auth, platform: Platform): string | null {
  switch (auth.state) {
    case "signed-out":
      return "Not signed in.";
    case "revoked":
      return `Signed out of ${auth.host ?? "the instance"}. Sign in to keep pushing.`;
    case "keychain-locked":
      return `dit can't read its sign-in from ${platformMeta(platform).credentialStoreInSentence}.`;
    case "signing-in":
    case "signed-in":
      return null;
  }
}

/**
 * Every state before the machine is signed in: the instance address and Sign in, the device grant's wait with its
 * code and Open again, and the two reasons a sign-in that existed is gone. Approval happens in the browser; this
 * screen never sees a credential.
 */
export function SignIn({
  auth,
  platform,
}: {
  auth: Auth;
  platform?: Platform;
}): JSX.Element {
  const hostPlatform = usePlatform();
  const resolvedPlatform = platform ?? hostPlatform;

  return (
    <div className="flex flex-col gap-4">
      <PanelHead
        title="Sign in"
        lede={ledeOf(auth, resolvedPlatform)}
        signedIn={false}
      />
      {auth.state === "signing-in" ? (
        <Waiting auth={auth} />
      ) : auth.state === "keychain-locked" ? (
        <KeychainLocked auth={auth} platform={resolvedPlatform} />
      ) : (
        <InstanceForm auth={auth} />
      )}
    </div>
  );
}

function KeychainLocked({
  auth,
  platform,
}: {
  auth: Auth;
  platform: Platform;
}): JSX.Element {
  const [showForm, setShowForm] = useState(false);
  const focusTarget = useFocusTarget();
  const { run, pending, error } = useCommand();
  const credentialStore = platformMeta(platform).credentialStoreInSentence;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-small text-pretty text-ink-soft">
        Unlock {credentialStore}, then try again to resume syncing without
        signing in again.
      </p>
      <ErrorLine error={error} />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="lg"
          ref={focusTarget}
          disabled={pending}
          onClick={() => void run(() => call("retry_auth"))}
        >
          {pending ? "Trying again\u2026" : "Try again"}
        </Button>
        <Button
          type="button"
          size="lg"
          variant="ghost"
          disabled={pending}
          aria-expanded={showForm}
          onClick={() => setShowForm((open) => !open)}
        >
          Sign in again
        </Button>
      </div>
      {showForm && (
        <div className="border-t border-rule pt-4">
          <InstanceForm auth={auth} />
        </div>
      )}
    </div>
  );
}

function InstanceForm({ auth }: { auth: Auth }): JSX.Element {
  const id = useId();
  const [host, setHost] = useState(auth.host ?? "");
  const focusTarget = useFocusTarget();
  const { run, pending, error } = useCommand();

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = host.trim();
    void run(() => call("sign_in", { host: trimmed === "" ? null : trimmed }));
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor={id}>Instance</FieldLabel>
        <PanelInput
          id={id}
          value={host}
          onChange={(event) => setHost(event.target.value)}
          placeholder="https://projammr.example"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          ref={focusTarget}
          className="font-mono text-small"
        />
      </Field>
      <ErrorLine error={error} />
      <Button type="submit" size="lg" disabled={pending} className="self-start">
        Sign in
      </Button>
    </form>
  );
}

function Waiting({ auth }: { auth: Auth }): JSX.Element {
  const { run, pending, error } = useCommand();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyCode(): Promise<void> {
    const code = auth.pending?.userCode;
    if (!code) return;
    setCopyError(null);
    const writeText = navigator.clipboard?.writeText;
    if (typeof writeText !== "function") {
      setCopied(false);
      setCopyError("Could not copy the code to the clipboard.");
      return;
    }
    try {
      await writeText.call(navigator.clipboard, code);
      setCopied(true);
    } catch (reason) {
      setCopied(false);
      setCopyError(describeFailure(reason));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-ink">
        Approve this computer in your browser.
      </p>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <p className="font-mono text-subtitle/none tracking-[0.12em] text-ink">
            <span className="sr-only">Code: </span>
            <span>{auth.pending?.userCode}</span>
          </p>
          <Button
            variant="ghost"
            disabled={!auth.pending?.userCode}
            onClick={() => void copyCode()}
          >
            {copied ? (
              <>
                <Check aria-hidden className="size-3.5 text-art" />
                Copied
              </>
            ) : (
              <>
                <CopyIcon aria-hidden className="size-3.5" />
                Copy code
              </>
            )}
          </Button>
          <span role="status" aria-live="polite" className="sr-only">
            {copied ? "Code copied to clipboard." : ""}
          </span>
        </div>
        <p className="truncate text-micro text-ink-soft">
          {auth.pending?.verificationUri}
        </p>
      </div>
      <ErrorLine error={error ?? copyError} />
      <div className="flex items-center gap-2">
        <Button
          size="lg"
          variant="outline"
          disabled={pending}
          onClick={() => void run(() => call("sign_in", { host: auth.host }))}
        >
          Open again
        </Button>
        <Button
          size="lg"
          variant="ghost"
          disabled={pending}
          onClick={() => void run(() => call("cancel_sign_in"))}
        >
          Cancel
        </Button>
      </div>
      <p role="status" className="text-small text-ink-soft">
        {"Waiting for approval\u2026"}
      </p>
    </div>
  );
}
