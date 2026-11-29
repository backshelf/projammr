import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import * as clientApi from "@/lib/client-api";
import type { SessionDeepDiffResponse } from "@/lib/client-api";
import type { ActionError, SaveMeta } from "@workspace/api/api";
import type { DeepDiff } from "@workspace/session-diff";

type DeepDiffFetch = (
  sessionId: number,
  from: string,
  to: string,
  options?: { signal?: AbortSignal }
) => Promise<SessionDeepDiffResponse | ActionError>;

const getSessionDeepDiffMock = mock<DeepDiffFetch>();

mock.module("@/lib/client-api", () => ({
  ...clientApi,
  getSessionDeepDiff: getSessionDeepDiffMock,
}));

const { SessionSaveDiffCard } = await import("./SessionSaveDiffCard");
const { useSessionDeepDiff } = await import("./use-session-deep-diff");

const SAMPLE_DIFF: DeepDiff = {
  tracks: [
    {
      id: 1,
      name: "1 Drums",
      kind: "audio",
      status: "changed",
      mixer: {
        volumeDb: { from: -6, to: -3 },
        sends: [],
      },
      devices: [
        {
          name: "EQ Eight",
          tag: "Eq8",
          status: "changed",
          isPlugin: false,
          params: [{ name: "1 Frequency A", from: "120 Hz", to: "180 Hz" }],
          blobChanged: false,
          rackChanged: false,
        },
      ],
      clips: [],
      automation: [],
    },
  ],
  sections: [],
  samplesReplaced: [],
  truncated: false,
};

const ALT_DIFF: DeepDiff = {
  tracks: [
    {
      id: 1,
      name: "1 Drums",
      kind: "audio",
      status: "changed",
      mixer: {
        volumeDb: { from: -12, to: -6 },
        sends: [],
      },
      devices: [],
      clips: [],
      automation: [],
    },
  ],
  sections: [],
  samplesReplaced: [],
  truncated: false,
};

const BEFORE_META: SaveMeta = {
  tempo: "120",
  timeSignature: "4/4",
  rootNote: "C",
  scale: "Minor",
  tracksCount: 2,
  scenesCount: 2,
  dawVersion: "Live 12.1",
  samplePaths: [],
  structure: {
    tracks: [
      { id: 1, kind: "audio", name: "1 Drums", devices: ["EQ Eight"] },
      { id: 2, kind: "midi", name: "2 Bass", devices: ["Wavetable"] },
    ],
  },
} as unknown as SaveMeta;

