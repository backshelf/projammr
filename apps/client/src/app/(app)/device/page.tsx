import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { DeviceApproval } from "@/components/auth/DeviceApproval";
import { DitSetup } from "@/components/dit/DitSetup";
import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { DocsLink } from "@/components/navigation/DocsLink";
import { signInUrlFor } from "@/lib/next-path";
import {
  paramString,
  searchParamsToQueryString,
  type RawSearchParams,
} from "@/lib/oauth-query";
import { getCachedSession, isSignedOut } from "@/lib/session";
import { DOCS } from "@workspace/ui/lib/site";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Connect dit" };

/**
 * Signing dit in opens this page with the code dit is showing as `user_code`,
 * and it asks whether to approve it. Opened without a code, from any "Connect
 * dit" or "Get dit" link, it is the setup page: what dit is, where to get it
 * and how to sign it in. A signed-out visitor has nothing to approve a code as,
 * so they go through `/sign-in` first, which sends them back here with the
 * query intact.
 */
export default async function DevicePage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const session = await getCachedSession();
  const sp = await searchParams;

  if (isSignedOut(session)) {
    const query = searchParamsToQueryString(sp);
    redirect(signInUrlFor(query ? `/device?${query}` : "/device"));
  }

  const code = paramString(sp.user_code);
  const topStrip = (
    <Suspense fallback={<TopStripFallback />}>
      <TopStrip back />
    </Suspense>
  );

  if (!code) {
    return (
      <CenteredPageShell
        title="Connect dit"
        body="dit is a small desktop app that watches your Ableton folders. Your saves and bounces show up here by themselves."
        wide
        topStrip={topStrip}
      >
        <DitSetup />
      </CenteredPageShell>
    );
  }

  return (
    <CenteredPageShell title="Connect dit" topStrip={topStrip}>
      <DeviceApproval initialCode={code} />
      <DocsLink href={DOCS.installDit} className="text-small">
        How to install dit and sign in
      </DocsLink>
    </CenteredPageShell>
  );
}
