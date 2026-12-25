"use client";

import { DotsVertical, Users } from "@backshelf/icons";
import type { SavedView } from "@workspace/api/api";
import { useRef } from "react";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";

/**
 * What trails a saved view's name in the desktop picker and the phone sheet
 * alike: the shared mark with the owner's name on a view that is not the
 * caller's, and a menu with Rename, "Update to current layout" and Delete for
 * whoever the server says may change the view (`view.canDelete`), Share/Unshare
 * for its owner (`view.canShare`), plus Set as default / Clear
 * default, which any member may use — it is a personal setting, not a change
 * to the view. Delete only asks: the caller owns the confirm.
 */
export function SavedViewRowExtras({
  view,
  me,
  iconSize,
  onRename,
  onUpdate,
  onShare,
  onRequestDelete,
  isDefault,
  onSetDefault,
  onClearDefault,
}: {
  view: SavedView;
  me: string;
  iconSize: number;
  onRename: (viewId: number) => void;
  /** Saves the table as it now is under the view; absent when it is already so. */
  onUpdate?: (viewId: number) => void;
  onShare: (viewId: number, shared: boolean) => Promise<boolean>;
  onRequestDelete: (view: SavedView) => void;
  isDefault: boolean;
  onSetDefault: (viewId: number) => Promise<boolean>;
  onClearDefault: (viewId: number) => Promise<boolean>;
}) {
  // A closing menu takes the focus back, which would end the rename as it
  // opened, so the field waits for the menu to have gone.
  const renamingRef = useRef(false);
  const sharedBy = `Shared by ${view.owner.name}`;

  return (
    <>
      {view.ownerId !== me && (
        <span title={sharedBy} className="shrink-0 text-ink-soft">
          <Users aria-hidden size={iconSize} />
          <span className="sr-only">{sharedBy}</span>
        </span>
      )}
      <DropdownMenu
        onOpenChangeComplete={(open) => {
          if (open || !renamingRef.current) return;
          renamingRef.current = false;
          onRename(view.id);
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`More actions for ${view.name}`}
            className="shrink-0"
          >
            <DotsVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-52"
          finalFocus={() => !renamingRef.current}
        >
          {isDefault ? (
            <DropdownMenuItem onClick={() => void onClearDefault(view.id)}>
              Clear default
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => void onSetDefault(view.id)}>
              Set as default
            </DropdownMenuItem>
          )}
          {view.canDelete && (
            <DropdownMenuItem
              onClick={() => {
                renamingRef.current = true;
              }}
            >
              Rename
            </DropdownMenuItem>
          )}
          {view.canDelete && onUpdate && (
            <DropdownMenuItem onClick={() => onUpdate(view.id)}>
              Update to current layout
            </DropdownMenuItem>
          )}
          {view.canShare && (
            <DropdownMenuItem
              onClick={() => void onShare(view.id, !view.shared)}
            >
              {view.shared ? "Unshare" : "Share"}
            </DropdownMenuItem>
          )}
          {view.canDelete && (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onRequestDelete(view)}
            >
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
