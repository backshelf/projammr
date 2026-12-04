"use client";

import { DotsVertical, Users } from "@backshelf/icons";
import type { SavedView } from "@workspace/api/api";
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
 * caller's, and a menu with Share/Unshare and Delete gated by the server's
 * `view.canShare` and `view.canDelete` flags, plus Set as default / Clear
 * default, which any member may use — it is a personal setting, not a change
 * to the view. Delete only asks: the caller owns the confirm.
 */
export function SavedViewRowExtras({
  view,
  me,
  iconSize,
  onShare,
  onRequestDelete,
  isDefault,
  onSetDefault,
  onClearDefault,
}: {
  view: SavedView;
  me: string;
  iconSize: number;
  onShare: (viewId: number, shared: boolean) => Promise<boolean>;
  onRequestDelete: (view: SavedView) => void;
  isDefault: boolean;
  onSetDefault: (viewId: number) => Promise<boolean>;
  onClearDefault: (viewId: number) => Promise<boolean>;
}) {
  const sharedBy = `Shared by ${view.owner.name}`;

  return (
    <>
      {view.ownerId !== me && (
        <span title={sharedBy} className="shrink-0 text-ink-soft">
          <Users aria-hidden size={iconSize} />
          <span className="sr-only">{sharedBy}</span>
        </span>
      )}
      <DropdownMenu>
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
        <DropdownMenuContent align="end">
          {isDefault ? (
            <DropdownMenuItem onClick={() => void onClearDefault(view.id)}>
              Clear default
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => void onSetDefault(view.id)}>
              Set as default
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
