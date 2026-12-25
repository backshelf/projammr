import { describe, expect, it } from "bun:test";
import type { Status } from "@workspace/api/api";
import type { ResolverOptions } from "react-hook-form";

import type { FieldSpec } from "./EntityForm";
import { fieldKindResolver } from "./field-resolver";

const options = {
  fields: {},
  shouldUseNativeValidation: false,
} as unknown as ResolverOptions<Record<string, unknown>>;

describe("fieldKindResolver", () => {
  it("awaits a status spec's statuses promise, accepting listed ids and rejecting unlisted ones", async () => {
    type StatusDraft = { statusId: string };
    type StatusParsed = { statusId: number };
    const mixing: Status = {
      id: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      name: "Mixing",
      percentage: 40,
      rank: 0,
      description: null,
      // eslint-disable-next-line no-restricted-syntax -- a status's own colourHex, not a class name
      colourHex: "#336699",
      projectId: null,
    };
    const statusOptions = options as unknown as ResolverOptions<StatusDraft>;

    const valid = await fieldKindResolver<StatusDraft, StatusParsed>([
      {
        kind: "field-kind",
        name: "statusId",
        field: "status",
        label: "Status",
        statuses: Promise.resolve([mixing]),
      },
    ])({ statusId: "1" }, undefined, statusOptions);
    expect(valid.errors).toEqual({});
    expect(valid.values).toEqual({ statusId: 1 });

    const invalid = await fieldKindResolver<StatusDraft, StatusDraft>([
      {
        kind: "field-kind",
        name: "statusId",
        field: "status",
        label: "Status",
        statuses: Promise.resolve([]),
      },
    ])({ statusId: "1" }, undefined, statusOptions);
    expect(invalid.errors.statusId?.message).toBe("Not a status");
  });

  it("nests a custom spec's validate errors by field path", async () => {
    type LinksDraft = { links: { name: string; url: string }[] };
    const linksFields: FieldSpec<LinksDraft>[] = [
      {
        kind: "custom",
        key: "links",
        render: () => null,
        validate: (value) => {
          const links = value as { name: string; url: string }[];
          const errors: Record<string, string> = {};
          links.forEach((link, index) => {
            if (!link.name) errors[`links.${index}.name`] = "Name this link";
          });
          return errors;
        },
      },
    ];
    const linksOptions = options as unknown as ResolverOptions<LinksDraft>;

    const result = await fieldKindResolver<LinksDraft, LinksDraft>(linksFields)(
      { links: [{ name: "", url: "https://example.com" }] },
      undefined,
      linksOptions
    );

    expect(result.errors.links?.[0]?.name?.message).toBe("Name this link");
  });
});
