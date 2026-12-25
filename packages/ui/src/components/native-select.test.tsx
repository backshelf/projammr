import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { NATIVE_SELECT_CLASS, NativeSelect } from "./native-select";

afterEach(cleanup);

describe("NativeSelect", () => {
  it("renders a native select with accessible border, buffered focus ring, and coarse touch target", () => {
    render(
      <NativeSelect aria-label="Sort items" defaultValue="recent">
        <option value="recent">Recent</option>
        <option value="name">Name</option>
      </NativeSelect>
    );

    const select = screen.getByRole("combobox", { name: "Sort items" });
    expect(select.tagName).toBe("SELECT");
    expect(select.getAttribute("data-slot")).toBe("native-select");
    expect(select.className).toContain("border-input");
    expect(select.className).toContain("focus-visible:border-ring");
    expect(select.className).toContain("focus-visible:focus-ring");
    expect(select.className).toContain("coarse:min-h-11");
    expect(NATIVE_SELECT_CLASS).toContain("border-input");
    expect(NATIVE_SELECT_CLASS).toContain("focus-visible:focus-ring");
  });

  it("merges call-site height, padding, radius, and typography overrides cleanly", () => {
    render(
      <>
        <NativeSelect
          aria-label="Filter activity"
          className="h-7 px-2 text-micro"
        >
          <option value="all">All</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Project"
          className="h-auto min-h-11 rounded-md px-3 text-body"
        >
          <option value="1">Demo</option>
        </NativeSelect>
      </>
    );

    const activity = screen.getByRole("combobox", { name: "Filter activity" });
    expect(activity.className).toContain("h-7");
    expect(activity.className).not.toContain("h-8");
    expect(activity.className).toContain("px-2");
    expect(activity.className).not.toContain("px-2.5");
    expect(activity.className).toContain("text-micro");
    expect(activity.className).not.toContain("text-small");

    const project = screen.getByRole("combobox", { name: "Project" });
    expect(project.className).toContain("min-h-11");
    expect(project.className).toContain("rounded-md");
    expect(project.className).toContain("px-3");
    expect(project.className).toContain("text-body");
    expect(project.className).not.toContain("text-small");
  });

  it("forwards native change events and disabled state", () => {
    const onChange = mock(() => {});
    render(
      <NativeSelect
        aria-label="Sort"
        value="recent"
        onChange={onChange}
        disabled
      >
        <option value="recent">Recent</option>
        <option value="name">Name</option>
      </NativeSelect>
    );

    const select = screen.getByRole("combobox", { name: "Sort" });
    expect((select as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(select, { target: { value: "name" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
