import type { ActionError } from "@workspace/api/api";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { useDialogLoader } from "./use-dialog-loader";

afterEach(cleanup);

function Harness({
  load,
  enabled = true,
  fallbackError,
}: {
  load: () => Promise<string[] | ActionError>;
  enabled?: boolean;
  fallbackError?: string;
}) {
  const { status, data, error, retry } = useDialogLoader(load, {
    enabled,
    fallbackError,
  });

  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="data">{data ? data.join(",") : ""}</span>
      <span data-testid="error">{error ?? ""}</span>
      <button type="button" onClick={retry}>
        Retry
      </button>
    </div>
  );
}

describe("useDialogLoader", () => {
  it("starts idle when disabled and loads once enabled", async () => {
    const load = mock(async () => ["Alpha", "Beta"]);
    const view = render(<Harness load={load} enabled={false} />);

    expect(screen.getByTestId("status").textContent).toBe("idle");
    expect(load).toHaveBeenCalledTimes(0);

    view.rerender(<Harness load={load} enabled={true} />);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("ready")
    );
    expect(screen.getByTestId("data").textContent).toBe("Alpha,Beta");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("handles ActionError and recovers on retry", async () => {
    let calls = 0;
    const load = mock(async (): Promise<string[] | ActionError> => {
      calls += 1;
      if (calls === 1) return { error: "Could not reach server" };
      return ["Recovered"];
    });

    render(<Harness load={load} />);

    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("error")
    );
    expect(screen.getByTestId("error").textContent).toBe(
      "Could not reach server"
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("ready")
    );
    expect(screen.getByTestId("error").textContent).toBe("");
    expect(screen.getByTestId("data").textContent).toBe("Recovered");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("catches rejected promises and uses fallbackError when rejection has no message", async () => {
    const load = mock(async (): Promise<string[] | ActionError> => {
      throw new Error("");
    });

    render(<Harness load={load} fallbackError="Could not load projects." />);

    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("error")
    );
    expect(screen.getByTestId("error").textContent).toBe(
      "Could not load projects."
    );
  });

  it("ignores stale responses from cancelled attempts when retry is triggered", async () => {
    let resolveFirst!: (value: string[] | ActionError) => void;
    let resolveSecond!: (value: string[] | ActionError) => void;
    let call = 0;

    const load = mock(() => {
      call += 1;
      return new Promise<string[] | ActionError>((resolve) => {
        if (call === 1) resolveFirst = resolve;
        else resolveSecond = resolve;
      });
    });

    render(<Harness load={load} />);
    expect(screen.getByTestId("status").textContent).toBe("loading");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(load).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveFirst({ error: "Stale error" });
    });
    expect(screen.getByTestId("status").textContent).toBe("loading");
    expect(screen.getByTestId("error").textContent).toBe("");

    await act(async () => {
      resolveSecond(["Fresh"]);
    });
    expect(screen.getByTestId("status").textContent).toBe("ready");
    expect(screen.getByTestId("data").textContent).toBe("Fresh");
  });

  it("clears prior error immediately when disabled and reopened", async () => {
    let resolveSecond!: (value: string[] | ActionError) => void;
    let call = 0;

    const load = mock(() => {
      call += 1;
      if (call === 1) return Promise.resolve<ActionError>({ error: "Boom" });
      return new Promise<string[] | ActionError>((resolve) => {
        resolveSecond = resolve;
      });
    });

    const view = render(<Harness load={load} enabled={true} />);
    await waitFor(() =>
      expect(screen.getByTestId("error").textContent).toBe("Boom")
    );

    view.rerender(<Harness load={load} enabled={false} />);
    expect(screen.getByTestId("status").textContent).toBe("idle");
    expect(screen.getByTestId("error").textContent).toBe("");

    view.rerender(<Harness load={load} enabled={true} />);
    expect(screen.getByTestId("status").textContent).toBe("loading");
    expect(screen.getByTestId("error").textContent).toBe("");

    await act(async () => {
      resolveSecond(["Loaded"]);
    });
    expect(screen.getByTestId("status").textContent).toBe("ready");
    expect(screen.getByTestId("data").textContent).toBe("Loaded");
  });
});
