"use client";

import { RelationSelector } from "@/components/product-linking/RelationSelector";
import {
  CollectionPicker,
  SessionPicker,
  TrackPickerForSession,
} from "@/components/product-linking/pickers";
import type { PlacedSet } from "@/components/session/use-set-place";
import { useProjectRole } from "@/hooks/use-project-role";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@workspace/ui/components/dialog";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs";
import { Button } from "@workspace/ui/components/button";
import { Plus } from "@backshelf/icons";
import type { ReactNode } from "react";

type LinkTab = "collection" | "session" | "relation";

type Props = {
  /** The element that opens the dialog. Falls back to a "+" icon button. */
  children?: ReactNode;
} & (
  | {
      targetKind: "track";
      targetId: number;
      defaultTab?: LinkTab;
      /** Collections the track is already in. */
      linkedCollectionIds?: number[];
    }
  | {
      targetKind: "session";
      set: PlacedSet;
    }
);

/**
 * The one dialog for linking a record to another: a track to a collection,
 * session or related track; a session to a track. The trigger is whatever
 * the caller renders as `children`, or a "+" icon button when it renders
 * nothing. The trigger element must be built here rather than passed in from a
 * server component: `DialogTrigger` slots its props onto a single child
 * element, and an element serialised across the RSC boundary does not arrive
 * as one.
 */
export function LinkToDialog(props: Props) {
  const { children } = props;
  const canEdit = useProjectRole()?.can?.("editor") ?? true;

  if (!canEdit) return null;

  return (
    <Dialog>
      <DialogTrigger asChild>
        {children ?? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-fit"
            aria-label={
              props.targetKind === "session"
                ? "Link this set to a track"
                : "Link this track"
            }
          >
            <Plus />
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        {props.targetKind === "session" ? (
          <>
            <DialogHeader>
              <DialogTitle>Link this set to a track</DialogTitle>
            </DialogHeader>
            <TrackPickerForSession set={props.set} />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Link this track</DialogTitle>
            </DialogHeader>
            <Tabs defaultValue={props.defaultTab ?? "collection"}>
              <TabsList className="grid grid-cols-3 gap-2">
                <TabsTrigger value="collection">Collection</TabsTrigger>
                <TabsTrigger value="session">Set</TabsTrigger>
                <TabsTrigger value="relation">Relation</TabsTrigger>
              </TabsList>
              <TabsContent value="collection">
                <CollectionPicker
                  trackId={props.targetId}
                  linkedIds={props.linkedCollectionIds}
                />
              </TabsContent>
              <TabsContent value="session">
                <SessionPicker trackId={props.targetId} />
              </TabsContent>
              <TabsContent value="relation">
                <RelationSelector trackId={props.targetId} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
