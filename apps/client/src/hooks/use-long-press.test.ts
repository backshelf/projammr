import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  jest,
} from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";

import { longPressHandlers, type LongPressPoint } from "./use-long-press";

const touch = (x: number, y: number): LongPressPoint => ({
  pointerType: "touch",
  clientX: x,
  clientY: y,
});

describe("longPressHandlers", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    unstubAllGlobals();
  });

  it("fires after the delay unless cancelled by finger lift or movement beyond slop", () => {
    const onLongPress = mock();
    const handlers = longPressHandlers(onLongPress, { ms: 450, slop: 8 });

    handlers.onPointerDown(touch(0, 0));
    handlers.onPointerMove(touch(5, 5));
    jest.advanceTimersByTime(449);
    expect(onLongPress).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);

    onLongPress.mockClear();
    handlers.onPointerDown(touch(0, 0));
    handlers.onPointerMove(touch(0, 20));
    jest.advanceTimersByTime(450);
    expect(onLongPress).not.toHaveBeenCalled();

    handlers.onPointerDown(touch(0, 0));
    jest.advanceTimersByTime(200);
    handlers.onPointerUp();
    jest.advanceTimersByTime(450);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("swallows the one click the lifting finger leaves, wherever it lands", () => {
    const handlers = longPressHandlers(mock());
    // The sheet's row, which is under the finger once the press has opened it.
    const row = document.createElement("button");
    document.body.append(row);
    const chosen = mock();
    row.addEventListener("click", chosen);
    const press = () => {
      handlers.onPointerDown(touch(0, 0));
      jest.advanceTimersByTime(450);
      document.dispatchEvent(new Event("pointerup"));
    };

    try {
      press();
      row.click();
      expect(chosen).not.toHaveBeenCalled();
      row.click();
      expect(chosen).toHaveBeenCalledTimes(1);

      // No click followed the lift: a later touch on the row is a choice.
      press();
      document.dispatchEvent(new Event("pointerdown"));
      row.click();
      expect(chosen).toHaveBeenCalledTimes(2);

      // And so is a click with no touch at all, such as a screen reader's.
      press();
      jest.advanceTimersByTime(400);
      row.click();
      expect(chosen).toHaveBeenCalledTimes(3);

      handlers.onPointerDown(touch(0, 0));
      handlers.onPointerUp();
      row.click();
      expect(chosen).toHaveBeenCalledTimes(4);
    } finally {
      row.remove();
    }
  });

  it("ignores mouse pointers and clears text selection before firing", () => {
    const order: string[] = [];
    const removeAllRanges = mock(() => order.push("cleared"));
    stubGlobal("window", { getSelection: () => ({ removeAllRanges }) });
    const handlers = longPressHandlers(() => order.push("pressed"));

    handlers.onPointerDown({ pointerType: "mouse", clientX: 0, clientY: 0 });
    jest.advanceTimersByTime(1000);
    expect(order).toEqual([]);

    handlers.onPointerDown(touch(0, 0));
    jest.advanceTimersByTime(450);
    expect(order).toEqual(["cleared", "pressed"]);
  });

  it("clears any pending timer when a second touch starts before the first settles", () => {
    const onLongPress = mock();
    const handlers = longPressHandlers(onLongPress, { ms: 450, slop: 8 });

    handlers.onPointerDown(touch(0, 0));
    jest.advanceTimersByTime(300);
    handlers.onPointerDown(touch(0, 0));
    jest.advanceTimersByTime(200);
    expect(onLongPress).not.toHaveBeenCalled();

    jest.advanceTimersByTime(250);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });
});
