"use client";

import { getAssetUses } from "@/lib/asset-queries";
import type { AssetAttachment } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { useEffect, useState } from "react";

/** What the app calls each kind of thing a file can be on. */
export const ATTACHED_KIND: Record<AssetAttachment["kind"], string> = {
  project: "project",
  collection: "collection",
  track: "track",
  session: "set",
};

// The sentences it joins are the app's English copy, so the "and" is English
// too, whatever locale the viewer formats numbers and dates in.
const conjunction = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** What files are on, each by name and kind: "“Intro” (track) and “Demo” (set)". */
export function nameUses(uses: readonly AssetAttachment[]): string {
  return conjunction.format(
    uses.map(({ kind, title }) => `“${title}” (${ATTACHED_KIND[kind]})`)
  );
}

type Place = Pick<AssetAttachment, "kind" | "id">;

/**
 * What a delete confirm says a file comes off besides `here`, the places the
 * dialog is opened from. The names are read when the confirm opens. Until they
 * arrive, or when they cannot be read, it says the file comes off everything.
 */
export function useOtherUses(
  assetId: number | null,
  open: boolean,
  here: readonly Place[]
): string {
  const [uses, setUses] = useState<AssetAttachment[] | null>(null);
  // Each opening reads again: the file may have gone elsewhere since the last.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setUses(null);
  }

  useEffect(() => {
    if (!open || assetId === null) return;
    let live = true;
    getAssetUses(assetId)
      .then((result) => {
        if (live && !isActionError(result)) setUses(result);
      })
      .catch(() => {
        // The sentence that names nothing stands.
      });
    return () => {
      live = false;
    };
  }, [assetId, open]);

  if (!uses) return "The file comes off everything it is attached to.";
  const others = uses.filter(
    (use) => !here.some(({ kind, id }) => kind === use.kind && id === use.id)
  );
  return others.length === 0
    ? "The file isn’t on anything else."
    : `The file also comes off ${nameUses(others)}.`;
}
