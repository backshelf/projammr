import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const refresh = mock(() => {});
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => ({ refresh }),
}));

const { ReadErrorState } = await import("./ReadErrorState");

beforeEach(() => {
  refresh.mockClear();
});

afterEach(cleanup);

describe("ReadErrorState", () => {
  it("renders a flat alert block with eyebrow, copy, and retry button that calls router.refresh()", () => {
    render(
      <ReadErrorState
        title="Couldn't load project statuses from the server."
        detail="Your saved statuses are safe. Retry when your connection stabilizes."
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("data-variant")).toBe("block");
    expect(alert.textContent).toContain("LOAD FAILED");
    expect(alert.textContent).toContain(
      "Couldn't load project statuses from the server."
    );
    expect(alert.textContent).toContain(
      "Your saved statuses are safe. Retry when your connection stabilizes."
    );

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("supports the compact variant for rails and nested sections", () => {
    render(
      <ReadErrorState variant="compact" title="Couldn't load share links." />
    );

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("data-variant")).toBe("compact");
    expect(alert.textContent).toContain("LOAD FAILED");
    expect(alert.textContent).toContain("Couldn't load share links.");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
