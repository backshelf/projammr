"use client";

import { createTrack } from "@/actions/tracks";
import {
  EntityForm,
  type FieldSpec,
  useEntityForm,
} from "@/components/forms/components/EntityForm";
import {
  customFieldDefaults,
  type CustomFieldDrafts,
  customFieldSpecs,
} from "@/components/forms/components/custom-field-specs";
import { useDefaultStatusRaw } from "@/components/forms/components/default-status";
import { bagCustomFields } from "@/fields/custom-field";
import { useSetting } from "@/lib/settings/provider";
import { richTextDocument } from "@/lib/rich-text";
import { hrefFromParsedRoute } from "@/lib/utils";
import type {
  ActionError,
  CollectionSummary,
  CustomField,
  Status,
} from "@workspace/api/api";

type TrackFormDraft = {
  title: string;
  collection: string;
  notes: string;
  artists: string;
  trackPosition: string;
  releaseDate: string;
  isrc: string;
  iswc: string;
  statusId: string;
  explicit: string;
} & CustomFieldDrafts;

type TrackFormValues = {
  title: string;
  /** Absent where the form has no picker. */
  collection?: string | null;
  notes: string;
  artists: string[];
  /** Absent unless a collection is chosen. */
  trackPosition?: number | null;
  releaseDate: string | null;
  isrc: string | null;
  iswc: string | null;
  statusId: number | null;
  explicit: boolean;
};

const NO_COLLECTION = { value: "none", label: "No collection" };

/**
 * The project's collections as options. The picker's raw text is an option's
 * label, so two collections of one title are told apart by their number.
 */
function collectionOptions(collections: readonly CollectionChoice[]) {
  const titles = new Map<string, number>();
  for (const { title } of collections) {
    titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  return [
    NO_COLLECTION,
    ...collections.map(({ id, title }) => ({
      value: String(id),
      label:
        (titles.get(title) ?? 0) > 1 || title === NO_COLLECTION.label
          ? `${title} (#${id})`
          : title,
    })),
  ];
}

const NO_CHOICES: readonly CollectionChoice[] = [];

type CollectionChoice = Pick<CollectionSummary, "id" | "title">;

export const TrackForm = ({
  projectId,
  projectName,
  collectionId,
  collections,
  statusesProm,
  initialTitle,
  customFields = [],
  onStay,
  onCancel,
}: {
  projectId: number;
  /** Credited as the artist when the project sets no default ones. */
  projectName?: string;
  /** The collection the track goes in, or starts in where `collections` offers a choice. */
  collectionId?: number;
  /** The project's collections to choose from; without them `collectionId` is fixed. */
  collections?: readonly CollectionChoice[];
  statusesProm: Promise<Status[] | ActionError>;
  initialTitle?: string;
  /** The project's track fields, each an optional row after the built-in ones. */
  customFields?: readonly CustomField[];
  /** Closes the dialog the form sits in, when it sits in one. */
  onStay?: () => void;
  /** Closes an embedded modal instead of calling `router.back()`. */
  onCancel?: () => void;
}) => {
  const defaultStatusId = useDefaultStatusRaw(
    "project-defaults.trackStatusId",
    statusesProm
  );
  const defaultArtists = useSetting("project-defaults.artists");
  const defaultExplicit = useSetting("project-defaults.explicit");

  const options = collectionOptions(collections ?? NO_CHOICES);
  const trackPosition: FieldSpec<TrackFormDraft> = {
    kind: "field-kind",
    name: "trackPosition",
    field: "number",
    label: "Track position",
    hint: "Left blank, it goes last",
    config: { placeholder: "#" },
  };

  const fields: FieldSpec<TrackFormDraft>[] = [
    {
      name: "title",
      label: "Title (required)",
      type: "title",
      placeholder: "You Don't Know You're Beautiful",
    },
    {
      kind: "field-kind",
      name: "artists",
      field: "list",
      label: "Artists",
      hint: "Separate artist names by commas",
      config: { placeholder: "Comma-separated names" },
    },
    ...(collections && collections.length > 0
      ? [
          {
            kind: "pair" as const,
            fields: [
              {
                kind: "field-kind" as const,
                name: "collection" as const,
                field: "select" as const,
                label: "Collection",
                hint: "Optional. A track can join more later",
                config: { options, placeholder: NO_COLLECTION.label },
              },
              {
                kind: "when" as const,
                name: "collection" as const,
                test: (raw: unknown) =>
                  raw !== "" && raw !== NO_COLLECTION.label,
                field: trackPosition,
              },
            ],
          },
        ]
      : collectionId !== undefined
        ? [trackPosition]
        : []),
    {
      kind: "field-kind",
      name: "statusId",
      field: "status",
      label: "Status",
      hint: "Where this track sits in your pipeline",
      required: true,
      statuses: statusesProm,
    },
    {
      kind: "disclosure",
      key: "distribution",
      label: "Distribution & details",
      fields: [
        {
          name: "notes",
          label: "Notes",
          type: "blocknote",
          blocknotePlaceholder: "Your notes here...",
        },
        {
          kind: "pair",
          fields: [
            {
              kind: "field-kind",
              name: "isrc",
              field: "text",
              label: "ISRC",
              config: { placeholder: "USXX12300000" },
            },
            {
              kind: "field-kind",
              name: "iswc",
              field: "text",
              label: "ISWC",
              config: { placeholder: "T-00000000000" },
            },
          ],
        },
        {
          kind: "pair",
          fields: [
            {
              kind: "field-kind",
              name: "releaseDate",
              field: "date",
              label: "Release date",
            },
            {
              kind: "field-kind",
              name: "explicit",
              field: "checkbox",
              label: "Explicit",
            },
          ],
        },
        ...customFieldSpecs<TrackFormDraft>(customFields),
      ],
    },
  ];

  const defaultValues: TrackFormDraft = {
    title: initialTitle ?? "",
    collection:
      options.find((option) => option.value === String(collectionId))?.label ??
      "",
    notes: "",
    artists:
      defaultArtists.length > 0
        ? defaultArtists.join(", ")
        : (projectName ?? ""),
    trackPosition: "",
    releaseDate: "",
    isrc: "",
    iswc: "",
    statusId: defaultStatusId,
    explicit: String(defaultExplicit),
    ...customFieldDefaults(customFields),
  };

  const { form, onSubmit, discardDraft, restored } = useEntityForm({
    fields,
    defaultValues,
    // A collection the form starts in is part of what is being made, so a
    // draft left elsewhere does not stand in for it.
    draftKey: `track:${projectId}:${collectionId ?? ""}`,
    ignoreDraft: initialTitle !== undefined,
    submit: ({ collection, ...data }: TrackFormValues) => {
      const chosen =
        collection == null || collection === NO_COLLECTION.value
          ? undefined
          : Number(collection);
      return createTrack({
        ...bagCustomFields(data),
        notes: richTextDocument(data.notes),
        trackPosition: data.trackPosition ?? undefined,
        statusId: data.statusId ?? undefined,
        projectId,
        collectionId: collections ? chosen : collectionId,
      });
    },
    created: (track) => `Created track ${track.title}`,
    createdHref: (track) =>
      hrefFromParsedRoute(
        { kind: "track", trackId: track.id, collectionId: track.collectionId },
        projectId
      ),
    onStay,
  });

  return (
    <EntityForm
      id="new-track-form"
      form={form}
      onSubmit={onSubmit}
      fields={fields}
      submitLabel="Create track"
      busyLabel="Creating…"
      discardDraft={discardDraft}
      restored={restored}
      onCancel={onCancel ?? onStay}
    />
  );
};
