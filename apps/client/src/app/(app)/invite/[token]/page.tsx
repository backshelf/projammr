import { getInvitePreview } from "@/actions/members";
import InviteFlow from "@/components/auth/InviteFlow";
import { passwordRecovery } from "@/components/auth/password-recovery";
import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { SignInPrompt } from "@/components/auth/SignInPrompt";
import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { AppLink } from "@/components/navigation/AppLink";
import { cachedInstance } from "@/lib/server-data";
import { getCachedSession, sessionUser } from "@/lib/session";
import { signInUrlFor } from "@/lib/next-path";
import { ROLE_CAN } from "@/lib/roles";
import { hrefFromParsedRoute, PROJECTS_HREF } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cache, Suspense } from "react";

type Props = {
  params: Promise<{ token: string }>;
};

/** The metadata and the page both need the preview; this is one request's
 *  worth of it rather than two. */
const loadInvitePreview = cache(getInvitePreview);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const preview = await loadInvitePreview(token);
  return {
    title: isActionError(preview)
      ? "Project invite"
      : `Invite to ${preview.projectName}`,
  };
}

const ROLE_LABEL: Record<string, string> = {
  owner: "an owner",
  admin: "an admin",
  editor: "an editor",
  viewer: "a viewer",
};

export default async function InvitePage({ params }: Props) {
  const { token } = await params;
  const [session, preview, instance] = await Promise.all([
    getCachedSession(),
    loadInvitePreview(token),
    cachedInstance(),
  ]);
  const signedIn = session.kind === "member";
  const invitePath = `/invite/${token}`;
  const signedInEmail = signedIn ? sessionUser(session)?.email : undefined;
  const topStrip = signedIn ? (
    <Suspense fallback={<TopStripFallback />}>
      <TopStrip back />
    </Suspense>
  ) : undefined;
  const wayOn = (
    <Button asChild className="phone:min-h-11">
      {signedIn ? (
        <AppLink href={PROJECTS_HREF}>Back to projects</AppLink>
      ) : (
        <AppLink href={signInUrlFor(`/invite/${token}`)}>Sign in</AppLink>
      )}
    </Button>
  );

  if (isActionError(preview)) {
    // An instance that keeps invite links to accounts answers a signed-out
    // caller 401: the ordinary sign-in card is the way in.
    if (preview.status === 401) return <SignInPrompt next={invitePath} />;
    return (
      <CenteredPageShell
        title="This invite link isn't valid"
        body="It may have been revoked, or the link is incomplete. Ask whoever invited you to send a new one."
        topStrip={topStrip}
      >
        {wayOn}
      </CenteredPageShell>
    );
  }

  if (preview.memberOf !== null && (preview.accepted || preview.expired)) {
    redirect(hrefFromParsedRoute({ kind: "project" }, preview.memberOf));
  }

  if (preview.accepted) {
    return (
      <CenteredPageShell
        title="This invite has already been used"
        body={`The invite to ${preview.projectName} was already accepted. ${signedIn ? "If that wasn't you, ask for a new one." : "If that was you, sign in to open the project."}`}
        topStrip={topStrip}
      >
        {wayOn}
      </CenteredPageShell>
    );
  }

  if (preview.expired) {
    return (
      <CenteredPageShell
        title="This invite has expired"
        body={`The invite to ${preview.projectName} is no longer valid. Ask ${preview.invitedByName ?? "whoever invited you"} to send a fresh one.`}
        topStrip={topStrip}
      >
        {wayOn}
      </CenteredPageShell>
    );
  }

  const inviter = preview.invitedByName ?? "Someone";
  const role = ROLE_LABEL[preview.role] ?? `a ${preview.role}`;
  const emailMismatch =
    signedIn &&
    Boolean(signedInEmail) &&
    signedInEmail!.trim().toLowerCase() !== preview.email.trim().toLowerCase();

  return (
    <CenteredPageShell
      title={`Join ${preview.projectName}`}
      body={`${inviter} invited you to ${preview.projectName} as ${role}.${emailMismatch ? "" : ` You can ${ROLE_CAN[preview.role]}.`}${signedIn && !emailMismatch ? " Accept to join." : ""}`}
      topStrip={topStrip}
    >
      <InviteFlow
        token={token}
        email={preview.email}
        signedIn={signedIn}
        signedInEmail={signedInEmail}
        passwordRule={isActionError(instance) ? undefined : instance}
        recovery={passwordRecovery(
          isActionError(instance) ? undefined : instance,
          invitePath
        )}
      />
    </CenteredPageShell>
  );
}
