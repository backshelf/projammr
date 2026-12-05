import { afterEach, describe, expect, it, jest } from "bun:test";
import { advanceTimersByTimeAsync } from "./timers";

afterEach(() => {
  jest.useRealTimers();
});

describe("advanceTimersByTimeAsync", () => {
  it("advances fake clock by the full ms even when no timers remain", async () => {
    jest.useFakeTimers();
    const start = Date.now();

    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 5);

    await advanceTimersByTimeAsync(50);

    expect(fired).toBe(true);
    expect(Date.now() - start).toBe(50);
  });

  it("advances fake clock when zero timers are scheduled at all", async () => {
    jest.useFakeTimers();
    const start = Date.now();

    await advanceTimersByTimeAsync(25);

    expect(Date.now() - start).toBe(25);
  });
});
