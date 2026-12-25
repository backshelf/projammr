"use client";

import { AppLink } from "@/components/navigation/AppLink";
import CopyButton from "@/components/CopyButton";
import { ShareDialog } from "@/components/sharing/ShareDialog";
import { ShareLinkList } from "@/components/sharing/ShareLinkList";
import { useOrigin } from "@/hooks/use-origin";
import { sharePath } from "@/lib/share-links";
import { Plus } from "@backshelf/icons";
import type { ManagedSharelink, NewShareRequest } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import { RailLabel } from "@workspace/ui/components/layout/rail";
import {
  Row,
  RowMain,
  Rows,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { useState } from "react";

export function ShareLinkRows({
  entityType,
  entityId,
  projectId,
  links,
}: {
  entityType: NewShareRequest["entityType"];
  entityId: number;
  projectId: number;
  /** The entity's own links, and for a track the collection links that play it. */
  links: ManagedSharelink[];
}) {
  const origin = useOrigin();
  const [creating, setCreating] = useState(false);
  const own = links.filter((link) => link.entityType === entityType);
  const through = links.filter((link) => link.entityType !== entityType);

  return (
    <>
      <RailLabel
        action={
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-fit"
            aria-label="Share"
            onClick={() => setCreating(true)}
          >
            <Plus />
          </Button>
        }
      >
        SHARING
      </RailLabel>

      {own.length === 0 ? (
        <p className="text-small text-ink-soft italic">
          {through.length === 0 ? "No links yet" : "No links of its own"}
        </p>
      ) : (
        <ShareLinkList links={own} />
      )}

      {through.length > 0 && (
        <Rows className="mt-2">
          {through.map((link) => (
            <Row key={link.token} className="px-0">
              <RowMain>
                <RowTitle className="text-small whitespace-normal text-ink-soft">
                  Also shared via{" "}
                  <AppLink
                    href={`/project/${projectId}/collection/${link.entityId}`}
                    className="text-ink underline underline-offset-4"
                  >
                    {link.entityTitle}
                  </AppLink>
                </RowTitle>
              </RowMain>
              <CopyButton
                value={`${origin}${sharePath(link.token)}`}
                label={`Copy share link: ${link.entityTitle}`}
              />
            </Row>
          ))}
        </Rows>
      )}

      <ShareDialog
        open={creating}
        onOpenChange={setCreating}
        entityType={entityType}
        entityId={entityId}
      />
    </>
  );
}
