import { RailMore } from "@workspace/ui/components/layout/rail-more";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

const block = (label: string) => <div key={label}>{label}</div>;
const lead = ["Status", "Priority", "Key", "Tempo"].map(block);
const tail = ["Created", "Updated"].map(block);
const foldedGroup = () => screen.getByText("Updated").parentElement!;

afterEach(cleanup);

describe("RailMore", () => {
  it("folds tail blocks with aria-expanded and toggles them open and shut", () => {
    render(<RailMore more={tail}>{lead}</RailMore>);

    const toggle = screen.getByRole("button", { name: "More details" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(foldedGroup().classList.contains("hidden")).toBe(true);
    expect(foldedGroup().hidden).toBe(false);
    expect(foldedGroup().classList.contains("md:contents")).toBe(true);

    fireEvent.click(toggle);
    expect(foldedGroup().classList.contains("hidden")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Fewer details" }));
    expect(foldedGroup().classList.contains("hidden")).toBe(true);
  });
});
