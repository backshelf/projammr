"use client";

import { signOut } from "@/lib/sign-out";
import { Button } from "@workspace/ui/components/button";
import { FieldError } from "@workspace/ui/components/field";
import { Input } from "@workspace/ui/components/input";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

const FAILED = "Could not save your name. Try again.";

const QUIET_ACTION =
  "cursor-pointer underline underline-offset-4 motion-ink hover:text-ink coarse:min-h-11";

/**
 * Whose name a comment goes under. A guest's is only what they typed, so it can
 * be corrected here, and dropped by someone else on the same computer; an
 * account's is its own, so it is only named.
 */
export function ShareIdentity({
  name,
  isGuest,
  onArt = false,
}: {
  name: string;
  isGuest: boolean;
  onArt?: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const next = draft?.trim();
    if (!next) {
      setError("Enter a display name");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { authClient } = await import("@workspace/api/lib/auth-client");
      const result = await authClient.updateUser({ name: next });
      if (result.error) {
        setError(result.error.message ?? FAILED);
        return;
      }
      setDraft(null);
      router.refresh();
    } catch {
      setError(FAILED);
    } finally {
      setSaving(false);
    }
  };

  if (draft !== null) {
    return (
      <form onSubmit={save} className="mb-3 flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            aria-label="Your name"
            value={draft}
            aria-invalid={error !== null || undefined}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDraft(null);
            }}
            className="h-9 min-w-0 flex-1"
          />
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Saving…" : "Save name"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setDraft(null)}
          >
            Cancel
          </Button>
        </div>
        {error !== null && <FieldError>{error}</FieldError>}
      </form>
    );
  }

  return (
    <p
      className={cn(
        "mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-ink-soft",
        onArt && "on-art-soft"
      )}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        Commenting as <strong className="font-medium text-ink">{name}</strong>
      </span>
      {isGuest && (
        <>
          <button
            type="button"
            className={QUIET_ACTION}
            onClick={() => {
              setError(null);
              setDraft(name);
            }}
          >
            Change name
          </button>
          <button
            type="button"
            className={QUIET_ACTION}
            onClick={() => void signOut()}
          >
            Not you?
          </button>
        </>
      )}
    </p>
  );
}
