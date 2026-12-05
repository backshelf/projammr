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

  it("swallows only the trailing click after a long press", () => {
    const handlers = longPressHandlers(mock());
    const click = () => {
      const event = { preventDefault: mock(), stopPropagation: mock() };
      handlers.onClickCapture(event);
      return event.preventDefault.mock.calls.length;
    };

    handlers.onPointerDown(touch(0, 0));
    jest.advanceTimersByTime(450);
    expect(click()).toBe(1);
    expect(click()).toBe(0);

    handlers.onPointerDown(touch(0, 0));
    handlers.onPointerUp();
    expect(click()).toBe(0);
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
