import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { SignInPrompt } from "@/components/auth/SignInPrompt";
import { cachedBrand } from "@/lib/brand";
import { landingHref } from "@/lib/landing";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { withoutArchived } from "@/lib/archived";
import { cachedMyProjects } from "@/lib/server-data";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { getCachedSession, isSignedOut } from "@/lib/session";
import { isActionError } from "@workspace/api/lib/action-result";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export async function generateMetadata(): Promise<Metadata> {
  const session = await getCachedSession();
  return { title: isSignedOut(session) ? "Sign in" : "Projects" };
}

export default async function Page() {
  const [session, cookieStore] = await Promise.all([
    getCachedSession(),
    cookies(),
  ]);

  // A session the API could not answer for is not a signed-out one: offering
  // the sign-in form here would invite a reader to sign in again over the same
  // failing API, and read as having been logged out.
  if (session.kind === "unavailable") {
    const brand = await cachedBrand();
    return (
      <CenteredPageShell
        title={`Can't reach ${brand.name}`}
        body="The server didn't answer. Your session is still there — try again in a moment."
      />
    );
  }

  if (isSignedOut(session)) {
    return <SignInPrompt />;
  }

  const cookieValue = cookieStore.get("currentProject")?.value;
  const cookieProjectId = cookieValue ? Number(cookieValue) : null;

  const [projectsResult, settings] = await Promise.all([
    cachedMyProjects(),
    cachedEffectiveSettings(),
  ]);
  if (isActionError(projectsResult)) {
    redirectIfUnauthorized(projectsResult);
  }
  const projects = isActionError(projectsResult)
    ? []
    : withoutArchived(projectsResult);

  redirect(
    landingHref({
      landing: settings.values["navigation.landing"],
      defaultProject: settings.values["navigation.defaultProject"],
      cookieProjectId,
      projects,
    })
  );
}
