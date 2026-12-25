import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { customField } from "@/fields/custom-field-fixture";
import type { Status } from "@workspace/api/api";
import type { ComponentProps } from "react";

const createTrack = mock(async () => ({ id: 1, title: "Track" }));
mock.module("@/actions/tracks", () => ({ createTrack }));

const push = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const toastSuccess = mock();
const toastError = mock();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

// The block editor only mounts once hydrated; keeping it unhydrated in tests
// avoids pulling BlockNote's browser-only editor into happy-dom.
mock.module("@workspace/ui/hooks/use-hydrated", () => ({
  useHydrated: () => false,
}));

const { TrackForm } = await import("./TrackForm");
const { dropFormDraft } = await import("./components/form-drafts");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");

afterEach(() => {
  cleanup();
  for (const collection of ["", "4"]) dropFormDraft(`track:1:${collection}`);
  createTrack.mockClear();
  push.mockClear();
  toastSuccess.mockClear();
  toastError.mockClear();
});

async function renderTrackForm(
  statuses: Status[] = [],
  props: Partial<ComponentProps<typeof TrackForm>> = {}
) {
  await act(async () => {
    render(
      <TrackForm
        projectId={1}
        statusesProm={Promise.resolve(statuses)}
        {...props}
      />
    );
  });
}

const mixing: Status = {
  id: 7,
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

const submit = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create track" }));
  });

const title = () =>
  screen.getByLabelText("Title (required)") as HTMLInputElement;

async function pickCollection(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByLabelText("Collection"));
  });
  const option = screen.getByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option);
    fireEvent.click(option);
  });
}

