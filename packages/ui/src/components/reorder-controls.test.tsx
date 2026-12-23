import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useState } from "react";
import { ReorderControls } from "./reorder-controls";

afterEach(cleanup);

function ReorderableHarness({
  initial,
  pending = false,
}: {
  initial: string[];
  pending?: boolean;
}) {
  const [items, setItems] = useState(initial);

  const move = (from: number, to: number) => {
    setItems((prev) => {
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      if (moved !== undefined) next.splice(to, 0, moved);
      return next;
    });
  };

  return (
    <ul>
      {items.map((item, index) => (
        <li key={item}>
          <span>{item}</span>
          <ReorderControls
            label={item}
            canMoveUp={index > 0}
            canMoveDown={index < items.length - 1}
            pending={pending}
            onMoveUp={() => move(index, index - 1)}
            onMoveDown={() => move(index, index + 1)}
          />
        </li>
      ))}
    </ul>
  );
}

describe("ReorderControls", () => {
  it("renders accessible Move up and Move down buttons and disables boundary actions", () => {
    render(<ReorderableHarness initial={["Alpha", "Beta", "Gamma"]} />);

    const alphaUp = screen.getByRole("button", { name: "Move Alpha up" });
    const alphaDown = screen.getByRole("button", { name: "Move Alpha down" });
    const betaUp = screen.getByRole("button", { name: "Move Beta up" });
    const betaDown = screen.getByRole("button", { name: "Move Beta down" });
    const gammaUp = screen.getByRole("button", { name: "Move Gamma up" });
    const gammaDown = screen.getByRole("button", { name: "Move Gamma down" });

    expect(alphaUp.hasAttribute("disabled")).toBe(true);
    expect(alphaDown.hasAttribute("disabled")).toBe(false);
    expect(betaUp.hasAttribute("disabled")).toBe(false);
    expect(betaDown.hasAttribute("disabled")).toBe(false);
    expect(gammaUp.hasAttribute("disabled")).toBe(false);
    expect(gammaDown.hasAttribute("disabled")).toBe(true);
  });

  it("keeps focus on the active button mid-list and shifts to the sibling at boundaries", () => {
    render(
      <ReorderableHarness initial={["Alpha", "Beta", "Gamma", "Delta"]} />
    );

    // Mid-list move: Beta moves down from index 1 to index 2 -> stays on Move Beta down.
    const betaDown = screen.getByRole("button", { name: "Move Beta down" });
    betaDown.focus();
    fireEvent.click(betaDown);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Beta down" })
    );

    // Boundary move: Beta moves down from index 2 to index 3 (last) -> shifts to Move Beta up.
    fireEvent.click(screen.getByRole("button", { name: "Move Beta down" }));
    expect(
      screen
        .getByRole("button", { name: "Move Beta down" })
        .hasAttribute("disabled")
    ).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Beta up" })
    );

    // Boundary move at top: Alpha starts at index 0, Gamma is now at index 1.
    // Move Gamma up to index 0 -> shifts focus to Move Gamma down.
    const gammaUp = screen.getByRole("button", { name: "Move Gamma up" });
    gammaUp.focus();
    fireEvent.click(gammaUp);
    expect(
      screen
        .getByRole("button", { name: "Move Gamma up" })
        .hasAttribute("disabled")
    ).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Gamma down" })
    );
  });

  it("locks clicks with aria-disabled while pending without dropping native enablement", () => {
    const onMoveUp = mock();
    const onMoveDown = mock();

    render(
      <ReorderControls
        label="Track A"
        canMoveUp
        canMoveDown
        pending
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
      />
    );

    const up = screen.getByRole("button", { name: "Move Track A up" });
    const down = screen.getByRole("button", { name: "Move Track A down" });

    expect(up.getAttribute("aria-disabled")).toBe("true");
    expect(down.getAttribute("aria-disabled")).toBe("true");
    expect(up.hasAttribute("disabled")).toBe(false);
    expect(down.hasAttribute("disabled")).toBe(false);

    fireEvent.click(up);
    fireEvent.click(down);
    expect(onMoveUp).not.toHaveBeenCalled();
    expect(onMoveDown).not.toHaveBeenCalled();
  });

  it("uses 44px touch targets for size='touch' and coarse halo for size='default'", () => {
    const { rerender } = render(
      <ReorderControls
        label="Track A"
        canMoveUp
        canMoveDown
        onMoveUp={() => {}}
        onMoveDown={() => {}}
        size="default"
      />
    );
    const defaultUp = screen.getByRole("button", { name: "Move Track A up" });
    expect(defaultUp.className).toContain("size-7");
    expect(defaultUp.className).toContain("coarse:after:-inset-2");

    rerender(
      <ReorderControls
        label="Track A"
        canMoveUp
        canMoveDown
        onMoveUp={() => {}}
        onMoveDown={() => {}}
        size="touch"
      />
    );
    const touchUp = screen.getByRole("button", { name: "Move Track A up" });
    expect(touchUp.className).toContain("size-11");
  });
});
