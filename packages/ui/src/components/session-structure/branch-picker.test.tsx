import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { BranchPicker } from "./branch-picker";

afterEach(cleanup);

const AS_OF = new Date("2026-06-10T12:00:00.000Z");
const format = defaultFormatters("UTC");

const branch = (
  over: Partial<SessionBranch> & { id: number; name: string }
): SessionBranch => ({
  headCommitHash: `${over.id}`.padEnd(64, "a"),
  isCurrent: false,
  lastCommitAt: "2026-06-10T10:00:00.000Z",
  lastSaveAt: "2026-06-10T10:00:00.000Z",
  commitCount: 3,
  saveCount: 5,
  ...over,
});

const BRANCHES: SessionBranch[] = [
  branch({ id: 1, name: "main", isCurrent: true, commitCount: 4 }),
  branch({
    id: 2,
    name: "alt-mix",
    commitCount: 2,
    lastCommitAt: "2026-06-09T12:00:00.000Z",
  }),
  branch({
    id: 3,
    name: "strings",
    commitCount: 0,
    saveCount: 2,
    lastCommitAt: null,
  }),
];

describe("BranchPicker", () => {
  it("renders nothing when there are no active branches", () => {
    const { container } = render(
      <BranchPicker branches={[]} value="main" onChange={() => {}} />,
      { wrapper: MotionProvider }
    );
    expect(container.firstChild).toBeNull();
  });

  it("opens an ARIA listbox with active branch details and selects on click", async () => {
    const onChange = mock<(name: string) => void>();
    render(
      <BranchPicker
        branches={BRANCHES}
        value="main"
        onChange={onChange}
        format={format}
        asOf={AS_OF}
      />,
      { wrapper: MotionProvider }
    );

    const trigger = screen.getByRole("button", { name: "Branch: main" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      fireEvent.click(trigger);
    });

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const listbox = screen.getByRole("listbox", { name: "Branches" });
    expect(listbox).toBeTruthy();

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");
    expect(options[0]!.textContent).toContain("main");
    expect(options[0]!.textContent).toContain("current");
    expect(options[0]!.textContent).toContain("4 commits");
    expect(options[1]!.textContent).toContain("alt-mix");
    expect(options[1]!.textContent).toContain("2 commits");
    expect(options[2]!.textContent).toContain("strings");
    expect(options[2]!.textContent).toContain("2 saves");

    await act(async () => {
      fireEvent.click(options[1]!);
    });

    expect(onChange).toHaveBeenCalledWith("alt-mix");
  });

  it("supports keyboard navigation with arrows, Home/End, Enter, and Escape", async () => {
    const onChange = mock<(name: string) => void>();
    render(
      <BranchPicker
        branches={BRANCHES}
        value="main"
        onChange={onChange}
        format={format}
        asOf={AS_OF}
      />,
      { wrapper: MotionProvider }
    );

    const trigger = screen.getByRole("button", { name: "Branch: main" });
    await act(async () => {
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    });

    const [opt0, opt1, opt2] = screen.getAllByRole("option");
    const list = screen.getByRole("listbox");

    opt0!.focus();
    fireEvent.keyDown(opt0!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(opt1!);
    fireEvent.keyDown(opt1!, { key: "End" });
    expect(document.activeElement).toBe(opt2!);
    fireEvent.keyDown(opt2!, { key: "Home" });
    expect(document.activeElement).toBe(opt0!);
    fireEvent.keyDown(opt0!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(opt1!);

    // Escape closes without calling onChange.
    await act(async () => {
      fireEvent.keyDown(list, { key: "Escape" });
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Re-open and select via Enter.
    await act(async () => {
      fireEvent.click(trigger);
    });
    const reopenedOptions = screen.getAllByRole("option");
    const reopenedList = screen.getByRole("listbox");
    reopenedOptions[1]!.focus();
    await act(async () => {
      fireEvent.keyDown(reopenedList, { key: "Enter" });
    });
    expect(onChange).toHaveBeenCalledWith("alt-mix");
  });

  it("renders a search filter when there are more than six branches", async () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      branch({ id: i + 1, name: i === 0 ? "main" : `take-${i}` })
    );
    render(
      <BranchPicker
        branches={many}
        value="main"
        onChange={() => {}}
        format={format}
        asOf={AS_OF}
      />,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Branch: main" }));
    });

    const input = screen.getByLabelText("Filter branches");
    await act(async () => {
      fireEvent.change(input, { target: { value: "take-5" } });
    });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]!.textContent).toContain("take-5");
  });
});
