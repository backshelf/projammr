"use client";

import { CollapsibleSection } from "@workspace/ui/components/layout/collapsible-section";
import { Rows } from "@workspace/ui/components/layout/rows";
import { SETTINGS, type SettingKey } from "@workspace/settings";
import type { ReactNode } from "react";
import type { HubGroupEntry } from "./layout";
import { SettingRow } from "./SettingRow";
import type { HubRowRef } from "./types";

/** The id a group's rows carry, where focus goes once they are reset. */
export const groupAnchor = (id: string) => `group-${id}`;

/** A line under a setting's row, by key. */
type RowNotes = Partial<Record<SettingKey, ReactNode>>;

function GroupRows({
  rows,
  notes,
}: {
  rows: readonly HubRowRef[];
  notes?: RowNotes;
}) {
  return (
    <Rows>
      {rows.map(({ key, scope }) => (
        <SettingRow
          key={`${scope}:${key}`}
          definition={SETTINGS[key]}
          scope={scope}
          anchored
          note={notes?.[key]}
        />
      ))}
    </Rows>
  );
}

/**
 * The rows of a group's page, each anchored by its key. A group in parts folds
 * each one under its head, with a count of its rows.
 */
export function SettingGroupView({
  group,
  notes,
}: {
  group: HubGroupEntry;
  notes?: RowNotes;
}) {
  return (
    <section id={groupAnchor(group.id)} aria-label={group.label}>
      {group.parts ? (
        <div className="flex flex-col gap-5">
          {group.parts.map((part) => (
            <CollapsibleSection
              key={part.id}
              label={part.label}
              count={part.rows.length}
              defaultOpen={false}
            >
              <GroupRows rows={part.rows} notes={notes} />
            </CollapsibleSection>
          ))}
        </div>
      ) : (
        <GroupRows rows={group.rows} notes={notes} />
      )}
    </section>
  );
}
