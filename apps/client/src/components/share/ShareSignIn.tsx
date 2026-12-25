"use client";

import type { LoginRecovery } from "@workspace/ui/components/forms/login-card";
import { cn } from "@workspace/ui/lib/utils";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Loaded only when the prompt renders: its forms carry zod and react-hook-form,
 * which a reader who already holds a session never needs.
 */
const GuestForm = dynamic(() =>
  import("@workspace/ui/components/forms/guest-card").then(
    (mod) => mod.GuestForm
  )
);

const LoginForm = dynamic(() =>
  import("@workspace/ui/components/forms/login-card").then(
    (mod) => mod.LoginForm
  )
);

/**
 * The one thing a share page asks for: a name to put on a comment. Reading and
 * listening need no account at all, so this stands in for the composer as a
 * single inline name row — with a quiet member sign-in toggle underneath.
 *
 * A successful submission refreshes the route so the server-rendered session
 * the page was built with catches up.
 */
export function ShareSignIn({
  onArt = false,
  recovery,
}: {
  onArt?: boolean;
  /** What a member who has forgotten their password can do, coming back here after. */
  recovery?: LoginRecovery;
} = {}) {
  const router = useRouter();
  const [showSignIn, setShowSignIn] = useState(false);

  const handleSuccess = () => {
    router.refresh();
  };

  return (
    <div className={"mt-3"}>
      <GuestForm layout={"inline"} onSuccess={handleSuccess} />
      <p
        className={cn("mt-3 text-micro text-ink-soft", onArt && "on-art-soft")}
      >
        Have an account?{" "}
        <button
          type={"button"}
          onClick={() => setShowSignIn((open) => !open)}
          aria-expanded={showSignIn}
          className={
            "cursor-pointer underline underline-offset-4 motion-ink hover:text-ink"
          }
        >
          {showSignIn ? "Hide sign in" : "Sign in"}
        </button>
      </p>
      {showSignIn && (
        <div className={"mt-4 max-w-sm"}>
          <LoginForm onSuccess={handleSuccess} recovery={recovery} />
        </div>
      )}
    </div>
  );
}
