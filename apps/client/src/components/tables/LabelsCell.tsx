"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { getContrastColour } from "@/lib/css-utils";
import { setEntityLabels } from "@/entities/mutations";
import { useMutate } from "@/hooks/use-mutate";
import { useProject } from "@/hooks/use-project-role";
import { settingsHref } from "@/lib/settings/href";
import { withFilters } from "@/lib/table-params";
import { Plus, Tag } from "@backshelf/icons";
import type { Label, TableEntityKind } from "@workspace/api/api";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import {
  ResponsivePicker,
  ResponsivePickerContent,
  ResponsivePickerCreate,
  ResponsivePickerEmpty,
  ResponsivePickerFooter,
  ResponsivePickerItem,
  ResponsivePickerList,
  ResponsivePickerSearch,
  ResponsivePickerTrigger,
} from "@workspace/ui/components/responsive-picker";
import { cn } from "@workspace/ui/lib/utils";
import { useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { isActionError } from "@workspace/api/lib/action-result";

import { OverflowChipList } from "./OverflowChipList";

// One identity for the absent case, so the memos below actually memoise.
const NO_LABELS: Label[] = [];

/** One write of an entity's labels: the full set it should hold, plus names to create into it. */
type LabelWrite = { labels: Label[]; names: string[] };

function LabelBadge({
  label,
  href,
}: {
  label: Label;
  /** Makes the badge a link. */
  href?: string;
}) {
  // The resolved theme, not the OS preference: reading `matchMedia` during
  // render both ignores an explicit light/dark choice and renders differently
  // on the server, which breaks hydration.
  const style = {
    backgroundColor: label.colourHex,
    color: getContrastColour(label.colourHex),
  };
  const className = "block max-w-48 min-w-0 shrink truncate";
  return href ? (
    <Badge
      asChild
      style={style}
      className={cn(className, "motion-ink hover:opacity-80")}
    >
      <AppLink href={href} title={label.name}>
        {label.name}
      </AppLink>
    </Badge>
  ) : (
    <Badge style={style} className={className} title={label.name}>
      {label.name}
    </Badge>
  );
}

/**
 * A table cell that shows an entity's labels as coloured badges and, on click,
 * opens a picker over the project's label vocabulary. Toggling an option or
 * typing a new name writes the entity's full label set through the API.
 */
export function LabelsCell({
  entityType,
  entityId,
  labels,
  projectLabels,
  listHref,
}: {
  entityType: TableEntityKind;
  entityId: number;
  /** Absent on a hierarchy sub-row whose parent list query didn't hydrate it. */
  labels?: Label[];
  projectLabels?: Label[];
  /** A list page that filters by label; each badge links to it narrowed to its own label. */
  listHref?: string;
}) {
  const mutate = useMutate();
  const { id: projectId, can } = useProject();
  const canEdit = can?.("editor") ?? true;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const desiredLabelsRef = useRef<Label[] | null>(null);
  const pendingNextRef = useRef<LabelWrite | null>(null);

  const rowLabels = labels ?? NO_LABELS;
  const vocabulary = projectLabels ?? NO_LABELS;

  // Holds the last server-confirmed label set so a debounced route refresh
  // does not revert optimistic chips between mutation completion and refresh.
  const [seenLabels, setSeenLabels] = useState(rowLabels);
  const [committedLabels, setCommittedLabels] = useState(rowLabels);
  if (seenLabels !== rowLabels) {
    setSeenLabels(rowLabels);
    setCommittedLabels(rowLabels);
  }

  const [optimisticLabels, setOptimisticLabels] =
    useOptimistic(committedLabels);
  const [, startTransition] = useTransition();

  const selectedIds = useMemo(
    () => new Set(optimisticLabels.map((l) => l.id)),
    [optimisticLabels]
  );

  const filtered = useMemo(() => {
    const q = draft.trim().toLowerCase();
    return q
      ? vocabulary.filter((l) => l.name.toLowerCase().includes(q))
      : vocabulary;
  }, [vocabulary, draft]);

  const exactMatch = vocabulary.some(
    (l) => l.name.toLowerCase() === draft.trim().toLowerCase()
  );

  /**
   * Runs one label write at a time. Each replaces the whole set, so a write that
   * overlapped another would drop what the other added; whatever is asked for
   * meanwhile waits in `pendingNextRef` and goes out as the next one.
   */
  function flushWrites(initial: LabelWrite): Promise<void> {
    const run = (async () => {
      let target: LabelWrite | null = initial;
      try {
        while (target) {
          const current: LabelWrite = target;
          const result = await mutate(
            setEntityLabels(entityType, entityId, {
              labelIds: current.labels.map((l) => l.id),
              ...(current.names.length > 0 ? { names: current.names } : {}),
            })
          );
          if (isActionError(result)) {
            pendingNextRef.current = null;
            toast.error(`Failed to update labels: ${result.error}`);
            return;
          }
          const saved = Array.isArray(result) ? result : current.labels;
          setCommittedLabels(saved);
          target = pendingNextRef.current;
          pendingNextRef.current = null;
          if (target && current.names.length > 0) {
            // Whatever queued up behind a create was chosen before the created
            // label had an id, so it is added to that set here.
            const known = new Set(
              [...current.labels, ...target.labels].map((l) => l.id)
            );
            const labels = [
              ...target.labels,
              ...saved.filter((l) => !known.has(l.id)),
            ];
            target = { ...target, labels };
            desiredLabelsRef.current = labels;
            startTransition(() => setOptimisticLabels(labels));
          }
        }
      } catch {
        pendingNextRef.current = null;
        toast.error("Failed to update labels");
      } finally {
        desiredLabelsRef.current = null;
        inFlightRef.current = null;
      }
    })();
    inFlightRef.current = run;
    return run;
  }

  function toggle(id: number) {
    const base = desiredLabelsRef.current ?? optimisticLabels;
    let nextLabels: Label[];
    if (base.some((l) => l.id === id)) {
      nextLabels = base.filter((l) => l.id !== id);
    } else {
      const found = vocabulary.find((l) => l.id === id);
      if (!found) return;
      nextLabels = [...base, found];
    }
    desiredLabelsRef.current = nextLabels;
    const write: LabelWrite = {
      labels: nextLabels,
      names: pendingNextRef.current?.names ?? [],
    };
    if (inFlightRef.current) pendingNextRef.current = write;
    startTransition(async () => {
      setOptimisticLabels(nextLabels);
      await (inFlightRef.current ?? flushWrites(write));
    });
  }

  async function addNew() {
    if (creatingRef.current) return;
    const name = draft.trim();
    if (!name) return;
    const labels = desiredLabelsRef.current ?? optimisticLabels;
    const write: LabelWrite = { labels, names: [name] };
    desiredLabelsRef.current = labels;
    creatingRef.current = true;
    setCreating(true);
    setDraft("");
    if (inFlightRef.current) pendingNextRef.current = write;
    await (inFlightRef.current ?? flushWrites(write));
    creatingRef.current = false;
    setCreating(false);
  }

  return (
    <OverflowChipList
      items={optimisticLabels}
      getKey={(label) => label.id}
      overflowLabel="labels"
      renderItem={(label) => (
        <LabelBadge
          label={label}
          href={listHref && withFilters(listHref, { label: label.id })}
        />
      )}
      trailing={
        canEdit ? (
          <ResponsivePicker
            open={open}
            onOpenChange={setOpen}
            closeOnSelect={false}
          >
            <ResponsivePickerTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="Edit labels"
                className="size-6 shrink-0 in-[td]:coarse:min-h-0"
              >
                {optimisticLabels.length ? (
                  <Plus size={14} />
                ) : (
                  <Tag size={14} />
                )}
              </Button>
            </ResponsivePickerTrigger>
            <ResponsivePickerContent
              title="Labels"
              align="start"
              desktopClassName="w-64 p-2"
            >
              <ResponsivePickerSearch
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Filter or create…"
                aria-label="Filter or create labels"
                className="h-7"
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !creating &&
                    draft.trim() &&
                    !exactMatch
                  ) {
                    addNew();
                  }
                }}
              />
              <ResponsivePickerList className="max-h-56">
                {filtered.map((label) => (
                  <ResponsivePickerItem
                    key={label.id}
                    selected={selectedIds.has(label.id)}
                    onSelect={() => toggle(label.id)}
                    icon={
                      <span
                        aria-hidden
                        className="size-3 shrink-0 rounded-full border"
                        style={{
                          backgroundColor: selectedIds.has(label.id)
                            ? label.colourHex
                            : "transparent",
                          borderColor: label.colourHex,
                        }}
                      />
                    }
                  >
                    {label.name}
                  </ResponsivePickerItem>
                ))}
                {draft.trim() && !exactMatch && (
                  <ResponsivePickerCreate disabled={creating} onSelect={addNew}>
                    Create “{draft.trim()}”
                  </ResponsivePickerCreate>
                )}
                {filtered.length === 0 && !draft.trim() && (
                  <ResponsivePickerEmpty>No labels yet.</ResponsivePickerEmpty>
                )}
              </ResponsivePickerList>
              {/* Renaming, recolouring and deleting labels is an editor's. */}
              {can("editor") && (
                <ResponsivePickerFooter>
                  <AppLink
                    href={settingsHref({
                      section: "project",
                      projectId,
                      group: "labels",
                    })}
                    className="flex min-h-11 items-center rounded px-1.5 py-1 text-small text-ink-soft hover:bg-ink/4 md:min-h-0"
                  >
                    Manage labels
                  </AppLink>
                </ResponsivePickerFooter>
              )}
            </ResponsivePickerContent>
          </ResponsivePicker>
        ) : undefined
      }
    />
  );
}