describe("TrackForm", () => {
  it("submits blank artists as [] and the project's first status", async () => {
    await renderTrackForm([mixing]);

    fireEvent.change(screen.getByLabelText("Title (required)"), {
      target: { value: "You Don't Know You're Beautiful" },
    });
    await submit();

    expect(createTrack).toHaveBeenCalledWith(
      expect.objectContaining({ artists: [], statusId: 7 })
    );
  });

  it("refuses to submit without a status", async () => {
    await renderTrackForm([]);

    fireEvent.change(screen.getByLabelText("Title (required)"), {
      target: { value: "You Don't Know You're Beautiful" },
    });
    await submit();

    expect(screen.getByText("Required")).toBeTruthy();
    expect(createTrack).not.toHaveBeenCalled();
  });

  it("shows 'Must be a number' for a non-numeric track position", async () => {
    await renderTrackForm([mixing], { collectionId: 4 });

    fireEvent.change(screen.getByLabelText("Title (required)"), {
      target: { value: "You Don't Know You're Beautiful" },
    });
    fireEvent.change(screen.getByLabelText("Track position"), {
      target: { value: "abc" },
    });
    await submit();

    expect(screen.getByText("Must be a number")).toBeTruthy();
    expect(createTrack).not.toHaveBeenCalled();
  });

  describe("choosing a collection", () => {
    const collections = [
      { id: 4, title: "Debut EP" },
      { id: 5, title: "Singles" },
    ];

    it("asks for a position only once a collection is chosen, and adds the track to it", async () => {
      await renderTrackForm([mixing], { collections });
      expect(screen.queryByLabelText("Track position")).toBeNull();

      fireEvent.change(title(), { target: { value: "Neon Rain" } });
      await pickCollection("Singles");
      fireEvent.change(screen.getByLabelText("Track position"), {
        target: { value: "3" },
      });
      await submit();

      expect(createTrack).toHaveBeenCalledWith(
        expect.objectContaining({ collectionId: 5, trackPosition: 3 })
      );
    });

    it("starts in the collection it was opened from, which can be taken off again", async () => {
      await renderTrackForm([mixing], { collections, collectionId: 4 });
      expect(screen.getByLabelText("Collection").textContent).toContain(
        "Debut EP"
      );

      fireEvent.change(title(), { target: { value: "Neon Rain" } });
      fireEvent.change(screen.getByLabelText("Track position"), {
        target: { value: "3" },
      });
      await pickCollection("No collection");
      expect(screen.queryByLabelText("Track position")).toBeNull();
      await submit();

      const body = (createTrack.mock.calls[0] as unknown[])[0] as Record<
        string,
        unknown
      >;
      expect(body.collectionId).toBeUndefined();
      expect(body.trackPosition).toBeUndefined();
    });

    it("tells two collections of the same title apart", async () => {
      await renderTrackForm([mixing], {
        collections: [
          { id: 4, title: "Demos" },
          { id: 9, title: "Demos" },
        ],
      });
      fireEvent.change(title(), { target: { value: "Neon Rain" } });
      await pickCollection("Demos (#9)");
      await submit();

      expect(createTrack).toHaveBeenCalledWith(
        expect.objectContaining({ collectionId: 9 })
      );
    });
  });

  it("credits the project by name until it sets default artists", async () => {
    await renderTrackForm([mixing], { projectName: "Night Bus" });

    expect((screen.getByLabelText("Artists") as HTMLInputElement).value).toBe(
      "Night Bus"
    );
  });

  it("folds the distribution details away until they are asked for", async () => {
    await renderTrackForm([mixing]);
    const details = screen.getByRole("button", {
      name: "Distribution & details",
    });
    expect(details.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
  });

  describe("left half filled", () => {
    it("comes back as it was, and empties on Start again", async () => {
      await renderTrackForm([mixing]);
      fireEvent.change(title(), { target: { value: "Half an idea" } });
      cleanup();

      await renderTrackForm([mixing]);
      expect(title().value).toBe("Half an idea");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Start again" }));
      });
      expect(title().value).toBe("");
      cleanup();

      await renderTrackForm([mixing]);
      expect(title().value).toBe("");
    });

    it("keeps nothing after Cancel or once the track is made", async () => {
      await renderTrackForm([mixing], { onCancel: () => {} });
      fireEvent.change(title(), { target: { value: "Never mind" } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      });
      cleanup();

      await renderTrackForm([mixing]);
      expect(title().value).toBe("");
      fireEvent.change(title(), { target: { value: "Neon Rain" } });
      await submit();
      cleanup();

      await renderTrackForm([mixing]);
      expect(title().value).toBe("");
    });

    it("does not bring back another project's track", async () => {
      await renderTrackForm([mixing]);
      fireEvent.change(title(), { target: { value: "Half an idea" } });
      cleanup();

      await renderTrackForm([mixing], { projectId: 2 });
      expect(title().value).toBe("");
      expect(screen.queryByRole("button", { name: "Start again" })).toBeNull();
    });
  });

  it("starts with the title focused", async () => {
    await renderTrackForm([mixing]);

    expect(document.activeElement === title()).toBe(true);
  });

  describe("with the project's defaults", () => {
    async function renderWithDefaults(
      values: Record<string, unknown>,
      statuses: Status[] = [mixing]
    ) {
      await act(async () => {
        render(
          <SettingsProvider initial={effectiveSettings(values, "v1")}>
            <TrackForm projectId={1} statusesProm={Promise.resolve(statuses)} />
          </SettingsProvider>
        );
      });
    }

    it("starts a new track with the default status, artists and explicit", async () => {
      await renderWithDefaults({
        "project-defaults.trackStatusId": 7,
        "project-defaults.artists": ["Ana", "Bo"],
        "project-defaults.explicit": true,
      });

      expect(screen.queryByText("— none —")).toBeNull();
      expect(document.getElementById("statusId")?.textContent).toMatch(
        /mixing/i
      );
      expect((screen.getByLabelText("Artists") as HTMLInputElement).value).toBe(
        "Ana, Bo"
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Distribution & details" })
      );
      expect(
        (screen.getByRole("checkbox", { name: "Explicit" }) as HTMLInputElement)
          .checked
      ).toBe(true);

      fireEvent.change(screen.getByLabelText("Title (required)"), {
        target: { value: "Neon Rain" },
      });
      await submit();

      expect(createTrack).toHaveBeenCalledWith(
        expect.objectContaining({
          artists: ["Ana", "Bo"],
          statusId: 7,
          explicit: true,
        })
      );
    });

    it("starts with the project's first status when the default one is gone", async () => {
      await renderWithDefaults({ "project-defaults.trackStatusId": 99 });

      expect(document.getElementById("statusId")?.textContent).toMatch(
        /mixing/i
      );
    });
  });

  describe("with the project's custom fields", () => {
    const fields = [
      customField(2, "Energy", "number"),
      customField(6, "Notes on mix", "text"),
    ];

    async function renderWithFields() {
      await act(async () => {
        render(
          <TrackForm
            projectId={1}
            statusesProm={Promise.resolve([mixing])}
            customFields={fields}
          />
        );
      });
      fireEvent.change(screen.getByLabelText("Title (required)"), {
        target: { value: "Neon Rain" },
      });
    }

    it("offers a row per field, each optional", async () => {
      await renderWithFields();
      await submit();

      expect(screen.getByLabelText("Energy")).toBeTruthy();
      expect(screen.getByLabelText("Notes on mix")).toBeTruthy();
      const body = (createTrack.mock.calls[0] as unknown[])[0] as Record<
        string,
        unknown
      >;
      expect(body.fields).toBeUndefined();
      expect(body.cf_2).toBeUndefined();
    });

    it("sends the fields it filled in the fields bag, typed", async () => {
      await renderWithFields();
      fireEvent.change(screen.getByLabelText("Energy"), {
        target: { value: "7" },
      });
      await submit();

      expect(createTrack).toHaveBeenCalledWith(
        expect.objectContaining({ fields: { cf_2: 7 } })
      );
    });

    it("refuses a value the field's kind does not read", async () => {
      await renderWithFields();
      fireEvent.change(screen.getByLabelText("Energy"), {
        target: { value: "loud" },
      });
      await submit();

      expect(screen.getByText("Must be a number")).toBeTruthy();
      expect(createTrack).not.toHaveBeenCalled();
    });
  });
});
