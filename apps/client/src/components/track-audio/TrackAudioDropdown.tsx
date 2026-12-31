"use client";

import {
  setPrimaryTrackAudio,
  unpinPrimaryTrackAudio,
} from "@/actions/track-audios";
import { BottomSheet, SHEET_ROW } from "@/components/dock/BottomSheet";
import { DuplicateFlag } from "@/components/track-audio/DuplicateFlag";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { useProjectRole } from "@/hooks/use-project-role";
import {
  byNewest,
  duplicateOfVersion,
  fromSetLabel,
  primaryStarLabel,
  versionRowLine,
} from "@/components/track-audio/version-rows";
import { Star, StarFilled, Upload } from "@backshelf/icons";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { toastActionResult } from "@/lib/action-toast";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { IconButton } from "@workspace/ui/components/icon-button";
import { SheetClose } from "@workspace/ui/components/sheet";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import type { TableActionResult } from "@/components/tables/generic-table-types";

const UPLOAD_LABEL = "Upload new version…";
const MANAGE_LABEL = "Manage versions…";
const UNPIN_LABEL = "Unpin primary version";

/**
 * What one version says of itself. Its number and filename have a line to
 * themselves, since the end of the name is often what tells two bounces apart;
 * the loudness, date and set it came from share the next, and a person's own
 * words for it follow.
 */
function VersionRowBody({
  audio,
  selected,
  duplicateVersion,
}: {
  audio: TrackAudioWithAsset;
  selected: boolean;
  /** The version this one's fingerprint matches, or null. */
  duplicateVersion: number | null;
}) {
  const format = useFormat();
  const from = fromSetLabel(audio.bouncedFrom);
  const words = [audio.label, audio.note].filter(Boolean).join(": ");

  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex min-w-0 items-center gap-2.5">
        <VersionBadge version={audio.version} active={selected} />
        <span className="min-w-0 flex-1 truncate" title={audio.asset.name}>
          {audio.asset.name}
        </span>
        {audio.isPrimary && audio.primaryPinned && (
          <span className="shrink-0 text-micro text-ink-faint">Pinned</span>
        )}
        {audio.openComments ? (
          <span
            className="shrink-0 text-micro text-ink-soft tabular-nums"
            title={pluralizeCount(audio.openComments, "open comment")}
          >
            {audio.openComments} open
          </span>
        ) : null}
        {duplicateVersion != null && (
          <DuplicateFlag version={duplicateVersion} className="flex-none" />
        )}
      </span>
      <span className="min-w-0 truncate text-micro text-ink-soft tabular-nums">
        {versionRowLine(audio, format)}
        {from && ` · ${from}`}
      </span>
      {words && (
        <span className="min-w-0 truncate text-micro text-ink" title={words}>
          {words}
        </span>
      )}
    </span>
  );
}

async function makePrimary(
  audio: TrackAudioWithAsset,
  undo: () => Promise<TableActionResult>
): Promise<TableActionResult> {
  const result = await setPrimaryTrackAudio(audio.id);
  return isActionError(result)
    ? {
        ok: false,
        message: `Couldn't set primary version: ${result.error}`,
      }
    : {
        ok: true,
        message: `v${audio.version} is now the primary version`,
        undo,
      };
}

/** The track goes back to playing its newest version as the primary. */
async function unpinPrimary(
  audio: TrackAudioWithAsset,
  newest: TrackAudioWithAsset | undefined,
  undo: () => Promise<TableActionResult>
): Promise<TableActionResult> {
  const result = await unpinPrimaryTrackAudio(audio.id);
  return isActionError(result)
    ? {
        ok: false,
        message: `Couldn't unpin primary version: ${result.error}`,
      }
    : {
        ok: true,
        message: `The newest version${newest ? `, v${newest.version},` : ""} is now the primary`,
        undo,
      };
}

/** Everything the star carries in either shell but its size and its mark. */
function starProps(audio: TrackAudioWithAsset, promoting: number | null) {
  return {
    "aria-label": primaryStarLabel(audio.version, audio.isPrimary),
    "aria-pressed": audio.isPrimary,
    disabled: audio.isPrimary || promoting !== null,
  };
}

function StarMark({
  isPrimary,
  className,
}: {
  isPrimary: boolean;
  className?: string;
}) {
  return isPrimary ? (
    <StarFilled className={className} />
  ) : (
    <Star className={className} />
  );
}

