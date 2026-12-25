"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { hrefFromParsedRoute } from "@/lib/utils";
import { ChevronDown, Link as LinkIcon, Plus } from "@backshelf/icons";
import type { TrackSession } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select";
import { SheetTitle } from "@workspace/ui/components/sheet";

const setLabel = ({ name, main }: Pick<TrackSession, "name" | "main">) =>
  main ? `${name} (Main)` : name;

/**
 * Which of a track's sets the studio drawer is about: its name while there is
 * one, a select once there are more, each with when it was last saved so two
 * named alike can be told apart. An editor can add another beside either.
 */
export function SetSwitcher({
  sets,
  activeId,
  fallbackName,
  onSelect,
  children,
}: {
  sets: readonly TrackSession[];
  activeId: number | null;
  /** The set's name until the list has loaded. */
  fallbackName: string;
  onSelect: (id: string) => void;
  /** The add button, for an editor. */
  children?: React.ReactNode;
}) {
  const format = useFormat();
  const active = sets.find((set) => set.id === activeId);
  const name = active?.name ?? fallbackName;
  const several = sets.length >= 2 && activeId != null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <SheetTitle className={several ? "sr-only" : "truncate text-lead"}>
        {name}
      </SheetTitle>
      {several && (
        <Select
          value={String(activeId)}
          onValueChange={onSelect}
          items={sets.map((set) => ({
            value: String(set.id),
            label: setLabel(set),
          }))}
        >
          <SelectTrigger
            aria-label="Set"
            className="max-w-[min(100%,18rem)] text-body font-medium"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sets.map((set) => (
              <SelectItem key={set.id} value={String(set.id)}>
                <span className="block min-w-0">
                  <span className="block truncate">{setLabel(set)}</span>
                  <span className="block text-micro text-ink-soft tabular-nums">
                    {set.lastSaveAt
                      ? `saved ${format.relative(set.lastSaveAt)} · ${pluralizeCount(set.saveCount, "save")}`
                      : "no saves yet"}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {children}
    </div>
  );
}

/** "+ Set": links a set the project has, or adds one by hand. */
export function AddSetMenu({
  projectId,
  collectionId,
  trackId,
  onLink,
}: {
  projectId: number;
  collectionId?: number;
  trackId: number;
  onLink: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <Plus data-icon="inline-start" />
          Set
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={onLink}>
          <LinkIcon />
          Link existing set…
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <AppLink
            href={hrefFromParsedRoute(
              { kind: "session-new", collectionId, trackId },
              projectId
            )}
          >
            <Plus />
            Add a set by hand
          </AppLink>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
