"use client";

import { ArtSwatch } from "@/components/art/ArtSwatch";
import {
  EntityContextMenu,
  type MenuEntity,
} from "@/components/entity-menu/EntityContextMenu";
import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { useSidebarData } from "@/components/sidebar/SidebarDataProvider";
import { SidebarNavLink } from "@/components/sidebar/SidebarNavLink";
import type { Artwork } from "@workspace/api/api";
import { SidebarMenuItem } from "@workspace/ui/components/sidebar";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactElement } from "react";

/**
 * A sidebar track's play control, over the end of its row and out of sight
 * until the row is hovered or focused. The row pads itself by `PLAY_ROOM` so a
 * long title stops short of it.
 */
export function SidebarPlay({
  track,
  className,
}: {
  track: Pick<MenuEntity, "id" | "title" | "collectionId" | "noAudio">;
  className?: string;
}) {
  return (
    <PlayAffordance
      kind="track"
      id={track.id}
      title={track.title}
      collectionId={track.collectionId}
      noAudio={track.noAudio}
      hideMenu
      className={cn(
        "absolute top-1/2 right-0 -translate-y-1/2 data-active:opacity-100 fine:opacity-0 fine:motion-reveal [&_button]:size-7 [&_button_svg]:size-4.5",
        "fine:group-focus-within/menu-item:opacity-100 fine:group-hover/menu-item:opacity-100",
        className
      )}
    />
  );
}

export const PLAY_ROOM = "pr-8";

/** The tables' right-click menu on a sidebar row, with the statuses an editor may set. */
export function SidebarEntityMenu({
  entity,
  children,
}: {
  entity: MenuEntity;
  children: ReactElement;
}) {
  const { loaded } = useSidebarData();
  const statuses =
    loaded?.kind === "project" && loaded.canEdit ? loaded.statuses : undefined;
  return (
    <EntityContextMenu entity={{ ...entity, statuses }}>
      {children}
    </EntityContextMenu>
  );
}

/** One track or collection in a flat sidebar list. */
export function SidebarEntityItem({
  entity,
  swatch,
  hoverTitle = entity.title,
}: {
  entity: MenuEntity;
  swatch: Artwork | null;
  hoverTitle?: string;
}) {
  return (
    <SidebarEntityMenu entity={entity}>
      <SidebarMenuItem>
        <SidebarNavLink
          href={entity.href}
          title={hoverTitle}
          className={cn(entity.kind === "track" && PLAY_ROOM)}
        >
          <ArtSwatch artwork={swatch} variant="spine" />
          <span className="truncate">{entity.title}</span>
        </SidebarNavLink>
        {entity.kind === "track" && <SidebarPlay track={entity} />}
      </SidebarMenuItem>
    </SidebarEntityMenu>
  );
}
