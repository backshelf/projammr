"use client";

import { patchField } from "@/actions/patch-field";
import { AppLink } from "@/components/navigation/AppLink";
import { LinkFormDialog } from "@/components/project/LinkFormDialog";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { linkKeys, removeLinkAt, safeHref } from "@/lib/links";
import { Pencil, Trash } from "@backshelf/icons";
import { Link as LinkType } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { REVEAL_ON_HOVER } from "@workspace/ui/lib/shell";
import { useState } from "react";
import { toast } from "sonner";

interface LinkItemsProps {
  links: LinkType[];
  projectId: number;
  canEdit: boolean;
}

/** Strips the scheme and any trailing slash so the host reads as the label. */
function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

const anchorProps = { target: "_blank", rel: "noreferrer" } as const;

function LinkLabel({ link }: { link: LinkType }) {
  return (
    <RowMain>
      <RowTitle>{link.name}</RowTitle>
      <RowMeta>{displayUrl(link.url)}</RowMeta>
    </RowMain>
  );
}

/**
 * An editor's row. The anchor and the two buttons are siblings, since a
 * button inside an anchor is invalid; the anchor takes the row's padding so
 * the whole row still opens the link.
 */
function EditableLinkRow({
  links,
  index,
  projectId,
}: {
  links: LinkType[];
  index: number;
  projectId: number;
}) {
  const [removing, setRemoving] = useState(false);
  const link = links[index];

  const handleRemove = async () => {
    setRemoving(true);
    try {
      const result = await patchField(
        "project",
        projectId,
        "links",
        removeLinkAt(links, index)
      );
      if (isActionError(result)) toast.error(result.error);
    } catch {
      toast.error("Failed to remove link");
    } finally {
      // Reset on success too: when two links share a URL, the survivor
      // inherits this row's key, and with it this state.
      setRemoving(false);
    }
  };

  const removeGate = useDeleteGate(undefined, handleRemove);

  if (!link) return null;
  const href = safeHref(link.url);

  return (
    <>
      <Row className="group">
        {href ? (
          <AppLink
            href={href}
            {...anchorProps}
            className="-my-2.5 flex min-w-0 flex-1 items-center self-stretch py-2.5"
          >
            <LinkLabel link={link} />
          </AppLink>
        ) : (
          <div className="-my-2.5 flex min-w-0 flex-1 items-center self-stretch py-2.5">
            <LinkLabel link={link} />
          </div>
        )}
        <div className="flex shrink-0 items-center gap-1 coarse:gap-4">
          <LinkFormDialog
            projectId={projectId}
            links={links}
            edit={{ index, link }}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              className={REVEAL_ON_HOVER}
              aria-label={`Edit ${link.name}`}
            >
              <Pencil size={16} aria-hidden />
            </Button>
          </LinkFormDialog>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => removeGate.request()}
            disabled={removing}
            className={REVEAL_ON_HOVER}
            aria-label={`Remove ${link.name}`}
          >
            <Trash size={16} aria-hidden />
          </Button>
        </div>
      </Row>
      <ConfirmDeleteDialog
        {...removeGate.dialog}
        title={`Remove ${link.name}?`}
        description="This link will be removed from the project."
        confirmLabel="Remove"
      />
    </>
  );
}

export default function LinkItems({
  links,
  projectId,
  canEdit,
}: LinkItemsProps) {
  const keys = linkKeys(links);
  return (
    <Rows>
      {links.map((link, index) => {
        if (canEdit) {
          return (
            <EditableLinkRow
              key={keys[index]}
              links={links}
              index={index}
              projectId={projectId}
            />
          );
        }
        const href = safeHref(link.url);
        return href ? (
          <Row as={AppLink} key={keys[index]} href={href} {...anchorProps}>
            <LinkLabel link={link} />
          </Row>
        ) : (
          <Row key={keys[index]}>
            <LinkLabel link={link} />
          </Row>
        );
      })}
    </Rows>
  );
}
