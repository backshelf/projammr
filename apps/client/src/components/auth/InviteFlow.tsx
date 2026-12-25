"use client";

import { acceptInvite } from "@/actions/members";
import { AppLink } from "@/components/navigation/AppLink";
import { signOut } from "@/lib/sign-out";
import { hrefFromParsedRoute, PROJECTS_HREF } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { AuthCard } from "@workspace/ui/components/forms/auth-card";
import type { LoginRecovery } from "@workspace/ui/components/forms/login-card";
import type { PasswordRule } from "@workspace/ui/lib/password-rule";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

export default function InviteFlow({
  token,
  email,
  signedIn,
  signedInEmail,
  passwordRule,
  recovery,
}: {
  token: string;
  /** The address the invite was sent to; accepting requires an account
   *  holding it, so the signed-out forms carry it read-only. */
  email: string;
  signedIn: boolean;
  /** The signed-in member's email, used to detect wrong-account mismatches
   *  before attempting to accept the invite. */
  signedInEmail?: string;
  /** The instance's password rule, for the register form; absent when the
   *  instance could not be read. */
  passwordRule?: PasswordRule;
  /** What someone who has forgotten their password can do, coming back here after. */
  recovery?: LoginRecovery;
}) {
  const router = useRouter();
  const [authed, setAuthed] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  const isSignedIn = signedIn || authed;
  const emailMismatch =
    signedIn &&
    Boolean(signedInEmail) &&
    signedInEmail!.trim().toLowerCase() !== email.trim().toLowerCase();

  const handleAccept = async () => {
    setAccepting(true);
    setAcceptError(null);
    try {
      const result = await acceptInvite(token);
      if (isActionError(result)) {
        setAccepting(false);
        setAcceptError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success("You've joined the project");
      router.replace(
        hrefFromParsedRoute({ kind: "project" }, result.projectId)
      );
      router.refresh();
    } catch {
      const message = "Couldn't accept invite. Please try again.";
      setAccepting(false);
      setAcceptError(message);
      toast.error(message);
    }
  };

  const handleAuthSuccess = () => {
    setAuthed(true);
    void handleAccept();
  };

  const handleSwitchAccount = async () => {
    setSwitching(true);
    try {
      await signOut();
    } catch {
      setSwitching(false);
      toast.error("Couldn't sign out. Please try again.");
    }
  };

  if (!isSignedIn) {
    return (
      <AuthCard
        description={`Register with ${email}, or sign in if you already have an account.`}
        onSuccess={handleAuthSuccess}
      >
        <AuthCard.Register
          defaultEmail={email}
          lockEmail
          passwordRule={passwordRule}
        />
        <AuthCard.SignIn defaultEmail={email} lockEmail recovery={recovery} />
      </AuthCard>
    );
  }

  if (emailMismatch) {
    return (
      <Card className="w-full max-w-sm py-0">
        <CardContent className="flex flex-col gap-5 p-6 text-left">
          <div className="border-l-2 border-warn py-0.5 pl-3.5">
            <p className="text-body text-ink">
              This invite is for{" "}
              <span className="font-mono text-small text-ink">{email}</span>,
              but you are signed in as{" "}
              <span className="font-mono text-small text-ink">
                {signedInEmail}
              </span>
              .
            </p>
          </div>
          <dl className="space-y-3 border-y border-rule py-4">
            <div className="flex items-center justify-between gap-4">
              <dt className="shrink-0 font-sub text-micro tracking-[0.1em] text-ink-soft uppercase">
                Signed in as
              </dt>
              <dd className="truncate font-mono text-small text-ink">
                {signedInEmail}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="shrink-0 font-sub text-micro tracking-[0.1em] text-ink-soft uppercase">
                Invited as
              </dt>
              <dd className="truncate font-mono text-small text-ink">
                {email}
              </dd>
            </div>
          </dl>
          <div className="flex flex-col gap-3">
            <Button
              type="button"
              size="lg"
              onClick={handleSwitchAccount}
              disabled={switching}
              className="h-auto min-h-9 w-full [overflow-wrap:anywhere] whitespace-normal phone:min-h-11"
            >
              {switching ? "Signing out..." : `Sign out and use ${email}`}
            </Button>
            <Button asChild variant="ghost" className="w-full phone:min-h-11">
              <AppLink href={PROJECTS_HREF}>Back to projects</AppLink>
            </Button>
            <p className="text-center text-small text-ink-soft">
              You will stay on this invite link and join automatically after
              signing in.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-sm">
      <CardContent className="flex flex-col gap-4 pt-6">
        {acceptError && (
          <p role="alert" className="text-left text-small text-danger">
            {acceptError}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button
            onClick={handleAccept}
            disabled={accepting}
            className="w-full phone:min-h-11"
          >
            {accepting ? "Joining..." : "Accept invite"}
          </Button>
          <Button asChild variant="ghost" className="w-full phone:min-h-11">
            <AppLink href={PROJECTS_HREF}>Back to projects</AppLink>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
