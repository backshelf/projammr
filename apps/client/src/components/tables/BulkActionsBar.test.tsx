import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { Label, PriorityLevel } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { LEVEL_COLOURS, scaleLevel } from "@/fields/priority-fixture";
import { customField } from "@/fields/custom-field-fixture";

import { BulkActionsBar } from "./BulkActionsBar";
import { bulkFieldOf } from "./use-bulk-set-field-form";

const LABELS: Label[] = [
  {
    id: 1,
    name: "Mix Ready",
    // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
    colourHex: "#94A3B8",
    projectId: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: 2,
    name: "Needs Vocals",
    // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
    colourHex: "#94A3B8",
    projectId: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

// A user-defined scale with no seeded names, so nothing here leans on them.
const LEVELS: PriorityLevel[] = [
  scaleLevel(21, "Someday", 0, { colour: LEVEL_COLOURS.faint }),
  scaleLevel(22, "Soon", 1, { isDefault: true }),
  scaleLevel(23, "Now", 2, { colour: LEVEL_COLOURS.picked }),
];

const BASE_PROPS = {
  selectedCount: 2,
  entityLabel: "track",
  allMatching: false,
  canSelectAllMatching: false,
  onSelectAllMatching: () => {},
  onClear: () => {},
};

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

function renderBar(
  overrides: Partial<React.ComponentProps<typeof BulkActionsBar>> = {}
) {
  return render(<BulkActionsBar {...BASE_PROPS} {...overrides} />, {
    wrapper: MotionProvider,
  });
}

// Base UI's menu trigger opens on pointerdown, which happy-dom's synthetic
// pointer event does not carry the button information for.
async function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  return screen.findByRole("menu", { name });
}

async function clickItem(name: string) {
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  });
}

describe("BulkActionsBar", () => {
  it("adds and removes labels through onSetLabels", async () => {
    const onSetLabels =
      mock<(add: number[], remove: number[]) => void | Promise<void>>();
    renderBar({ labels: LABELS, onSetLabels });

    await openMenu("Labels");
    await clickItem("Add label…");
    await clickItem("Mix Ready");
    expect(onSetLabels).toHaveBeenCalledWith([1], []);

    onSetLabels.mockClear();
    await openMenu("Labels");
    await clickItem("Remove label…");
    await clickItem("Needs Vocals");
    expect(onSetLabels).toHaveBeenCalledWith([], [2]);
  });

  it("calls onSetPriority with the chosen level's id", async () => {
    const onSetPriority = mock<(priorityId: number) => void | Promise<void>>();
    renderBar({ priorityLevels: LEVELS, onSetPriority });

    await openMenu("Priority");
    await clickItem("Soon");

    expect(onSetPriority).toHaveBeenCalledWith(22);
  });

  it("disables every action while a declared action is in flight", async () => {
    let finish = () => {};
    const onSelect = mock(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    renderBar({
      actions: [{ id: "archive", label: "Archive", onSelect }],
      onMove: () => {},
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    });

    const archive = screen.getByRole<HTMLButtonElement>("button", {
      name: "Archive",
    });
    const move = screen.getByRole<HTMLButtonElement>("button", {
      name: "Move to project…",
    });
    expect(archive.disabled).toBe(true);
    expect(move.disabled).toBe(true);

    await act(async () => {
      finish();
    });

    expect(archive.disabled).toBe(false);
  });

  it("stacks at z-30 below modals/floating player and offsets clear of the floating player on md desktops", () => {
    const { container } = renderBar();
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain("z-30");
    expect(wrapper.className).not.toContain("z-50");
    expect(wrapper.className).toContain("md:pl-76");
    expect(
      container.querySelector('[data-slot="bulk-bar-desktop"]')
    ).not.toBeNull();
    expect(container.querySelector('[data-slot="bulk-bar-mobile"]')).toBeNull();
  });

  it("syncs wrapped desktop bar height into --bulk-bar-height on body and clears it on unmount", () => {
    const observer: { callback: ResizeObserverCallback | null } = {
      callback: null,
    };
    const disconnect = mock();
    stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          observer.callback = cb;
        }
        observe() {}
        disconnect() {
          disconnect();
        }
      }
    );

    const { container, unmount } = renderBar();
    const bar = container.querySelector(
      '[data-slot="bulk-bar-desktop"]'
    ) as HTMLElement;
    expect(bar).not.toBeNull();

    bar.getBoundingClientRect = () =>
      ({
        height: 92.4,
      }) as DOMRect;
    expect(observer.callback).not.toBeNull();
    observer.callback?.([], {} as ResizeObserver);

    expect(document.body.style.getPropertyValue("--bulk-bar-height")).toBe(
      "calc(93px + 2rem)"
    );

    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(document.body.style.getPropertyValue("--bulk-bar-height")).toBe("");
  });
});

