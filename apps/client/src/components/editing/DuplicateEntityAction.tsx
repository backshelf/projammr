"use client";

import { getRelationTypes } from "@/actions/relation-types";
import { relationLabel } from "@/components/product-linking/RelationSelector";
import { ENTITIES } from "@/entities";
import { type DuplicableKind, duplicateOne } from "@/entities/duplicate";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { RelationTypeEntry } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { SectionAction } from "@workspace/ui/components/layout/empty-section";
import { NativeSelect } from "@workspace/ui/components/native-select";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";

const COPIED: Record<DuplicableKind, string> = {
  track:
    "Copies its artists, notes, artwork, status, priority, labels and fields. Audio, sessions, codes and the release date stay with the original.",
  collection:
    "Copies its tracks in order, notes, artwork, status, priority, labels and fields. The barcode and release date stay with the original.",
};

/**
 * "Duplicate track" at the foot of a page's rail: names the copy and, for a
 * track, offers to relate it to the original, then opens the copy.
 */
export function DuplicateEntityAction({
  kind,
  projectId,
  id,
  title,
}: {
  kind: DuplicableKind;
  projectId: number;
  id: number;
  title: string;
}) {
  const router = useRouter();
  const fieldId = useId();
  const { nouns, pageRoute } = ENTITIES[kind];
  const suggested = `${title} (copy)`;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(suggested);
  const [types, setTypes] = useState<RelationTypeEntry[]>([]);
  const [typeId, setTypeId] = useState("");
  const [pending, setPending] = useState(false);

  const start = () => {
    setName(suggested);
    setTypeId("");
    setOpen(true);
    if (kind !== "track") return;
    // Linking is an extra: without the types the copy can still be made, and
    // related from its own page.
    void getRelationTypes(projectId).then((result) => {
      if (!isActionError(result)) setTypes(result);
    });
  };

  const duplicate = async () => {
    const wanted = name.trim();
    setPending(true);
    const copy = await duplicateOne(kind, id, {
      // Left alone, the server finds a free "(copy)" name.
      title: wanted === "" || wanted === suggested ? undefined : wanted,
      relationTypeId: typeId === "" ? undefined : Number(typeId),
    });
    setPending(false);
    if (isActionError(copy)) {
      toast.error(`Could not duplicate ${title}: ${copy.error}`);
      return;
    }
    setOpen(false);
    if (copy.unlinked === undefined) toast.success(`Created ${copy.title}`);
    else
      toast.error(
        `Created ${copy.title}, but could not link it: ${copy.unlinked}`
      );
    router.push(hrefFromParsedRoute(pageRoute(copy.id, {}), projectId));
  };

  return (
    <>
      <SectionAction onClick={start}>Duplicate {nouns.singular}</SectionAction>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void duplicate();
            }}
          >
            <DialogHeader>
              <DialogTitle>Duplicate {title}</DialogTitle>
              <DialogDescription>{COPIED[kind]}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor={`${fieldId}-name`}>Title</Label>
              <Input
                id={`${fieldId}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {types.length > 0 && (
              <div className="grid gap-2">
                <Label htmlFor={`${fieldId}-relation`}>The copy is</Label>
                <NativeSelect
                  id={`${fieldId}-relation`}
                  value={typeId}
                  onChange={(event) => setTypeId(event.target.value)}
                >
                  <option value="">Not linked to the original</option>
                  {types.map((type) => (
                    <option key={type.id} value={String(type.id)}>
                      {relationLabel(type.name, title)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                Duplicate
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
