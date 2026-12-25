import { cleanup, render } from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const clientApi = await import("@/lib/client-api");
const recordVisit = mock<typeof clientApi.clientRecordVisit>(async () => {});
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientRecordVisit: recordVisit,
}));
const { RecordVisit } = await import("./RecordVisit");

/** The timer the component is waiting on, run by hand so nothing here waits. */
let pending: (() => void) | null = null;
let visibility: DocumentVisibilityState = "visible";

const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  recordVisit.mockClear();
  pending = null;
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  stubGlobal("setTimeout", ((run: () => void) => {
    pending = run;
    return 1;
  }) as unknown as typeof setTimeout);
  stubGlobal("clearTimeout", (() => {
    pending = null;
  }) as typeof clearTimeout);
});
afterEach(() => {
  cleanup();
  unstubAllGlobals();
  Reflect.deleteProperty(document, "visibilityState");
});

const READ_AT = "2026-06-10T12:00:00.000Z";

describe("RecordVisit", () => {
  it("notes the visit once the page has been looked at, not as it opens", () => {
    render(<RecordVisit projectId={5} readAt={READ_AT} />);
    expect(recordVisit).not.toHaveBeenCalled();
    pending?.();
    expect(recordVisit).toHaveBeenCalledWith(5, READ_AT);
  });

  it("does not count a tab nobody has looked at, or one left too soon", () => {
    visibility = "hidden";
    const { unmount } = render(<RecordVisit projectId={5} readAt={READ_AT} />);
    expect(pending).toBeNull();

    show("visible");
    expect(pending).not.toBeNull();
    show("hidden");
    expect(pending).toBeNull();

    show("visible");
    unmount();
    expect(pending).toBeNull();
    expect(recordVisit).not.toHaveBeenCalled();
  });
});