describe("BulkActionsBar Set field…", () => {
  const FIELDS = [
    customField(2, "Energy", "number"),
    customField(1, "Mood", "select", [
      { id: "a1", label: "Dark" },
      { id: "b2", label: "Mellow" },
    ]),
  ];

  async function openSetField(onSetField = mock()) {
    renderBar({ fields: FIELDS.map(bulkFieldOf), onSetField });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set field…" }));
    });
    return onSetField;
  }

  const apply = () =>
    act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to selection" })
      );
    });

  it("applies a parsed value or clears to null when left empty", async () => {
    const onSetField = await openSetField();
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "8" },
    });
    await apply();
    expect(onSetField).toHaveBeenCalledWith("cf_2", 8);

    cleanup();
    const clearField = await openSetField();
    await apply();
    expect(clearField).toHaveBeenCalledWith("cf_2", null);
  });

  it("refuses an invalid value with an alert without submitting", async () => {
    const onSetField = await openSetField();
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "loud" },
    });
    await apply();
    expect(onSetField).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Must be a number");
  });

  it("writes a select's option id once another field is picked", async () => {
    const onSetField = await openSetField();
    const pick = async (combobox: string, option: string) => {
      await act(async () => {
        fireEvent.click(screen.getByRole("combobox", { name: combobox }));
      });
      await act(async () => {
        const item = screen.getByRole("option", { name: option });
        fireEvent.pointerDown(item);
        fireEvent.click(item);
      });
    };
    await pick("Field", "Mood");
    await pick("Value", "Mellow");
    await apply();
    expect(onSetField).toHaveBeenCalledWith("cf_1", "b2");
  });
});

describe("BulkActionsBar phone sheet", () => {
  it("opens bulk actions in a bottom sheet on phone viewports", async () => {
    stubGlobal("innerWidth", 400);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const onSetPriority = mock();
    const { container } = renderBar({
      priorityLevels: LEVELS,
      onSetPriority,
      onDelete: mock(),
    });
    await act(async () => {});

    expect(
      container.querySelector('[data-slot="bulk-bar-mobile"]')
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    });

    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Priority" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Now" }));
    });
    expect(onSetPriority).toHaveBeenCalledWith(23);
  });

  it("renders Set field… inline inside the phone sheet without a nested popover", async () => {
    stubGlobal("innerWidth", 375);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const fields = [
      customField(2, "Energy", "number"),
      customField(1, "Mood", "select", [
        { id: "a1", label: "Dark" },
        { id: "b2", label: "Mellow" },
      ]),
    ];
    const onSetField = mock();
    renderBar({ fields: fields.map(bulkFieldOf), onSetField });
    await act(async () => {});

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set field…" }));
    });

    // No nested popover trigger/content — form is inline inside the sheet.
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull();
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "9" },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to selection" })
      );
    });
    expect(onSetField).toHaveBeenCalledWith("cf_2", 9);

    // Switching to a select field renders inline radio options inside the sheet.
    onSetField.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set field…" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Mood" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Mellow" }));
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to selection" })
      );
    });
    expect(onSetField).toHaveBeenCalledWith("cf_1", "b2");
  });

  it("refuses an invalid value with an alert inside the phone sheet without submitting", async () => {
    stubGlobal("innerWidth", 375);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const fields = [customField(2, "Energy", "number")];
    const onSetField = mock();
    renderBar({ fields: fields.map(bulkFieldOf), onSetField });
    await act(async () => {});

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set field…" }));
    });
    fireEvent.change(screen.getByLabelText("Energy"), {
      target: { value: "loud" },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to selection" })
      );
    });

    expect(onSetField).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Must be a number");
  });
});

describe("BulkActionsBar Set field… fallback", () => {
  it("falls back to the first field and remounts DraftInput when the selected field is removed", async () => {
    const energy = customField(2, "Energy", "number");
    const mood = customField(1, "Mood", "select", [
      { id: "a1", label: "Dark" },
      { id: "b2", label: "Mellow" },
    ]);
    const onSetField = mock();
    const { rerender } = renderBar({
      fields: [energy, mood].map(bulkFieldOf),
      onSetField,
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set field…" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Field" }));
    });
    await act(async () => {
      const item = screen.getByRole("option", { name: "Mood" });
      fireEvent.pointerDown(item);
      fireEvent.click(item);
    });

    // Remove the currently selected "Mood" field so the form falls back to "Energy".
    rerender(
      <BulkActionsBar
        {...BASE_PROPS}
        fields={[bulkFieldOf(energy)]}
        onSetField={onSetField}
      />
    );

    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "6" },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to selection" })
      );
    });
    expect(onSetField).toHaveBeenCalledWith("cf_2", 6);
  });
});
