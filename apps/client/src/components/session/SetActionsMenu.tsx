"use client";

import { TrackPickerForSession } from "@/components/product-linking/pickers";
import {
  type PlacedSet,
  useSetPlace,
} from "@/components/session/use-set-place";
import { DELETE_CONFIRM } from "@/entities/deletion-copy";
import { removeTrackSession, renameSession } from "@/entities/mutations";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { applyMutation } from "@/lib/mutation";
import {
  Check,
  DotsHorizontal,
  Link as LinkIcon,
  LinkOff,
  Pencil,
  Trash,
} from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Input } from "@workspace/ui/components/input";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

/**
 * What an editor can do to a set wherever it is shown: rename it, move it to
 * another track, unlink it and delete it. `homeHref` is for the set's own page:
 * see `useSetPlace`. `deletedHref` is where that page goes once the set is gone.
 */
export function SetActionsMenu({
  set,
  homeHref,
  deletedHref,
}: {
  set: PlacedSet;
  homeHref?: string;
  deletedHref?: string;
}) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const { unlink } = useSetPlace(homeHref);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const deletion = useDeleteGate("session", async () => {
    const result = await applyMutation(removeTrackSession(set.id), {
      refresh: () =>
        deletedHref ? router.push(deletedHref) : router.refresh(),
    });
    if (isActionError(result)) toast.error(result.error);
    else toast.success(`Deleted "${set.name}"`);
  });

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const result = await applyMutation(
        renameSession(set.id, trimmed),
        router
      );
      if (isActionError(result)) toast.error(result.error);
      else setRenaming(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="icon" size="touch" aria-label="Set actions">
            <DotsHorizontal />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-48">
          <DropdownMenuItem
            onSelect={() => {
              setName(set.name);
              setRenaming(true);
            }}
          >
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMoving(true)}>
            <LinkIcon />
            {set.trackId == null
              ? "Link to a track…"
              : "Move to another track…"}
          </DropdownMenuItem>
          {set.trackId != null && (
            <DropdownMenuItem onSelect={() => void unlink(set)}>
              <LinkOff />
              Unlink from this track
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => deletion.request()}
          >
            <Trash />
            Delete set
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename set</DialogTitle>
          </DialogHeader>
          <form onSubmit={rename} className="space-y-4">
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-label="Set name"
              placeholder="Set name"
              autoFocus={!isMobile}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setRenaming(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                <Check data-icon="inline-start" />
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={moving} onOpenChange={setMoving}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {set.trackId == null
                ? `Link "${set.name}" to a track`
                : `Move "${set.name}" to another track`}
            </DialogTitle>
          </DialogHeader>
          <TrackPickerForSession
            set={set}
            homeHref={homeHref}
            onPicked={() => setMoving(false)}
          />
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        {...deletion.dialog}
        title={`Delete "${set.name}"?`}
        {...DELETE_CONFIRM.session(1)}
      />
    </>
  );
}
