import { act, cleanup, render } from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("next/navigation", () => ({
  usePathname: () => "/project/7/track/all",
  useParams: () => ({ projectId: "7", route: ["track", "all"] }),
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
  useSearchParams: () => new URLSearchParams(),
}));

mock.module("@/lib/client-api", () => ({
  clientGetProjectJobs: mock(async () => []),
  clientCancelJob: mock(async () => null),
  clientRetryJob: mock(async () => ({})),
  clientClearFailedJobs: mock(async () => ({ cleared: 0 })),
}));

const { JobsProvider } = await import("./JobsProvider");
const { createJobsStream } = await import("./jobs-stream");

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
});

describe("JobsProvider visibility gating", () => {
  it("defers EventSource construction while mounted in a hidden tab until visibility becomes visible", () => {
    const created: string[] = [];
    const close = mock();
    class FakeEventSource {
      constructor(url: string) {
        created.push(url);
      }
      addEventListener() {}
      close = close;
    }
    stubGlobal("EventSource", FakeEventSource);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });

    const { unmount } = render(
      <JobsProvider>
        <div>child</div>
      </JobsProvider>
    );

    expect(created).toEqual([]);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(created).toEqual(["/api/projects/7/jobs/events"]);

    unmount();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("ignores malformed JSON payloads on snapshot/job SSE events without throwing", () => {
    const listeners = new Map<string, (e: { data?: unknown }) => void>();
    const onUpdate = mock();
    const stream = createJobsStream({
      createEventSource: () => ({
        addEventListener: (type, fn) => {
          listeners.set(type, fn);
        },
        close: () => {},
      }),
      fetchJobs: async () => [],
      onUpdate,
      setTimeout: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clearTimeout: () => {},
      now: () => 1_000,
    });

    stream.start();
    expect(() =>
      listeners.get("snapshot")?.({ data: "{bad json" })
    ).not.toThrow();
    expect(() => listeners.get("job")?.({ data: "not-json" })).not.toThrow();
    expect(onUpdate).not.toHaveBeenCalled();
    stream.stop();
  });
});
