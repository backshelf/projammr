import type { Activity } from "@workspace/api/api";
import {
  cleanup,
  fireEvent,
  render as renderDom,
  screen,
} from "@testing-library/react";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LOW, NONE, SEEDED_SCALE, URGENT } from "@/fields/priority-fixture";
import { customField } from "@/fields/custom-field-fixture";

import { ActivityList, type ActivityVocabularies } from "./ActivityList";

const row = (overrides: Partial<Activity>): Activity => ({
  id: 1,
  createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
  projectId: 1,
  entityType: "track",
  entityId: 7,
  userId: "u1",
  action: "created",
  changes: null,
  commentId: null,
  user: null,
  entityName: "Intro",
  comment: null,
  ...overrides,
});

const format = defaultFormatters("UTC");

const render = (
  rows: Activity[],
  vocabularies?: ActivityVocabularies,
  projectId?: number
) =>
  renderToStaticMarkup(
    <ActivityList
      rows={rows}
      format={format}
      projectId={projectId}
      vocabularies={vocabularies}
    />
  );

const VOCABULARIES: ActivityVocabularies = {
  statuses: [
    { id: 3, name: "Writing" },
    { id: 4, name: "Mixing" },
  ],
  priorityLevels: SEEDED_SCALE,
};

const change = (field: string, from: unknown, to: unknown) =>
  row({
    action: "updated",
    changes: {
      [field]: { from, to },
      // A second field, so the row prints each change with its field name.
      bpm: { from: 120, to: 124 },
    },
  });

describe("ActivityList", () => {
  it("resolves status and priority ids to vocabulary names without affecting other numeric fields", () => {
    const html = render(
      [
        change("statusId", 3, 4),
        change("priorityId", LOW.id, URGENT.id),
        change("trackNumber", LOW.id, URGENT.id),
      ],
      VOCABULARIES
    );
    expect(html).toMatch(
      /Status: <span[^>]*>Writing<\/span> → <span[^>]*>Mixing/
    );
    expect(html).toMatch(
      /Priority: <span[^>]*>Low<\/span> → <span[^>]*>Urgent/
    );
    expect(html).not.toContain("priorityId");
    expect(html).toContain(`>${URGENT.id}<`);
  });

  it("falls back to raw ids when a level is deleted or no vocabulary is provided", () => {
    const deletedLevel = render(
      [change("priorityId", 99, NONE.id)],
      VOCABULARIES
    );
    expect(deletedLevel).toMatch(
      /Priority: <span[^>]*>99<\/span> → <span[^>]*>None/
    );

    const noVocab = render([change("priorityId", LOW.id, URGENT.id)]);
    expect(noVocab).toMatch(
      new RegExp(
        `Priority: <span[^>]*>${LOW.id}</span> → <span[^>]*>${URGENT.id}`
      )
    );
  });

  it("shows a comment row's excerpt and links entity names and formatted timestamps while leaving deleted rows as plain text", () => {
    const html = render(
      [
        row({
          action: "commented",
          commentId: 42,
          comment: {
            excerpt: "Too quiet here",
            positionMs: 112_000,
            version: 3,
            fromGuest: false,
          },
        }),
        row({
          id: 2,
          entityType: "collection",
          entityId: 9,
          entityName: "Night Drive",
          action: "updated",
        }),
        row({
          id: 3,
          entityType: "session",
          entityId: 12,
          entityName: "Final.als",
          action: "created",
        }),
        row({
          id: 4,
          entityType: "track",
          entityId: 99,
          entityName: "Gone Track",
          action: "deleted",
        }),
      ],
      undefined,
      5
    );
    expect(html).toContain("Too quiet here");
    expect(html).toContain('href="/project/5/track/7"');
    expect(html).toContain(">Intro<");
    expect(html).toContain(
      'href="/project/5/track/7?version=3&amp;t=112&amp;comment=42"'
    );
    expect(html).toContain(">1:52<");
    expect(html).toContain('href="/project/5/collection/9"');
    expect(html).toContain('href="/project/5/session/12"');
    expect(html).not.toContain("/project/5/track/99");
    expect(html).toContain("deleted track Gone Track");
  });

  it("says a comment came from a guest, ahead of the name they chose", () => {
    const html = render([
      row({
        action: "commented",
        commentId: 43,
        user: { id: "g1", name: "Dana", image: null },
        comment: {
          excerpt: "Love it",
          positionMs: null,
          version: null,
          fromGuest: true,
        },
      } as Partial<Activity>),
    ]);
    expect(html).toContain("Guest <bdi>Dana</bdi> commented on");
  });

  describe("a custom field's change", () => {
    const fields: ActivityVocabularies = {
      customFields: [
        customField(1, "Mood", "select", [
          { id: "a1", label: "Dark" },
          { id: "b2", label: "Mellow" },
        ]),
        customField(4, "Cleared", "checkbox"),
        customField(2, "Energy", "number"),
      ],
    };

    it("resolves field names, select labels, checkboxes, and cleared values", () => {
      const html = render(
        [
          change("cf_1", "a1", "b2"),
          change("cf_4", false, true),
          change("cf_2", 7, null),
        ],
        fields
      );
      expect(html).toMatch(/Mood: <span[^>]*>Dark<\/span> → <span[^>]*>Mellow/);
      expect(html).not.toContain("cf_1");
      expect(html).toMatch(/Cleared: <span[^>]*>No<\/span> → <span[^>]*>Yes/);
      expect(html).toMatch(/Energy: <span[^>]*>7<\/span> → <span[^>]*>—/);
    });

    it("keeps the key and raw values of a field deleted since", () => {
      const html = render([change("cf_9", "x", "y")], fields);
      expect(html).toMatch(/cf_9: <span[^>]*>x<\/span> → <span[^>]*>y/);
    });
  });

  describe("filtering and pagination", () => {
    afterEach(cleanup);

    it("filters entries by action category and paginates with Show more", () => {
      const rows = [
        row({ id: 1, action: "created", entityName: "Track One" }),
        row({ id: 2, action: "commented", entityName: "Track Two" }),
        row({ id: 3, action: "updated", entityName: "Track Three" }),
      ];

      renderDom(
        <ActivityList rows={rows} format={format} projectId={1} pageSize={2} />
      );

      expect(screen.getByText("Track One")).toBeTruthy();
      expect(screen.getByText("Track Two")).toBeTruthy();
      expect(screen.queryByText("Track Three")).toBeNull();

      fireEvent.click(
        screen.getByRole("button", { name: "Show more (1 remaining)" })
      );
      expect(screen.getByText("Track Three")).toBeTruthy();

      fireEvent.change(screen.getByLabelText("Filter activity"), {
        target: { value: "comments" },
      });
      expect(screen.getByText("Track Two")).toBeTruthy();
      expect(screen.queryByText("Track One")).toBeNull();
    });

    it("resets an active category filter when rows update and that category disappears", () => {
      const initial = [
        row({ id: 1, action: "created", entityName: "Track One" }),
        row({ id: 2, action: "commented", entityName: "Track Two" }),
      ];

      const { rerender } = renderDom(
        <ActivityList rows={initial} format={format} projectId={1} />
      );

      fireEvent.change(screen.getByLabelText("Filter activity"), {
        target: { value: "comments" },
      });
      expect(screen.queryByText("Track One")).toBeNull();

      rerender(
        <ActivityList
          rows={[row({ id: 1, action: "created", entityName: "Track One" })]}
          format={format}
          projectId={1}
        />
      );

      expect(screen.getByText("Track One")).toBeTruthy();
      expect(screen.queryByLabelText("Filter activity")).toBeNull();
    });
  });
});