const AFTER_META: SaveMeta = {
  ...BEFORE_META,
  tempo: "124",
  structure: {
    tracks: [
      { id: 1, kind: "audio", name: "1 Drums", devices: ["EQ Eight"] },
      { id: 2, kind: "midi", name: "2 Bass", devices: ["Wavetable"] },
    ],
  },
} as unknown as SaveMeta;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderCard(
  overrides: {
    sessionId?: number;
    fromRef?: string | null;
    toRef?: string | null;
    beforeMeta?: SaveMeta | null;
    controlsKey?: string;
  } = {}
) {
  const props = {
    sessionId: overrides.sessionId ?? 42,
    fromRef: "fromRef" in overrides ? overrides.fromRef! : "save:10",
    toRef: "toRef" in overrides ? overrides.toRef! : "save:11",
    beforeMeta: "beforeMeta" in overrides ? overrides.beforeMeta! : BEFORE_META,
    afterMeta: AFTER_META,
    capabilities: ["tempo", "structure"],
    saves: {
      before:
        "beforeMeta" in overrides && overrides.beforeMeta === null
          ? null
          : { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
      after: { at: "2026-09-14T10:00:00.000Z", machine: "Studio Mac" },
    },
    daw: "Live 12.1",
    asOf: "2026-09-14T12:00:00.000Z",
    controlsKey:
      overrides.controlsKey ??
      `${overrides.fromRef ?? "save:10"}:${overrides.toRef ?? "save:11"}`,
    defaultMode: "whole" as const,
  };
  return render(<SessionSaveDiffCard {...props} />);
}

afterEach(() => {
  cleanup();
  getSessionDeepDiffMock.mockReset();
});

describe("useSessionDeepDiff & SessionSaveDiffCard", () => {
  it("disables deep-diff disclosures when refs are absent (first save seen)", () => {
    renderCard({ fromRef: null, toRef: null, beforeMeta: null });

    expect(getSessionDeepDiffMock).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: /deep diff details/i })
    ).toBeNull();
  });

  it("starts idle with zero eager fetches, lazy-fetches on track expand, and deduplicates in-flight requests", async () => {
    const req = deferred<SessionDeepDiffResponse | ActionError>();
    getSessionDeepDiffMock.mockImplementation(() => req.promise);

    renderCard();

    expect(getSessionDeepDiffMock).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );

    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);
    expect(getSessionDeepDiffMock.mock.calls[0]?.slice(0, 3)).toEqual([
      42,
      "save:10",
      "save:11",
    ]);
    expect(getSessionDeepDiffMock.mock.calls[0]?.[3]?.signal).toBeInstanceOf(
      AbortSignal
    );
    expect(screen.getByText("Loading track details…")).toBeTruthy();

    // Expanding a second track while the first request is in flight must not double-fetch.
    fireEvent.click(
      screen.getByRole("button", { name: /Show 2 Bass deep diff details/i })
    );
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      req.resolve({
        status: "ok",
        fromSaveId: 10,
        toSaveId: 11,
        diff: SAMPLE_DIFF,
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/180 Hz/)).toBeTruthy();
    });
    expect(screen.getByText(/120 Hz/)).toBeTruthy();
    expect(screen.getByText("-6.0 dB")).toBeTruthy();
    expect(screen.getByText("-3.0 dB")).toBeTruthy();
  });

  it("caches resolved responses per (sessionId, fromRef, toRef) across commit/branch switches", async () => {
    getSessionDeepDiffMock.mockImplementation(async (_id, from, to) => ({
      status: "ok",
      fromSaveId: Number(from.split(":")[1]),
      toSaveId: Number(to.split(":")[1]),
      diff: from === "save:10" ? SAMPLE_DIFF : ALT_DIFF,
    }));

    const { rerender } = renderCard({ fromRef: "save:10", toRef: "save:11" });

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    await waitFor(() => {
      expect(screen.getByText(/180 Hz/)).toBeTruthy();
    });
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);

    // Switch to another comparison: must start idle with zero eager fetch.
    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:9"
        toRef="save:10"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-10T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:9:save:10"
        defaultMode="whole"
      />
    );
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);

    // Switch back to the cached pair: serves cached diff without refetching.
    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:10"
        toRef="save:11"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-14T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:10:save:11"
        defaultMode="whole"
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    expect(screen.getByText(/180 Hz/)).toBeTruthy();
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);
  });

  it("aborts and ignores stale in-flight requests when switching commits or branches", async () => {
    const firstReq = deferred<SessionDeepDiffResponse | ActionError>();
    const secondReq = deferred<SessionDeepDiffResponse | ActionError>();
    const signals: (AbortSignal | undefined)[] = [];

    getSessionDeepDiffMock.mockImplementation((_id, from, _to, opts) => {
      signals.push(opts?.signal);
      return from === "save:10" ? firstReq.promise : secondReq.promise;
    });

    const { rerender } = renderCard({ fromRef: "save:10", toRef: "save:11" });

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    // Switch commits before the first request finishes.
    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:9"
        toRef="save:10"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-10T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:9:save:10"
        defaultMode="whole"
      />
    );

    expect(signals[0]?.aborted).toBe(true);
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);

    // Even if the stale request resolves late, it must not leak into the new pair.
    await act(async () => {
      firstReq.resolve({
        status: "ok",
        fromSaveId: 10,
        toSaveId: 11,
        diff: SAMPLE_DIFF,
      });
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(2);
    expect(getSessionDeepDiffMock.mock.calls[1]?.slice(0, 3)).toEqual([
      42,
      "save:9",
      "save:10",
    ]);
    expect(screen.queryByText(/180 Hz/)).toBeNull();

    await act(async () => {
      secondReq.resolve({
        status: "ok",
        fromSaveId: 9,
        toSaveId: 10,
        diff: ALT_DIFF,
      });
    });

    await waitFor(() => {
      expect(screen.getByText("-12.0 dB")).toBeTruthy();
    });
    expect(screen.getByText("-6.0 dB")).toBeTruthy();
    expect(screen.queryByText(/180 Hz/)).toBeNull();
  });

  it("maps pruned and unavailable responses with their reasons and caches them", async () => {
    getSessionDeepDiffMock.mockImplementation(async (_id, from) => {
      if (from === "save:10") {
        return {
          status: "pruned",
          fromSaveId: 10,
          toSaveId: 11,
          reason: "Save content has been pruned by retention",
          diff: null,
        };
      }
      return {
        status: "unavailable",
        fromSaveId: 9,
        toSaveId: 10,
        reason: "One or both saves have no structured tree",
        diff: null,
      };
    });

    const { rerender } = renderCard({ fromRef: "save:10", toRef: "save:11" });
    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText("Save content has been pruned by retention")
      ).toBeTruthy();
    });
    expect(screen.getByRole("status")).toBeTruthy();

    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:9"
        toRef="save:10"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-10T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:9:save:10"
        defaultMode="whole"
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText("One or both saves have no structured tree")
      ).toBeTruthy();
    });
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(2);

    // Revisiting pruned pair uses cached response without refetching.
    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:10"
        toRef="save:11"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-14T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:10:save:11"
        defaultMode="whole"
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    expect(
      screen.getByText("Save content has been pruned by retention")
    ).toBeTruthy();
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(2);
  });

  it("handles ActionError and thrown network errors with retry support via Try again", async () => {
    let attempt = 0;
    getSessionDeepDiffMock.mockImplementation(async () => {
      attempt += 1;
      if (attempt === 1) {
        return { error: "Temporary gateway failure", status: 503 };
      }
      if (attempt === 2) {
        throw new Error("Network offline");
      }
      return {
        status: "ok",
        fromSaveId: 10,
        toSaveId: 11,
        diff: SAMPLE_DIFF,
      };
    });

    renderCard();

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Temporary gateway failure"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Network offline"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.getByText(/180 Hz/)).toBeTruthy();
    });
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(3);
  });

  it("resets an aborted in-flight pair back to idle when switching away and back so it can refetch", async () => {
    const firstReq = deferred<SessionDeepDiffResponse | ActionError>();
    const retryReq = deferred<SessionDeepDiffResponse | ActionError>();
    const signals: (AbortSignal | undefined)[] = [];

    getSessionDeepDiffMock.mockImplementation((_id, _from, _to, opts) => {
      signals.push(opts?.signal);
      return signals.length === 1 ? firstReq.promise : retryReq.promise;
    });

    const { rerender } = renderCard({ fromRef: "save:10", toRef: "save:11" });

    // Start loading pair A.
    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    expect(screen.getByText("Loading track details…")).toBeTruthy();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    // Switch away to pair B without fetching pair B (aborts pair A).
    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:9"
        toRef="save:10"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-10T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:9:save:10"
        defaultMode="whole"
      />
    );
    expect(signals[0]?.aborted).toBe(true);

    // Switch back to pair A: must start idle (not stuck loading) and refetch on expand.
    rerender(
      <SessionSaveDiffCard
        sessionId={42}
        fromRef="save:10"
        toRef="save:11"
        beforeMeta={BEFORE_META}
        afterMeta={AFTER_META}
        capabilities={["tempo", "structure"]}
        saves={{
          before: { at: "2026-09-12T10:00:00.000Z", machine: "Studio Mac" },
          after: { at: "2026-09-14T10:00:00.000Z", machine: "Studio Mac" },
        }}
        daw="Live 12.1"
        asOf="2026-09-14T12:00:00.000Z"
        controlsKey="save:10:save:11"
        defaultMode="whole"
      />
    );

    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: /Show 1 Drums deep diff details/i })
    );
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(2);
    expect(signals[1]?.aborted).toBe(false);

    await act(async () => {
      retryReq.resolve({
        status: "ok",
        fromSaveId: 10,
        toSaveId: 11,
        diff: SAMPLE_DIFF,
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/180 Hz/)).toBeTruthy();
    });
    expect(screen.getByText("-6.0 dB")).toBeTruthy();
    expect(screen.getByText("-3.0 dB")).toBeTruthy();
  });

  it("resets an aborted pair when refs transition through null (e.g. drawer close and reopen)", async () => {
    const firstReq = deferred<SessionDeepDiffResponse | ActionError>();
    const secondReq = deferred<SessionDeepDiffResponse | ActionError>();
    let calls = 0;

    getSessionDeepDiffMock.mockImplementation(() => {
      calls += 1;
      return calls === 1 ? firstReq.promise : secondReq.promise;
    });

    function Probe({ open }: { open: boolean }) {
      const deep = useSessionDeepDiff(
        42,
        open ? "save:10" : null,
        open ? "save:11" : null
      );
      return (
        <button type="button" onClick={deep.onRequestDeepDiff}>
          {deep.deepDiffStatus ?? "disabled"}
        </button>
      );
    }

    const { rerender } = render(<Probe open={true} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("loading");

    // Close (refs -> null), then reopen on the same pair.
    rerender(<Probe open={false} />);
    expect(screen.getByRole("button").textContent).toBe("disabled");

    rerender(<Probe open={true} />);
    expect(screen.getByRole("button").textContent).toBe("idle");

    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("loading");
    expect(getSessionDeepDiffMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      secondReq.resolve({
        status: "ok",
        fromSaveId: 10,
        toSaveId: 11,
        diff: SAMPLE_DIFF,
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("button").textContent).toBe("ok");
    });
  });

  it("aborts in-flight request on unmount", () => {
    const req = deferred<SessionDeepDiffResponse | ActionError>();
    let capturedSignal: AbortSignal | undefined;
    getSessionDeepDiffMock.mockImplementation((_id, _from, _to, opts) => {
      capturedSignal = opts?.signal;
      return req.promise;
    });

    function Probe() {
      const deep = useSessionDeepDiff(42, "save:10", "save:11");
      return (
        <button type="button" onClick={deep.onRequestDeepDiff}>
          {deep.deepDiffStatus}
        </button>
      );
    }

    const { unmount } = render(<Probe />);
    expect(screen.getByRole("button").textContent).toBe("idle");
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("loading");
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});
