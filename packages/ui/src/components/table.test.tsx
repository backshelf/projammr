import {
  Meter,
  MeterCell,
  Table,
  TableBody,
  TableCell,
  TableRow,
  TableScroll,
} from "@workspace/ui/components/table";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(cleanup);

describe("Table primitives", () => {
  it("keeps TableCell data-slot=table-cell when undefined while allowing pinned", () => {
    const { container } = render(
      <Table variant="entity">
        <TableBody>
          <TableRow>
            <TableCell data-slot={undefined}>Regular</TableCell>
            <TableCell data-slot="pinned">Pinned</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );
    const cells = container.querySelectorAll("td");
    expect(cells[0]?.getAttribute("data-slot")).toBe("table-cell");
    expect(cells[1]?.getAttribute("data-slot")).toBe("pinned");
  });

  it("Meter and MeterCell control rounded percentage visibility via showValue", () => {
    const { rerender } = render(<Meter value={41.6} aria-label="progress" />);
    expect(screen.queryByText("42%")).toBeNull();
    rerender(<Meter value={41.6} showValue aria-label="progress" />);
    expect(screen.getByText("42%")).not.toBeNull();

    rerender(<MeterCell value={75} />);
    expect(screen.getByText("75%")).not.toBeNull();
    rerender(<MeterCell value={75} showValue={false} />);
    expect(screen.queryByText("75%")).toBeNull();
  });

  it("TableScroll is keyboard-focusable and defers to aria-labelledby without duplicate aria-label", () => {
    render(
      <>
        <TableScroll>
          <table />
        </TableScroll>
        <h2 id="tracks-heading">Tracks</h2>
        <TableScroll aria-labelledby="tracks-heading">
          <table />
        </TableScroll>
      </>
    );

    expect(
      screen.getByRole("region", { name: "Scrollable table" }).tabIndex
    ).toBe(0);
    const labelled = screen.getByRole("region", { name: "Tracks" });
    expect(labelled.hasAttribute("aria-label")).toBe(false);
  });
});