type VersionShellProps = {
  versions: TrackAudioWithAsset[];
  selectedAudioId: number;
  onSelect: (audioId: number) => void;
  onUpload?: () => void;
  onManage?: () => void;
  canEdit: boolean;
  promoting: number | null;
  promote: (audioId: number) => void;
  unpin: (audioId: number) => void;
  /** What opens the list, from the caller. */
  trigger: React.ReactNode;
};

/** Matches the comments popover: mono, accent-marked selection, hairline
 *  rules. The star sits beside the version item as its own menu item for
 *  editors, avoiding nested interactive elements inside `role="menuitem"`. */
function VersionMenu({
  versions,
  selectedAudioId,
  onSelect,
  onUpload,
  onManage,
  canEdit,
  promoting,
  promote,
  unpin,
  trigger,
}: VersionShellProps) {
  const pinnedPrimary = versions.find(
    (audio) => audio.isPrimary && audio.primaryPinned
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[min(28rem,calc(100vw-3rem))] p-0 font-mono"
      >
        {onUpload && (
          <>
            <DropdownMenuItem
              onSelect={onUpload}
              className="m-1 rounded-sm font-mono text-micro text-ink-soft"
            >
              <Upload aria-hidden />
              {UPLOAD_LABEL}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="my-0" />
          </>
        )}
        <div className="max-h-80 overflow-y-auto py-1">
          {versions.map((audio) => {
            const selected = audio.id === selectedAudioId;
            return (
              <div
                key={audio.id}
                className={cn(
                  "flex items-center border-l-2 border-transparent",
                  selected && "border-l-art"
                )}
              >
                <DropdownMenuItem
                  onSelect={() => onSelect(audio.id)}
                  aria-current={selected}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2.5 rounded-none",
                    "py-[0.4375rem] pr-2 pl-2.5 text-micro text-ink-soft",
                    selected && "text-ink"
                  )}
                >
                  <VersionRowBody
                    audio={audio}
                    selected={selected}
                    duplicateVersion={duplicateOfVersion(
                      audio.duplicateOfId,
                      versions
                    )}
                  />
                  {!canEdit && audio.isPrimary && (
                    <StarMark
                      isPrimary
                      className="size-3.5 shrink-0 text-art"
                    />
                  )}
                </DropdownMenuItem>
                {canEdit && (
                  <DropdownMenuItem
                    aria-label={primaryStarLabel(
                      audio.version,
                      audio.isPrimary
                    )}
                    disabled={audio.isPrimary || promoting !== null}
                    onSelect={(e) => {
                      e.preventDefault();
                      if (!audio.isPrimary) promote(audio.id);
                    }}
                    className={cn(
                      "relative mr-1 grid shrink-0 place-items-center rounded-sm",
                      "p-[0.3125rem] text-ink-soft motion-ink",
                      "coarse:after:absolute coarse:after:-inset-2 coarse:after:content-['']",
                      "not-data-disabled:hover:text-art",
                      audio.isPrimary && "text-art opacity-100"
                    )}
                  >
                    <StarMark
                      isPrimary={audio.isPrimary}
                      className="size-3.5"
                    />
                  </DropdownMenuItem>
                )}
              </div>
            );
          })}
        </div>
        {canEdit && (pinnedPrimary || onManage) && (
          <>
            <DropdownMenuSeparator className="my-0" />
            {pinnedPrimary && (
              <DropdownMenuItem
                disabled={promoting !== null}
                onSelect={() => unpin(pinnedPrimary.id)}
                className="m-1 rounded-sm font-mono text-micro text-ink-soft"
              >
                {UNPIN_LABEL}
              </DropdownMenuItem>
            )}
            {onManage && (
              <DropdownMenuItem
                onSelect={onManage}
                className="m-1 rounded-sm font-mono text-micro text-ink-soft"
              >
                {MANAGE_LABEL}
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The same list on a phone: rows a thumb can hit, rising from the bottom edge
 * rather than over the transport that opened them. Choosing a version closes
 * the sheet; the star sits beside the row rather than inside it, so promoting
 * a version neither switches to it nor dismisses the list.
 */
function VersionSheet({
  versions,
  selectedAudioId,
  onSelect,
  onUpload,
  onManage,
  canEdit,
  promoting,
  promote,
  unpin,
  trigger,
}: VersionShellProps) {
  const pinnedPrimary = versions.find(
    (audio) => audio.isPrimary && audio.primaryPinned
  );
  return (
    <BottomSheet title="Versions" trigger={trigger}>
      {onUpload && (
        <SheetClose
          className={cn(SHEET_ROW, "border-b border-rule")}
          onClick={onUpload}
        >
          <Upload className="size-5 shrink-0 text-ink-soft" aria-hidden />
          {UPLOAD_LABEL}
        </SheetClose>
      )}
      {versions.map((audio) => {
        const selected = audio.id === selectedAudioId;
        return (
          <div key={audio.id} className="flex items-center gap-1 pr-4">
            <SheetClose
              className={cn(
                SHEET_ROW,
                "min-w-0 flex-1 border-l-2 border-transparent py-2 pr-0 font-mono",
                selected ? "border-l-art text-ink" : "text-ink-soft"
              )}
              aria-current={selected}
              onClick={() => onSelect(audio.id)}
            >
              <VersionRowBody
                audio={audio}
                selected={selected}
                duplicateVersion={duplicateOfVersion(
                  audio.duplicateOfId,
                  versions
                )}
              />
            </SheetClose>
            {canEdit ? (
              <IconButton
                size="touch"
                {...starProps(audio, promoting)}
                className={audio.isPrimary ? "text-art" : undefined}
                onClick={() => promote(audio.id)}
              >
                <StarMark isPrimary={audio.isPrimary} />
              </IconButton>
            ) : audio.isPrimary ? (
              <StarMark isPrimary className="mx-3 size-4 shrink-0 text-art" />
            ) : null}
          </div>
        );
      })}
      {canEdit && pinnedPrimary && (
        <SheetClose
          className={cn(SHEET_ROW, "border-t border-rule text-ink-soft")}
          disabled={promoting !== null}
          onClick={() => unpin(pinnedPrimary.id)}
        >
          {UNPIN_LABEL}
        </SheetClose>
      )}
      {canEdit && onManage && (
        <SheetClose
          className={cn(SHEET_ROW, "border-t border-rule text-ink-soft")}
          onClick={onManage}
        >
          {MANAGE_LABEL}
        </SheetClose>
      )}
    </BottomSheet>
  );
}

/**
 * The track's versions, from the trigger the caller gives: a menu under a
 * pointer, a bottom sheet on a phone.
 */
export function TrackAudioDropdown({
  audios,
  selectedAudioId,
  onSelect,
  onUpload,
  onManage,
  pickOnly = false,
  children,
}: {
  audios: TrackAudioWithAsset[];
  selectedAudioId: number;
  onSelect: (audioId: number) => void;
  /** Offers "Upload new version…" above the list when given. */
  onUpload?: () => void;
  /** Offers "Manage versions…" below the list when given. */
  onManage?: () => void;
  /** A list to choose from and nothing else: the primary is marked, not set. */
  pickOnly?: boolean;
  children: React.ReactNode;
}) {
  const isEditor = useProjectRole()?.can("editor") ?? false;
  const canEdit = isEditor && !pickOnly;
  const { undoWindowMs } = useFeedbackPolicy();
  const versions = byNewest(audios);
  const [promoting, setPromoting] = useState<number | null>(null);
  const isPhone = useIsMobile();

  const change = async (
    audioId: number,
    write: (audio: TrackAudioWithAsset) => Promise<TableActionResult>
  ) => {
    const audio = versions.find((version) => version.id === audioId);
    if (!audio) return;
    setPromoting(audioId);
    const result = await write(audio);
    setPromoting(null);
    toastActionResult(result, undoWindowMs);
  };

  const promote = (audioId: number) =>
    change(audioId, (audio) => {
      const before = versions.find((version) => version.isPrimary);
      // A primary nobody pinned is the newest version standing in, which is
      // what unpinning goes back to; any other has to be named.
      const stoodIn = !before?.primaryPinned && before === versions[0];
      const redo = () => makePrimary(audio, undo);
      const undo = (): Promise<TableActionResult> =>
        before && !stoodIn
          ? makePrimary(before, redo)
          : unpinPrimary(audio, before, redo);
      return makePrimary(audio, undo);
    });

  const unpin = (audioId: number) =>
    change(audioId, (audio) => {
      const redo = () => unpinPrimary(audio, versions[0], undo);
      const undo = (): Promise<TableActionResult> => makePrimary(audio, redo);
      return redo();
    });

  const shell = {
    versions,
    selectedAudioId,
    onSelect,
    onUpload,
    onManage,
    canEdit,
    promoting,
    promote,
    unpin,
    trigger: children,
  };

  return isPhone ? <VersionSheet {...shell} /> : <VersionMenu {...shell} />;
}
