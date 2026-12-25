"use client";

import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { browserApi } from "@/lib/browser-api";
import {
  isActionError,
  toActionOutcome,
} from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Spinner } from "@workspace/ui/components/spinner";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

/**
 * What a share link with a password shows until it is given. It says nothing
 * of what is behind it: the API has told this page only that it is locked.
 */
export function ShareUnlock({ token }: { token: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const unlock = (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError("Enter the password you were given");
      return;
    }
    startTransition(async () => {
      setError(null);
      try {
        const result = await toActionOutcome(
          // From the browser, whose cookie the answer sets.
          await browserApi.POST("/api/share/{token}/unlock", {
            params: { path: { token } },
            body: { password },
          }),
          "Could not open this link",
          { unlocked: true } as const,
          {
            messages: {
              403: "That password isn't right. Check it with whoever sent the link.",
              429: "Too many tries. Wait a minute, then try again.",
            },
          }
        );
        // A link turned off or expired since says so itself once re-read.
        const gone =
          isActionError(result) &&
          (result.status === 404 || result.status === 410);
        if (isActionError(result) && !gone) {
          setError(result.error);
          return;
        }
        router.refresh();
      } catch {
        setError("Could not reach the server. Try again.");
      }
    });
  };

  return (
    <CenteredPageShell
      title="This link needs a password"
      body="Whoever sent you the link can tell you what it is."
    >
      <form
        onSubmit={unlock}
        className="flex w-full flex-col gap-3 text-left"
        noValidate
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="share-password">Password</Label>
          <Input
            id="share-password"
            type="password"
            autoComplete="off"
            maxLength={128}
            value={password}
            aria-invalid={error !== null || undefined}
            aria-describedby={error === null ? undefined : "share-unlock-error"}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error !== null && (
            <FieldError id="share-unlock-error">{error}</FieldError>
          )}
        </div>
        <Button type="submit" disabled={pending} className="coarse:min-h-11">
          {pending && <Spinner aria-hidden />}
          {pending ? "Opening…" : "Open"}
        </Button>
      </form>
    </CenteredPageShell>
  );
}
