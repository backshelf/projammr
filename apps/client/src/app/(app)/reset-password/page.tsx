import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { AskForResetLink, withNext } from "@/components/auth/password-recovery";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { AppLink } from "@/components/navigation/AppLink";
import { nextPath, signInUrlFor } from "@/lib/next-path";
import { paramString, type RawSearchParams } from "@/lib/oauth-query";
import { resetTokenStands } from "@/lib/reset-token";
import { cachedInstance } from "@/lib/server-data";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Reset password" };

/**
 * Reachable in both mail modes: an admin-issued link (`POST
 * /admin/users/:id/reset-link`) and a mailed one both land here with the
 * token as a query parameter, never in the path. The token is looked at
 * first, so a link that has been used says so in place of a form that could
 * only fail. `next` is the page the reset was asked from.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const [sp, instanceRead] = await Promise.all([
    searchParams,
    cachedInstance(),
  ]);
  const token = paramString(sp.token);
  const next = nextPath(paramString(sp.next));
  const signInHref = next === "/" ? "/sign-in" : signInUrlFor(next);
  const instance = isActionError(instanceRead) ? undefined : instanceRead;

  if (!token || !(await resetTokenStands(token))) {
    const mailed = instance?.emailEnabled ?? true;
    return (
      <CenteredPageShell
        title="This link no longer works"
        body={
          mailed
            ? "It has been used, or it ran out. Sign in, or ask for a new one."
            : "It has been used, or it ran out."
        }
      >
        <div className="flex w-full max-w-sm flex-col gap-4 text-center">
          <Button asChild>
            <AppLink href={signInHref}>Sign in</AppLink>
          </Button>
          {mailed ? (
            <Button asChild variant="ghost">
              <AppLink href={withNext("/forgot-password", next)}>
                Send a new link
              </AppLink>
            </Button>
          ) : (
            <p className="text-small text-ink-soft">
              <AskForResetLink />
            </p>
          )}
        </div>
      </CenteredPageShell>
    );
  }

  return (
    <CenteredPageShell
      title="Reset your password"
      body="Choose a new password for your account."
    >
      <ResetPasswordForm
        token={token}
        signInHref={signInHref}
        passwordRule={instance}
      />
    </CenteredPageShell>
  );
}
