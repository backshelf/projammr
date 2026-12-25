import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "./motion-provider";
import { Tabs, TabsList, TabsTrigger } from "./tabs";

afterEach(cleanup);

const indicator = (name: string) =>
  screen
    .getByRole("tab", { name })
    .querySelector('[data-slot="tabs-indicator"]');

const TestTabs = (props: React.ComponentProps<typeof Tabs>) => (
  <Tabs {...props}>
    <TabsList>
      <TabsTrigger value="a">A</TabsTrigger>
      <TabsTrigger value="b">B</TabsTrigger>
    </TabsList>
  </Tabs>
);

describe("Tabs", () => {
  it("moves active indicator to the active tab and fires onValueChange only on change", () => {
    const onValueChange = mock<(value: unknown) => void>();
    const { rerender } = render(
      <TestTabs value="a" onValueChange={onValueChange} />,
      { wrapper: MotionProvider }
    );

    expect(indicator("A")).not.toBeNull();
    expect(indicator("B")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "A" }));
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "B" }));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]?.[0]).toBe("b");

    rerender(<TestTabs value="b" onValueChange={onValueChange} />);
    expect(indicator("A")).toBeNull();
    expect(indicator("B")).not.toBeNull();
  });

  it("bounds horizontal TabsList with overflow-x scrolling and keeps line indicator inside list padding", () => {
    render(
      <Tabs value="a">
        <TabsList variant="line">
          <TabsTrigger value="a">Overview</TabsTrigger>
          <TabsTrigger value="b">History</TabsTrigger>
          <TabsTrigger value="c">Gear &amp; Samples</TabsTrigger>
        </TabsList>
      </Tabs>,
      { wrapper: MotionProvider }
    );

    const list = screen.getByRole("tablist");
    expect(list.className).toContain("group-data-horizontal/tabs:max-w-full");
    expect(list.className).toContain(
      "group-data-horizontal/tabs:justify-start"
    );
    expect(list.className).toContain(
      "group-data-horizontal/tabs:overflow-x-auto"
    );
    expect(list.className).toContain(
      "group-data-horizontal/tabs:overflow-y-hidden"
    );

    const activeIndicator = indicator("Overview");
    expect(activeIndicator).not.toBeNull();
    expect(activeIndicator?.className).toContain(
      "group-data-[variant=line]/tabs-list:group-data-horizontal/tabs:-bottom-[2px]"
    );
    expect(activeIndicator?.className).not.toContain("-bottom-[5px]");
  });
});
