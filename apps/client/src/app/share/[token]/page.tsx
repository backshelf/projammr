import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { passwordRecovery } from "@/components/auth/password-recovery";
import { SignInPrompt } from "@/components/auth/SignInPrompt";
import { ShareBackBar } from "@/components/share/ShareBackBar";
import { ShareComments } from "@/components/share/ShareComments";
import { ShareFooter } from "@/components/share/ShareFooter";
import { ShareMasthead } from "@/components/share/ShareMasthead";
import { ShareRoomProvider } from "@/components/share/ShareRoom";
import { ShareStickyTransport } from "@/components/share/ShareStickyTransport";
import { ShareTrackList } from "@/components/share/ShareTrackList";
import { ShareUnlock } from "@/components/share/ShareUnlock";
import { ShareVisit } from "@/components/share/ShareVisit";
import { getCachedSession, sessionUser } from "@/lib/session";
import {
  isPasswordRequired,
  SHARE_UNAVAILABLE,
  shareErrorKind,
} from "@/lib/share-links";
import { requestOrigin } from "@/lib/request-origin";
import { cachedInstance } from "@/lib/server-data";
import { loadSharelink } from "@/lib/share-read";
import {
  SHARE_LOCKED_METADATA,
  SHARE_UNAVAILABLE_METADATA,
  shareMetadata,
} from "@/lib/share-metadata";
import { isActionError } from "@workspace/api/lib/action-result";
import { COLUMN } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { Metadata } from "next";
import { headers } from "next/headers";

type Props = {
  params: Promise<{ token: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const sharelink = await loadSharelink(token);
  if (isActionError(sharelink)) {
    return isPasswordRequired(sharelink)
      ? SHARE_LOCKED_METADATA
      : SHARE_UNAVAILABLE_METADATA;
  }
  return shareMetadata(sharelink, requestOrigin(await headers()));
}

export default async function SharePage({ params }: Props) {
  const { token } = await params;
  const [session, sharelink, instance] = await Promise.all([
    getCachedSession(),
    loadSharelink(token),
    cachedInstance(),
  ]);
  const sharePath = `/share/${token}`;
  const isMember = session.kind === "member";

  if (isActionError(sharelink)) {
    // An instance that keeps its share links to accounts answers a signed-out
    // reader, or a guest, 401: the ordinary sign-in card is the way in.
    if (sharelink.status === 401) return <SignInPrompt next={sharePath} />;
    if (isPasswordRequired(sharelink)) return <ShareUnlock token={token} />;
    const kind = shareErrorKind(sharelink);
    if (kind === null) throw new Error(sharelink.error);
    return (
      <CenteredPageShell
        {...SHARE_UNAVAILABLE[kind]}
        topStrip={isMember ? <ShareBackBar /> : undefined}
      />
    );
  }

  const viewer = sessionUser(session);
  const room = (
    <ShareRoomProvider
      token={token}
      sharelink={sharelink}
      viewerId={viewer?.id ?? null}
    >
      <ShareVisit token={token} />
      <ShareStickyTransport hasTopBar={isMember} />
      <ShareMasthead hasTopBar={isMember} />
      <div className={cn(COLUMN, "flex flex-col gap-10 px-(--gutter) py-10")}>
        <ShareTrackList />
        <ShareComments
          commenter={viewer ? { name: viewer.name, isGuest: !isMember } : null}
          recovery={passwordRecovery(
            isActionError(instance) ? undefined : instance,
            sharePath
          )}
        />
        <ShareFooter />
      </div>
    </ShareRoomProvider>
  );

  if (!isMember) return room;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ShareBackBar />
      <div className="min-h-0 flex-1">{room}</div>
    </div>
  );
}
