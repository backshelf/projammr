import type { Instance } from "@workspace/api/api";
import type { LoginRecovery } from "@workspace/ui/components/forms/login-card";
import { DOCS } from "@workspace/ui/lib/site";

/** The `/forgot-password` or `/reset-password` URL that keeps `next`, the page to come back to. */
export const withNext = (path: string, next: string): string =>
  next === "/" ? path : `${path}?${new URLSearchParams({ next })}`;

/**
 * What a sign-in form offers someone who has forgotten their password: a
 * mailed link where the instance sends mail, else who can make one, the
 * instance's only admin included. `next` is the page they were signing in
 * for, which a reset returns them to. Nothing when the instance could not be
 * read.
 */
export function passwordRecovery(
  instance: Pick<Instance, "emailEnabled"> | undefined,
  next = "/"
): LoginRecovery | undefined {
  if (instance === undefined) return undefined;
  if (instance.emailEnabled) {
    return { kind: "link", href: withNext("/forgot-password", next) };
  }
  return {
    kind: "message",
    text: (
      <>
        Forgot it? <AskForResetLink />
      </>
    ),
  };
}

/** Who can make a reset link on an instance that cannot mail one. */
export function AskForResetLink() {
  return (
    <>
      Ask your instance admin for a reset link. If that’s you,{" "}
      <a
        href={DOCS.resetLink}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-4 motion-ink hover:text-ink"
      >
        make one on the server
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      .
    </>
  );
}
