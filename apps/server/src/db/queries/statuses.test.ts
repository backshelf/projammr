import { describe, expect, it } from "bun:test";
import type { Status } from "../schema/statuses.js";
import { calculateStatus } from "./statuses.js";

const at = (percentage: number): { status: Status } => ({
  status: { percentage } as Status,
});

describe("calculateStatus", () => {
  it("averages children, treating empty as 0 and null/missing status as 0", () => {
    expect(calculateStatus([])).toBe(0);
    expect(calculateStatus([at(50), at(100)])).toBe(75);
    expect(calculateStatus([at(100), { status: null }])).toBe(50);
    expect(calculateStatus([at(25), at(50)])).toBe(37.5);
  });
});
