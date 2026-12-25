import { describe, expect, it } from "bun:test";
import {
  databaseUrl,
  isStaleRunDatabase,
  RUN_DATABASE_PREFIX,
} from "./run-databases.js";

const HOUR_MS = 60 * 60 * 1000;

describe("isStaleRunDatabase", () => {
  const now = 1_800_000_000_000;
  const named = (began: number, suffix = "blank") =>
    `${RUN_DATABASE_PREFIX}${began}_0a1b2c3d_${suffix}`;

  it("spares a run that may still be going", () => {
    expect(isStaleRunDatabase(named(now - HOUR_MS / 2), now)).toBe(false);
  });

  it("finds each database of a run that began long ago", () => {
    for (const suffix of ["blank", "claimed", "w1_9f8e7d6c"]) {
      expect(isStaleRunDatabase(named(now - 2 * HOUR_MS, suffix), now)).toBe(
        true
      );
    }
  });

  it("leaves every name a run did not make", () => {
    for (const name of [
      "projammr",
      `${RUN_DATABASE_PREFIX}notes`,
      `${RUN_DATABASE_PREFIX}1_mine`,
      `my_${named(1)}`,
    ]) {
      expect(isStaleRunDatabase(name, now)).toBe(false);
    }
  });
});

it("names another database on the same server", () => {
  expect(databaseUrl("postgres://ci:p%40ss@db:5433/app?sslmode=x", "t")).toBe(
    "postgres://ci:p%40ss@db:5433/t?sslmode=x"
  );
});
