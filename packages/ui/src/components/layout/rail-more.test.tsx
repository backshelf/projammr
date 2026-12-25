import { RailMore } from "@workspace/ui/components/layout/rail-more";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

const block = (label: string) => <div key={label}>{label}</div>;
const lead = ["Status", "Priority", "Key", "Tempo"].map(block);
const tail = ["Created", "Updated"].map(block);
const foldedGroup = () => screen.getByText("Updated").parentElement!;

afterEach(cleanup);

describe("RailMore", () => {
  it("folds tail blocks on stack: with aria-expanded and toggles them open and shut", () => {
    render(<RailMore more={tail}>{lead}</RailMore>);

    const toggle = screen.getByRole("button", { name: "More details" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.classList.contains("hidden")).toBe(true);
    expect(toggle.classList.contains("stack:inline-flex")).toBe(true);
    expect(toggle.classList.contains("coarse:min-h-11")).toBe(true);

    expect(foldedGroup().classList.contains("contents")).toBe(true);
    expect(foldedGroup().classList.contains("stack:hidden")).toBe(true);
    expect(foldedGroup().hidden).toBe(false);

    fireEvent.click(toggle);
    expect(foldedGroup().classList.contains("stack:hidden")).toBe(false);
    expect(foldedGroup().classList.contains("stack:grid")).toBe(true);
    expect(
      foldedGroup().classList.contains(
        "stack:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]"
      )
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Fewer details" }));
    expect(foldedGroup().classList.contains("stack:hidden")).toBe(true);
  });

  it("folds phoneMore with the tail on a phone alone, and opens both together", () => {
    render(
      <RailMore more={tail} phoneMore={["Progress"].map(block)}>
        {lead}
      </RailMore>
    );
    const group = screen.getByText("Progress").parentElement!;
    expect(group.classList.contains("contents")).toBe(true);
    expect(group.classList.contains("phone:hidden")).toBe(true);
    expect(group.classList.contains("stack:hidden")).toBe(false);
    expect(group.contains(foldedGroup())).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "More details" }));
    expect(group.classList.contains("phone:hidden")).toBe(false);
    expect(foldedGroup().classList.contains("stack:hidden")).toBe(false);
  });
});
