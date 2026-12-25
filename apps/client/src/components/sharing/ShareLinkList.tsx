"use client";

import {
  convertSharelink,
  deleteSharelink,
  updateSharelink,
} from "@/actions/sharelinks";
import CopyButton from "@/components/CopyButton";
import { ShareDialog } from "@/components/sharing/ShareDialog";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { useOrigin } from "@/hooks/use-origin";
import {
  expiryLabel,
  hasExpired,
  openedLabel,
  SHARE_TYPE_LABELS,
  shareLinkName,
  shareLinkOptions,
  sharePath,
} from "@/lib/share-links";
import { DotsHorizontal } from "@backshelf/icons";
import type { ManagedSharelink } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { cn } from "@workspace/ui/lib/utils";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

const OTHER_SHARE_TYPE = {
  connected: "snapshot",
  snapshot: "connected",
} as const;

const CONVERT_LABELS: Record<ManagedSharelink["shareType"], string> = {
  connected: "Freeze to these versions",
  snapshot: "Follow the current version",
};

/** Facts wrap rather than truncate: the last one matters as much as the first. */
const FACTS = "whitespace-normal [overflow-wrap:anywhere]";

/**
 * Share links as rows: what each is, what it lets a guest see, whether anyone
 * has opened it, and everything that can be done to it. `heading` puts a line
 * above a row's own name, for a list whose links are on different things.
 */
export function ShareLinkList({
  links,
  heading,
}: {
  links: ManagedSharelink[];
  heading?: (link: ManagedSharelink) => ReactNode;
}) {
  const origin = useOrigin();
  const format = useFormat();
  const [editing, setEditing] = useState<ManagedSharelink | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async <T,>(
    link: ManagedSharelink,
    action: () => Promise<T | { error: string }>,
    done: () => void
  ) => {
    setBusy(link.token);
    try {
      const result = await action();
      if (isActionError(result)) toast.error(result.error);
      else done();
    } catch {
      toast.error("Could not reach the server. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const convert = (link: ManagedSharelink) => {
    const shareType = OTHER_SHARE_TYPE[link.shareType];
    return run(
      link,
      () => convertSharelink(link.token, { shareType }),
      () =>
        toast.success(
          shareType === "snapshot"
            ? "Frozen to the versions playing now"
            : "Now follows the current versions"
        )
    );
  };

  const setEnabled = (
    link: ManagedSharelink,
    enabled: boolean
  ): Promise<void> =>
    run(
      link,
      () => updateSharelink(link.token, { enabled }),
      () =>
        enabled
          ? toast.success("Share link turned back on")
          : toast.success("Share link turned off", {
              action: {
                label: "Turn back on",
                onClick: () => void setEnabled(link, true),
              },
            })
    );

  const deletion = useDeleteGate<ManagedSharelink>("shareLink", (link) =>
    run(
      link,
      () => deleteSharelink(link.token),
      () => toast.success("Share link deleted")
    )
  );

  return (
    <>
      <Rows>
        {links.map((link) => {
          const expired = hasExpired(link.expiresAt);
          const works = link.enabled && !expired;
          const name = shareLinkName(link);
          const what = [
            name === SHARE_TYPE_LABELS[link.shareType]
              ? null
              : SHARE_TYPE_LABELS[link.shareType],
            link.shareType === "snapshot"
              ? pluralizeCount(link.tracks.length, "track")
              : null,
            link.enabled ? expiryLabel(link.expiresAt, format) : "Turned off",
          ].filter(Boolean);
          return (
            <Row key={link.token} className="items-start px-0">
              <RowMain>
                {heading && (
                  <span className="block min-w-0 truncate text-micro text-ink-soft">
                    {heading(link)}
                  </span>
                )}
                <RowTitle
                  title={name}
                  className={cn("text-small", !works && "text-ink-soft")}
                >
                  {name}
                </RowTitle>
                <RowMeta className={cn(FACTS, !works && "text-warn")}>
                  {what.join(" · ")}
                </RowMeta>
                <RowMeta className={FACTS}>{openedLabel(link, format)}</RowMeta>
                <RowMeta className={FACTS}>
                  {shareLinkOptions(link).join(" · ")}
                </RowMeta>
                <RowMeta className={FACTS}>
                  Made {format.date(link.createdAt)}
                  {link.createdByName && ` by ${link.createdByName}`}
                </RowMeta>
              </RowMain>
              <CopyButton
                value={`${origin}${sharePath(link.token)}`}
                label={`Copy share link: ${name}`}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Share link actions: ${name}`}
                    disabled={busy === link.token}
                  >
                    <DotsHorizontal size={14} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setEditing(link)}>
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void convert(link)}>
                    {CONVERT_LABELS[link.shareType]}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => void setEnabled(link, !link.enabled)}
                  >
                    {link.enabled ? "Turn off" : "Turn back on"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => deletion.request(link)}
                  >
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </Row>
          );
        })}
      </Rows>

      {editing && (
        <ShareDialog
          open
          onOpenChange={(open) => !open && setEditing(null)}
          entityType={editing.entityType}
          entityId={editing.entityId}
          link={editing}
        />
      )}
      <ConfirmDeleteDialog
        {...deletion.dialog}
        title="Delete this share link?"
        description="Its address stops working for good and can't be restored. To stop it for now, turn it off instead. Comments made through it stay."
        confirmLabel="Delete link"
      />
    </>
  );
}
