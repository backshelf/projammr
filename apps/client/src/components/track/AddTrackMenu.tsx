"use client";

import { useAudioImport } from "@/components/audio-import/audio-import-context";
import { TrackForm } from "@/components/forms/TrackForm";
import { TrackPicker } from "@/components/product-linking/pickers";
import { Plus } from "@backshelf/icons";
import type { ActionError, CustomField, Status } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { SectionAdd } from "@workspace/ui/components/layout/empty-section";
import { useState } from "react";

/** Create a track in the collection, or add one the project already has. */
export function AddTrackMenu({
  projectId,
  projectName,
  collectionId,
  statusesPromise,
  customFields,
  trigger = "icon",
}: {
  projectId: number;
  /** Who a new track is credited to until the form is told otherwise. */
  projectName: string;
  collectionId: number;
  statusesPromise: Promise<Status[] | ActionError>;
  /** The project's track fields, each an optional row in the create dialog. */
  customFields: readonly CustomField[];
  /** The section head's "+", or the "+ Track" of a page's add line. */
  trigger?: "icon" | "add-line";
}) {
  const [open, setOpen] = useState<"new" | "existing" | null>(null);
  const audioImport = useAudioImport();

  return (
    <>
      <DropdownMenu>
        {trigger === "add-line" ? (
          <DropdownMenuTrigger asChild>
            <SectionAdd>Track</SectionAdd>
          </DropdownMenuTrigger>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="h-fit"
                  aria-label="Add track"
                >
                  <Plus />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Add track</TooltipContent>
          </Tooltip>
        )}
        <DropdownMenuContent align={trigger === "icon" ? "end" : "start"}>
          <DropdownMenuItem onSelect={() => setOpen("new")}>
            New track
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpen("existing")}>
            Existing track
          </DropdownMenuItem>
          {audioImport && (
            <DropdownMenuItem onSelect={audioImport.openPicker}>
              Import audio…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={open === "new"} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a new track</DialogTitle>
            <DialogDescription>
              The track will be linked to this collection.
            </DialogDescription>
          </DialogHeader>
          <TrackForm
            projectId={projectId}
            projectName={projectName}
            collectionId={collectionId}
            statusesProm={statusesPromise}
            customFields={customFields}
            onStay={() => setOpen(null)}
            onCancel={() => setOpen(null)}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={open === "existing"}
        onOpenChange={(o) => !o && setOpen(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add an existing track</DialogTitle>
            <DialogDescription>
              Link a track that already exists to this collection.
            </DialogDescription>
          </DialogHeader>
          <TrackPicker collectionId={collectionId} />
        </DialogContent>
      </Dialog>
    </>
  );
}
